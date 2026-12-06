-- =============================================================================
-- TachiReel feature migration v3
--
-- Additive and idempotent. Apply after neon/admin_rbac_v2.sql.
--
-- Adds:
--   * one-level comment replies (safe for deeper legacy threads)
--   * hashtag extraction + PostgreSQL search RPCs for posts and people
--   * Reelyx view/share counters recorded through security-definer RPCs
--   * durable per-user notification read receipts
--   * a community-health overview for the admin workspace
--
-- Run `npm run verify:rbac` to exercise this file against a throwaway database.
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 1. Comment replies
-- -----------------------------------------------------------------------------

alter table public.comments add column if not exists parent_id uuid;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'comments_parent_id_fkey'
  ) then
    alter table public.comments
      add constraint comments_parent_id_fkey
      foreign key (parent_id) references public.comments(id) on delete cascade;
  end if;
end
$$;

create index if not exists comments_parent_idx
  on public.comments(parent_id) where parent_id is not null;
create index if not exists comments_post_created_idx
  on public.comments(post_id, created_at);

-- A reply must belong to the same post as its parent. SECURITY DEFINER avoids
-- leaking a parent comment the caller cannot read through the error message.
create or replace function private.validate_comment_parent()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_parent_post uuid;
begin
  if new.parent_id is null then
    return new;
  end if;
  select post_id into v_parent_post from public.comments where id = new.parent_id;
  if v_parent_post is null then
    raise exception 'Parent comment not found.';
  end if;
  if v_parent_post <> new.post_id then
    raise exception 'A reply must belong to the same post as its parent.';
  end if;
  return new;
end
$$;

drop trigger if exists validate_comment_parent on public.comments;
create trigger validate_comment_parent
  before insert or update of parent_id, post_id on public.comments
  for each row execute function private.validate_comment_parent();

-- -----------------------------------------------------------------------------
-- 2. Hashtags and search
-- -----------------------------------------------------------------------------

create table if not exists public.hashtags (
  tag text primary key check (
    tag = lower(tag)
    and char_length(tag) between 1 and 80
    and tag ~ '^[a-z0-9_]+$'
  ),
  created_at timestamptz not null default now()
);

create table if not exists public.post_hashtags (
  post_id uuid not null references public.posts(id) on delete cascade,
  tag text not null references public.hashtags(tag) on delete cascade,
  primary key (post_id, tag)
);

create index if not exists post_hashtags_tag_idx
  on public.post_hashtags(tag, post_id);

alter table public.hashtags enable row level security;
alter table public.post_hashtags enable row level security;

drop policy if exists "authenticated can read hashtags" on public.hashtags;
create policy "authenticated can read hashtags" on public.hashtags
  for select to authenticated using (true);

drop policy if exists "authenticated can read post hashtags" on public.post_hashtags;
create policy "authenticated can read post hashtags" on public.post_hashtags
  for select to authenticated using (
    exists (
      select 1 from public.posts p
      where p.id = post_id and p.sensitive_review_status = 'safe'
    )
  );

-- Keep hashtags in sync with captions and topics. SECURITY DEFINER lets the
-- trigger write the tag tables without granting clients direct insert rights.
create or replace function private.sync_post_hashtags()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tag text;
begin
  delete from public.post_hashtags where post_id = new.id;
  for v_tag in
    select distinct lower(regexp_replace(match[1], '[^A-Za-z0-9_]', '', 'g'))
    from regexp_matches(
      coalesce(new.caption, '') || ' #' || coalesce(new.topic, ''),
      '#([A-Za-z0-9_]{1,80})',
      'g'
    ) as match
  loop
    if char_length(v_tag) between 1 and 80 then
      insert into public.hashtags(tag) values (v_tag) on conflict do nothing;
      insert into public.post_hashtags(post_id, tag) values (new.id, v_tag)
        on conflict do nothing;
    end if;
  end loop;
  return new;
end
$$;

drop trigger if exists sync_post_hashtags on public.posts;
create trigger sync_post_hashtags
  after insert or update of caption, topic on public.posts
  for each row execute function private.sync_post_hashtags();

-- Backfill existing rows once.
insert into public.hashtags(tag)
select distinct lower(regexp_replace(match[1], '[^A-Za-z0-9_]', '', 'g'))
from public.posts p,
  regexp_matches(
    coalesce(p.caption, '') || ' #' || coalesce(p.topic, ''),
    '#([A-Za-z0-9_]{1,80})',
    'g'
  ) as match
where char_length(regexp_replace(match[1], '[^A-Za-z0-9_]', '', 'g')) between 1 and 80
on conflict do nothing;

insert into public.post_hashtags(post_id, tag)
select distinct p.id, lower(regexp_replace(match[1], '[^A-Za-z0-9_]', '', 'g'))
from public.posts p,
  regexp_matches(
    coalesce(p.caption, '') || ' #' || coalesce(p.topic, ''),
    '#([A-Za-z0-9_]{1,80})',
    'g'
  ) as match
where char_length(regexp_replace(match[1], '[^A-Za-z0-9_]', '', 'g')) between 1 and 80
on conflict do nothing;

-- Invoker security keeps posts/profiles RLS in charge of visibility.
create or replace function public.search_posts(
  p_query text,
  p_limit integer default 24,
  p_offset integer default 0
)
returns table (
  id uuid,
  caption text,
  media_type text,
  media_key text,
  thumbnail_key text,
  topic text,
  created_at timestamptz,
  author_username text,
  author_display_name text,
  author_avatar_url text,
  like_count bigint,
  comment_count bigint,
  total_count bigint
)
language sql
stable
security invoker
set search_path = ''
as $$
  with term as (
    select nullif(trim(both '#' from trim(coalesce(p_query, ''))), '') as value
  ),
  matched as (
    select
      p.*,
      pr.username,
      pr.display_name,
      pr.avatar_url,
      (select count(*) from public.post_likes pl where pl.post_id = p.id) as likes,
      (
        select count(*) from public.comments c
        where c.post_id = p.id and c.moderation_status = 'visible'
      ) as comments
    from public.posts p
    join public.profiles pr on pr.id = p.author_id
    where p.sensitive_review_status = 'safe'
      and (select value from term) is not null
      and (
        p.caption ilike '%' || (select value from term) || '%'
        or coalesce(p.topic, '') ilike '%' || (select value from term) || '%'
        or exists (
          select 1 from public.post_hashtags ph
          where ph.post_id = p.id and ph.tag = lower((select value from term))
        )
      )
  )
  select
    m.id,
    m.caption,
    m.media_type,
    m.media_key,
    m.thumbnail_key,
    m.topic,
    m.created_at,
    m.username as author_username,
    m.display_name as author_display_name,
    m.avatar_url as author_avatar_url,
    m.likes as like_count,
    m.comments as comment_count,
    count(*) over() as total_count
  from matched m
  order by m.created_at desc
  offset greatest(coalesce(p_offset, 0), 0)
  limit least(greatest(coalesce(p_limit, 24), 1), 50);
$$;

create or replace function public.search_people(
  p_query text,
  p_limit integer default 8,
  p_offset integer default 0
)
returns table (
  id uuid,
  username text,
  display_name text,
  avatar_url text,
  bio text,
  total_count bigint
)
language sql
stable
security invoker
set search_path = ''
as $$
  with term as (
    select nullif(trim(coalesce(p_query, '')), '') as value
  )
  select
    pr.id,
    pr.username,
    pr.display_name,
    pr.avatar_url,
    pr.bio,
    count(*) over() as total_count
  from public.profiles pr
  where pr.account_status = 'active'
    and (select value from term) is not null
    and (
      pr.username ilike '%' || (select value from term) || '%'
      or pr.display_name ilike '%' || (select value from term) || '%'
      or coalesce(pr.bio, '') ilike '%' || (select value from term) || '%'
    )
  order by pr.display_name
  offset greatest(coalesce(p_offset, 0), 0)
  limit least(greatest(coalesce(p_limit, 8), 1), 30);
$$;

grant select on public.post_likes, public.hashtags, public.post_hashtags to authenticated;

revoke all on function public.search_posts(text, integer, integer) from public;
revoke all on function public.search_posts(text, integer, integer) from anonymous;
grant execute on function public.search_posts(text, integer, integer) to authenticated;

revoke all on function public.search_people(text, integer, integer) from public;
revoke all on function public.search_people(text, integer, integer) from anonymous;
grant execute on function public.search_people(text, integer, integer) to authenticated;

-- -----------------------------------------------------------------------------
-- 3. Reelyx views and shares
-- -----------------------------------------------------------------------------

create table if not exists public.post_views (
  id bigserial primary key,
  post_id uuid not null references public.posts(id) on delete cascade,
  viewer_id uuid references public.profiles(id) on delete set null,
  viewed_on date not null default current_date,
  created_at timestamptz not null default now()
);

create unique index if not exists post_views_daily_unique
  on public.post_views(post_id, viewer_id, viewed_on) where viewer_id is not null;
create index if not exists post_views_post_idx on public.post_views(post_id);

alter table public.post_views enable row level security;

create table if not exists public.post_shares (
  id bigserial primary key,
  post_id uuid not null references public.posts(id) on delete cascade,
  user_id uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists post_shares_post_idx on public.post_shares(post_id);

alter table public.post_shares enable row level security;

-- No direct table policies: clients record metrics only through these RPCs.
create or replace function public.record_reelyx_view(p_post_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_viewer uuid := auth.uid();
begin
  if v_viewer is null then
    return;
  end if;
  if not exists (
    select 1 from public.posts
    where id = p_post_id
      and media_type = 'video'
      and sensitive_review_status = 'safe'
  ) then
    return;
  end if;
  insert into public.post_views(post_id, viewer_id)
  values (p_post_id, v_viewer)
  on conflict do nothing;
end
$$;

create or replace function public.record_reelyx_share(p_post_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    return;
  end if;
  if not exists (
    select 1 from public.posts
    where id = p_post_id
      and media_type = 'video'
      and sensitive_review_status = 'safe'
  ) then
    return;
  end if;
  insert into public.post_shares(post_id, user_id) values (p_post_id, v_user);
end
$$;

create or replace function public.get_reelyx_metrics(p_post_ids uuid[])
returns table (post_id uuid, view_count bigint, share_count bigint)
language sql
stable
security definer
set search_path = ''
as $$
  select
    p.id,
    (select count(*) from public.post_views v where v.post_id = p.id),
    (select count(*) from public.post_shares s where s.post_id = p.id)
  from public.posts p
  where p.id = any(coalesce(p_post_ids, '{}'::uuid[]))
    and p.media_type = 'video'
    and p.sensitive_review_status = 'safe';
$$;

revoke all on function public.record_reelyx_view(uuid) from public;
revoke all on function public.record_reelyx_view(uuid) from anonymous;
grant execute on function public.record_reelyx_view(uuid) to authenticated;

revoke all on function public.record_reelyx_share(uuid) from public;
revoke all on function public.record_reelyx_share(uuid) from anonymous;
grant execute on function public.record_reelyx_share(uuid) to authenticated;

revoke all on function public.get_reelyx_metrics(uuid[]) from public;
revoke all on function public.get_reelyx_metrics(uuid[]) from anonymous;
grant execute on function public.get_reelyx_metrics(uuid[]) to authenticated;

-- -----------------------------------------------------------------------------
-- 4. Durable notification read receipts
-- -----------------------------------------------------------------------------

create table if not exists public.notification_reads (
  user_id uuid not null references public.profiles(id) on delete cascade,
  notification_key text not null,
  read_at timestamptz not null default now(),
  primary key (user_id, notification_key)
);

alter table public.notification_reads enable row level security;

drop policy if exists "users can read their notification receipts" on public.notification_reads;
create policy "users can read their notification receipts" on public.notification_reads
  for select to authenticated using (user_id = auth.uid());

drop policy if exists "users can mark their notifications read" on public.notification_reads;
create policy "users can mark their notifications read" on public.notification_reads
  for insert to authenticated with check (user_id = auth.uid());

drop policy if exists "users can refresh their notification receipts" on public.notification_reads;
create policy "users can refresh their notification receipts" on public.notification_reads
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

-- The return type changes (stable text keys + is_read), so the old function must
-- be dropped rather than replaced.
drop function if exists public.get_my_notifications();

create or replace function public.get_my_notifications()
returns table (
  notification_id text,
  notification_type text,
  notification_title text,
  notification_body text,
  actor_id uuid,
  actor_display_name text,
  actor_username text,
  actor_avatar_url text,
  post_id uuid,
  post_caption text,
  post_media_key text,
  created_at timestamptz,
  is_read boolean
)
language sql
security definer
set search_path = ''
stable
as $$
  with me as (select auth.uid() as id),
  activity as (
    select
      'like:' || pl.user_id::text || ':' || p.id::text || ':'
        || extract(epoch from pl.created_at)::bigint::text as notification_id,
      'like'::text as notification_type,
      'New like'::text as notification_title,
      actor.display_name || ' liked your moment.'::text as notification_body,
      actor.id as actor_id,
      actor.display_name as actor_display_name,
      actor.username as actor_username,
      actor.avatar_url as actor_avatar_url,
      p.id as post_id,
      p.caption as post_caption,
      p.media_key as post_media_key,
      pl.created_at as created_at
    from public.post_likes pl
    join public.posts p on p.id = pl.post_id
    join public.profiles actor on actor.id = pl.user_id
    where p.author_id = (select id from me)
      and pl.user_id <> (select id from me)
      and not exists (
        select 1 from public.blocks b
        where (b.blocker_id = p.author_id and b.blocked_id = pl.user_id)
           or (b.blocker_id = pl.user_id and b.blocked_id = p.author_id)
      )
    union all
    select
      'comment:' || c.id::text,
      'comment'::text,
      'New comment'::text,
      actor.display_name || ' commented on your moment.'::text,
      actor.id, actor.display_name, actor.username, actor.avatar_url,
      p.id, p.caption, p.media_key, c.created_at
    from public.comments c
    join public.posts p on p.id = c.post_id
    join public.profiles actor on actor.id = c.author_id
    where p.author_id = (select id from me)
      and c.author_id <> (select id from me)
      and c.moderation_status = 'visible'
      and not exists (
        select 1 from public.blocks b
        where (b.blocker_id = p.author_id and b.blocked_id = c.author_id)
           or (b.blocker_id = c.author_id and b.blocked_id = p.author_id)
      )
    union all
    select
      'follow:' || f.follower_id::text || ':'
        || extract(epoch from f.created_at)::bigint::text,
      'follow'::text,
      'Follow request'::text,
      actor.display_name || ' wants to follow you. Review it on your profile.'::text,
      actor.id, actor.display_name, actor.username, actor.avatar_url,
      null::uuid, null::text, null::text, f.created_at
    from public.follows f
    join public.profiles actor on actor.id = f.follower_id
    where f.followed_id = (select id from me)
      and f.status = 'pending'
      and f.follower_id <> (select id from me)
      and not exists (
        select 1 from public.blocks b
        where (b.blocker_id = f.followed_id and b.blocked_id = f.follower_id)
           or (b.blocker_id = f.follower_id and b.blocked_id = f.followed_id)
      )
    union all
    select
      'announcement:' || n.id::text,
      'announcement'::text,
      n.title,
      n.body,
      null::uuid, null::text, null::text, null::text,
      null::uuid, null::text, null::text, n.sent_at
    from public.admin_notifications n
    where n.status = 'sent'
      and n.sent_at is not null
      and (
        n.audience = 'all'
        or auth.uid() = any(n.target_user_ids)
        or exists (
          select 1 from public.admin_notification_recipients r
          where r.notification_id = n.id and r.user_id = auth.uid()
        )
      )
  )
  select
    activity.notification_id,
    activity.notification_type,
    activity.notification_title,
    activity.notification_body,
    activity.actor_id,
    activity.actor_display_name,
    activity.actor_username,
    activity.actor_avatar_url,
    activity.post_id,
    activity.post_caption,
    activity.post_media_key,
    activity.created_at,
    exists (
      select 1 from public.notification_reads r
      where r.user_id = (select id from me)
        and r.notification_key = activity.notification_id
    ) as is_read
  from activity
  order by activity.created_at desc
  limit 100;
$$;

revoke all on function public.get_my_notifications() from public;
revoke all on function public.get_my_notifications() from anonymous;
grant execute on function public.get_my_notifications() to authenticated;

create or replace function public.mark_notifications_read(p_keys text[])
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_count integer := 0;
begin
  if v_user is null then
    return 0;
  end if;
  insert into public.notification_reads(user_id, notification_key)
  select v_user, key
  from unnest(coalesce(p_keys, '{}'::text[])) as key
  where key is not null and char_length(key) between 1 and 300
  on conflict (user_id, notification_key) do update set read_at = now();
  get diagnostics v_count = row_count;
  return v_count;
end
$$;

revoke all on function public.mark_notifications_read(text[]) from public;
revoke all on function public.mark_notifications_read(text[]) from anonymous;
grant execute on function public.mark_notifications_read(text[]) to authenticated;

-- -----------------------------------------------------------------------------
-- 5. Admin community overview
-- -----------------------------------------------------------------------------

create or replace function public.admin_community_overview()
returns jsonb
language plpgsql
security definer
stable
set search_path = ''
as $$
declare
  v_result jsonb;
begin
  perform private.require_admin_permission('users.view');
  select jsonb_build_object(
    'suspended_accounts', (select count(*) from public.profiles where account_status = 'suspended'),
    'pending_follow_requests', (select count(*) from public.follows where status = 'pending'),
    'blocks', (select count(*) from public.blocks),
    'warnings', (select count(*) from public.admin_user_warnings),
    'recent_blocks', coalesce((
      select jsonb_agg(to_jsonb(x))
      from (
        select b.created_at, blocker.username as blocker_username, blocked.username as blocked_username
        from public.blocks b
        join public.profiles blocker on blocker.id = b.blocker_id
        join public.profiles blocked on blocked.id = b.blocked_id
        order by b.created_at desc
        limit 20
      ) x
    ), '[]'::jsonb),
    'recent_warnings', coalesce((
      select jsonb_agg(to_jsonb(x))
      from (
        select w.created_at, w.reason, p.username, p.display_name,
               staff.username as issued_by_username
        from public.admin_user_warnings w
        join public.profiles p on p.id = w.user_id
        left join public.profiles staff on staff.id = w.issued_by
        order by w.created_at desc
        limit 20
      ) x
    ), '[]'::jsonb)
  ) into v_result;
  return v_result;
end
$$;

revoke all on function public.admin_community_overview() from public;
revoke all on function public.admin_community_overview() from anonymous;
grant execute on function public.admin_community_overview() to authenticated;

commit;
