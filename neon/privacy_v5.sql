-- =============================================================================
-- TachiReel privacy v5: blocking, user reports and self-service deletion
-- =============================================================================
-- Additive and safe to re-run on an existing database that has already applied
-- schema.sql, admin_schema.sql, admin_rbac_v2.sql, features_v3.sql and
-- privacy_v4.sql.
--
-- Blocking is enforced in Postgres, not just hidden in the UI:
--   * profiles, posts and comments are filtered in RLS in both directions;
--   * search uses the same profile RLS policy;
--   * follows are removed when a block is created;
--   * existing conversation/message policies already use
--     private.conversation_is_blocked(...).
-- -----------------------------------------------------------------------------

create index if not exists blocks_blocked_idx on public.blocks(blocked_id, blocker_id);
create index if not exists reports_reporter_created_idx on public.reports(reporter_id, created_at desc);

-- -----------------------------------------------------------------------------
-- 1. Read policies: blocked profiles, posts and comments disappear.
-- -----------------------------------------------------------------------------

drop policy if exists "users can read own profile or accepted public profiles" on public.profiles;
create policy "users can read own profile or accepted public profiles" on public.profiles for select to authenticated using (
  id = auth.uid()
  or (
    not private.profiles_are_blocked(auth.uid(), id)
    and (
      (
        account_status = 'active'
        and profile_visibility = 'public'
        and (not is_minor or guardian_consent_status = 'verified')
      )
      or private.follow_is_eligible(auth.uid(), id)
    )
  )
);

drop policy if exists "eligible users can read posts" on public.posts;
create policy "eligible users can read posts" on public.posts for select to authenticated using (
  exists (
    select 1 from public.profiles viewer
    where viewer.id = auth.uid()
      and viewer.account_status = 'active'
  )
  and sensitive_review_status = 'safe'
  and (
    author_id = auth.uid()
    or (
      not private.profiles_are_blocked(auth.uid(), author_id)
      and exists (
        select 1 from public.profiles author
        where author.id = author_id
          and author.account_status = 'active'
          and (not author.is_minor or author.guardian_consent_status = 'verified')
          and (
            (author.profile_visibility = 'public' and visibility = 'public')
            or (
              visibility in ('public', 'followers')
              and private.follow_is_eligible(auth.uid(), author_id)
            )
          )
      )
    )
  )
);

drop policy if exists "users can read comments on readable posts" on public.comments;
create policy "users can read comments on readable posts" on public.comments for select to authenticated using (
  exists (select 1 from public.posts p where p.id = post_id)
  and not private.profiles_are_blocked(auth.uid(), author_id)
);

-- -----------------------------------------------------------------------------
-- 2. Blocking RPCs. Direct table writes are still constrained by RLS, but the
--    RPC is the supported path because it also tears down follow edges.
-- -----------------------------------------------------------------------------

create or replace function public.get_block_state(p_user_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_me uuid := auth.uid();
begin
  if v_me is null or p_user_id is null or p_user_id = v_me then
    return 'none';
  end if;
  if exists (
    select 1 from public.blocks b
    where b.blocker_id = v_me and b.blocked_id = p_user_id
  ) then
    return 'blocked';
  end if;
  if exists (
    select 1 from public.blocks b
    where b.blocker_id = p_user_id and b.blocked_id = v_me
  ) then
    return 'blocked_by';
  end if;
  return 'none';
end;
$$;

revoke all on function public.get_block_state(uuid) from public;
revoke all on function public.get_block_state(uuid) from anonymous;
grant execute on function public.get_block_state(uuid) to authenticated;

create or replace function public.block_user(p_user_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare v_me uuid := auth.uid();
begin
  if v_me is null then
    raise exception using message = 'Log in to block an account.', errcode = '42501';
  end if;
  if p_user_id is null or p_user_id = v_me then
    raise exception 'You cannot block your own account.';
  end if;
  if not exists (
    select 1 from public.profiles p
    where p.id = p_user_id and p.account_status = 'active'
  ) then
    raise exception 'That account is not available to block.';
  end if;

  insert into public.blocks (blocker_id, blocked_id)
  values (v_me, p_user_id)
  on conflict (blocker_id, blocked_id) do nothing;

  -- Blocking ends any existing relationship in both directions, including
  -- pending requests. This is intentionally a single transaction.
  delete from public.follows f
  where (f.follower_id = v_me and f.followed_id = p_user_id)
     or (f.follower_id = p_user_id and f.followed_id = v_me);

  return 'blocked';
end;
$$;

revoke all on function public.block_user(uuid) from public;
revoke all on function public.block_user(uuid) from anonymous;
grant execute on function public.block_user(uuid) to authenticated;

create or replace function public.unblock_user(p_user_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare v_me uuid := auth.uid();
begin
  if v_me is null then
    raise exception using message = 'Log in to unblock an account.', errcode = '42501';
  end if;
  delete from public.blocks b
  where b.blocker_id = v_me and b.blocked_id = p_user_id;
  return 'none';
end;
$$;

revoke all on function public.unblock_user(uuid) from public;
revoke all on function public.unblock_user(uuid) from anonymous;
grant execute on function public.unblock_user(uuid) to authenticated;

create or replace function public.get_my_blocked_users(
  p_limit integer default 30,
  p_offset integer default 0
)
returns table (
  id uuid,
  username text,
  display_name text,
  avatar_url text,
  blocked_at timestamptz,
  total_count bigint
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    p.id,
    p.username,
    p.display_name,
    p.avatar_url,
    b.created_at as blocked_at,
    count(*) over() as total_count
  from public.blocks b
  join public.profiles p on p.id = b.blocked_id
  where b.blocker_id = auth.uid()
  order by b.created_at desc
  offset greatest(coalesce(p_offset, 0), 0)
  limit least(greatest(coalesce(p_limit, 30), 1), 100);
$$;

revoke all on function public.get_my_blocked_users(integer, integer) from public;
revoke all on function public.get_my_blocked_users(integer, integer) from anonymous;
grant execute on function public.get_my_blocked_users(integer, integer) to authenticated;

-- -----------------------------------------------------------------------------
-- 3. Paginated notifications. The previous RPC was capped at 100 rows with no
--    offset; callers keep the no-argument call through the defaults.
-- -----------------------------------------------------------------------------

drop function if exists public.get_my_notifications();

create or replace function public.get_my_notifications(
  p_limit integer default 50,
  p_offset integer default 0
)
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
  is_read boolean,
  total_count bigint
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
      and not private.profiles_are_blocked(p.author_id, pl.user_id)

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
      and not private.profiles_are_blocked(p.author_id, c.author_id)

    union all
    select
      'follow_request:' || f.follower_id::text || ':' || f.followed_id::text || ':'
        || extract(epoch from f.created_at)::bigint::text,
      'follow_request'::text,
      'Follow request'::text,
      actor.display_name || ' wants to follow you.'::text,
      actor.id, actor.display_name, actor.username, actor.avatar_url,
      null::uuid, null::text, null::text, f.created_at
    from public.follows f
    join public.profiles actor on actor.id = f.follower_id
    where f.followed_id = (select id from me)
      and f.status = 'pending'
      and f.follower_id <> (select id from me)
      and not private.profiles_are_blocked(f.follower_id, f.followed_id)

    union all
    select
      'new_follower:' || f.follower_id::text || ':' || f.followed_id::text || ':'
        || extract(epoch from coalesce(f.responded_at, f.created_at))::bigint::text,
      'follow'::text,
      'New follower'::text,
      actor.display_name || ' started following you.'::text,
      actor.id, actor.display_name, actor.username, actor.avatar_url,
      null::uuid, null::text, null::text, coalesce(f.responded_at, f.created_at)
    from public.follows f
    join public.profiles actor on actor.id = f.follower_id
    where f.followed_id = (select id from me)
      and f.status = 'accepted'
      and f.follower_id <> (select id from me)
      and not private.profiles_are_blocked(f.follower_id, f.followed_id)

    union all
    select
      'follow_accepted:' || f.follower_id::text || ':' || f.followed_id::text || ':'
        || extract(epoch from f.responded_at)::bigint::text,
      'follow_accepted'::text,
      'Follow request accepted'::text,
      actor.display_name || ' accepted your follow request.'::text,
      actor.id, actor.display_name, actor.username, actor.avatar_url,
      null::uuid, null::text, null::text, f.responded_at
    from public.follows f
    join public.profiles actor on actor.id = f.followed_id
    where f.follower_id = (select id from me)
      and f.status = 'accepted'
      and f.responded_at is not null
      and f.followed_id <> (select id from me)
      and not private.profiles_are_blocked(f.follower_id, f.followed_id)

    union all
    select
      'follow_rejected:' || f.follower_id::text || ':' || f.followed_id::text || ':'
        || extract(epoch from f.responded_at)::bigint::text,
      'follow_rejected'::text,
      'Follow request declined'::text,
      actor.display_name || ' declined your follow request.'::text,
      actor.id, actor.display_name, actor.username, actor.avatar_url,
      null::uuid, null::text, null::text, f.responded_at
    from public.follows f
    join public.profiles actor on actor.id = f.followed_id
    where f.follower_id = (select id from me)
      and f.status = 'rejected'
      and f.responded_at is not null
      and f.followed_id <> (select id from me)
      and not private.profiles_are_blocked(f.follower_id, f.followed_id)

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
    ) as is_read,
    count(*) over() as total_count
  from activity
  order by activity.created_at desc
  offset greatest(coalesce(p_offset, 0), 0)
  limit least(greatest(coalesce(p_limit, 50), 1), 100);
$$;

revoke all on function public.get_my_notifications(integer, integer) from public;
revoke all on function public.get_my_notifications(integer, integer) from anonymous;
grant execute on function public.get_my_notifications(integer, integer) to authenticated;

-- -----------------------------------------------------------------------------
-- 4. User reports. Validation and a small per-account rate limit live here so
--    a modified client cannot write arbitrary report rows.
-- -----------------------------------------------------------------------------

create or replace function public.report_user(
  p_user_id uuid,
  p_category text default 'other',
  p_reason text default ''
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v_reason text := trim(coalesce(p_reason, ''));
  v_category text := coalesce(nullif(trim(p_category), ''), 'other');
  v_recent integer;
  v_id uuid;
begin
  if v_me is null then
    raise exception using message = 'Log in to report an account.', errcode = '42501';
  end if;
  if p_user_id is null or p_user_id = v_me then
    raise exception 'You cannot report your own account.';
  end if;
  if not exists (
    select 1 from public.profiles p
    where p.id = p_user_id and p.account_status = 'active'
  ) then
    raise exception 'That account is not available to report.';
  end if;
  if v_category not in ('inappropriate', 'harassment', 'spam', 'fake_account', 'impersonation', 'copyright', 'other') then
    raise exception 'Choose a valid report category.';
  end if;
  if char_length(v_reason) < 3 then
    raise exception 'Tell us briefly what happened.';
  end if;
  if char_length(v_reason) > 1000 then
    raise exception 'Keep the report under 1000 characters.';
  end if;

  select count(*)::int into v_recent
  from public.reports r
  where r.reporter_id = v_me
    and r.created_at > now() - interval '24 hours';
  if v_recent >= 20 then
    raise exception 'You have sent several reports today. Please try again later.';
  end if;

  insert into public.reports (reporter_id, reported_user_id, reason, category)
  values (v_me, p_user_id, v_reason, v_category)
  returning id into v_id;

  return v_id;
end;
$$;

revoke all on function public.report_user(uuid, text, text) from public;
revoke all on function public.report_user(uuid, text, text) from anonymous;
grant execute on function public.report_user(uuid, text, text) to authenticated;

-- -----------------------------------------------------------------------------
-- 5. Self-service account deletion. The auth user is the root of the data
--    graph, so deleting it cascades profiles, posts, comments, messages,
--    follows, saves and reports through the existing foreign keys.
--
--    The bootstrap Super Admin is deliberately protected, and the last active
--    Super Admin cannot delete themselves and leave the platform unmanaged.
-- -----------------------------------------------------------------------------

create or replace function public.delete_my_account()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v_is_super boolean;
  v_super_count integer;
begin
  if v_me is null then
    raise exception using message = 'Log in to delete your account.', errcode = '42501';
  end if;

  if exists (
    select 1
    from public.admin_roles r
    join neon_auth.user u on u.id = r.user_id
    where r.user_id = v_me
      and r.role = 'super_admin'
      and r.is_active
      and lower(coalesce(u.email, '')) = 'admin@admin.com'
  ) then
    raise exception 'The initial Super Admin account cannot be deleted here. Use the server-side seed process.';
  end if;

  select exists (
    select 1 from public.admin_roles r
    where r.user_id = v_me and r.role = 'super_admin' and r.is_active
  ) into v_is_super;

  if v_is_super then
    select count(*)::int into v_super_count
    from public.admin_roles r
    where r.role = 'super_admin' and r.is_active;
    if v_super_count <= 1 then
      raise exception 'At least one active Super Admin must remain. Promote another administrator first.';
    end if;
  end if;

  delete from neon_auth.user where id = v_me;
end;
$$;

revoke all on function public.delete_my_account() from public;
revoke all on function public.delete_my_account() from anonymous;
grant execute on function public.delete_my_account() to authenticated;

comment on function public.delete_my_account() is
  'Deletes the signed-in auth user and cascades their TachiReel data. Protected for the bootstrap and last active Super Admin.';
