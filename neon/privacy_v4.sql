-- =============================================================================
-- TachiReel privacy + follow migration v4
--
-- Additive and idempotent. Apply after neon/features_v3.sql.
--
-- The existing profiles.profile_visibility and public.follows table are the
-- source of truth; this migration adapts them instead of creating duplicates.
--
-- Adds:
--   * private-account post protection in RLS (a public post on a private
--     account is visible only to the owner and accepted followers)
--   * follow_user / unfollow_user / cancel_follow_request / remove_follower
--   * get_follow_state and get_my_followers
--   * set_my_privacy
--   * follow request, accepted, rejected and new-follower notifications
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 1. Follow workflow metadata
-- -----------------------------------------------------------------------------

alter table public.follows add column if not exists responded_at timestamptz;

create index if not exists follows_followed_status_idx
  on public.follows(followed_id, status, created_at desc);
create index if not exists follows_follower_status_idx
  on public.follows(follower_id, status, created_at desc);

-- -----------------------------------------------------------------------------
-- 2. Private account content protection
--
-- A post marked "public" used to be readable by any active member even when
-- its author had a private/followers-only profile. RLS must combine the post
-- visibility with the author's account privacy.
-- -----------------------------------------------------------------------------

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
    or exists (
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
);

-- The insert policy still permits direct writes only in the status the target
-- account is allowed to receive. RPCs below are the supported client path.
drop policy if exists "users can request follows" on public.follows;
create policy "users can request follows" on public.follows for insert to authenticated with check (
  follower_id = auth.uid()
  and status = (
    select case when target.profile_visibility = 'public' then 'accepted' else 'pending' end
    from public.profiles target
    where target.id = followed_id
  )
  and not private.profiles_are_blocked(auth.uid(), followed_id)
  and exists (
    select 1 from public.profiles viewer
    where viewer.id = auth.uid()
      and viewer.account_status = 'active'
      and (not viewer.is_minor or viewer.guardian_consent_status = 'verified')
  )
  and exists (
    select 1 from public.profiles target
    where target.id = followed_id
      and target.account_status = 'active'
      and (not target.is_minor or target.guardian_consent_status = 'verified')
  )
);

-- -----------------------------------------------------------------------------
-- 3. Follow RPCs
-- -----------------------------------------------------------------------------

create or replace function public.follow_user(p_followed_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_target_visibility public.content_visibility;
  v_status text;
begin
  if v_uid is null then
    raise exception 'Authentication required.';
  end if;
  if p_followed_id = v_uid then
    raise exception 'You cannot follow yourself.';
  end if;
  if not exists (
    select 1 from public.profiles
    where id = v_uid
      and account_status = 'active'
      and (not is_minor or guardian_consent_status = 'verified')
  ) then
    raise exception 'Your account is not eligible to follow.';
  end if;

  select profile_visibility into v_target_visibility
  from public.profiles
  where id = p_followed_id
    and account_status = 'active'
    and (not is_minor or guardian_consent_status = 'verified');
  if v_target_visibility is null then
    raise exception 'That account is not available to follow.';
  end if;
  if private.profiles_are_blocked(v_uid, p_followed_id) then
    raise exception 'You cannot follow this account.';
  end if;

  v_status := case when v_target_visibility = 'public' then 'accepted' else 'pending' end;

  insert into public.follows(follower_id, followed_id, status)
  values (v_uid, p_followed_id, v_status)
  on conflict (follower_id, followed_id) do update
  set status = case
        when follows.status = 'accepted' then 'accepted'
        else excluded.status
      end,
      created_at = case
        when follows.status = 'accepted' then follows.created_at
        else now()
      end,
      responded_at = case
        when follows.status = 'accepted' then follows.responded_at
        else null
      end;

  return (
    select status from public.follows
    where follower_id = v_uid and followed_id = p_followed_id
  );
end
$$;

create or replace function public.unfollow_user(p_followed_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'Authentication required.';
  end if;
  delete from public.follows
  where follower_id = v_uid and followed_id = p_followed_id;
end
$$;

create or replace function public.cancel_follow_request(p_followed_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'Authentication required.';
  end if;
  delete from public.follows
  where follower_id = v_uid
    and followed_id = p_followed_id
    and status = 'pending';
end
$$;

create or replace function public.remove_follower(p_follower_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'Authentication required.';
  end if;
  delete from public.follows
  where follower_id = p_follower_id
    and followed_id = v_uid
    and status = 'accepted';
end
$$;

create or replace function public.get_follow_state(p_user_id uuid)
returns text
language plpgsql
security definer
stable
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_status text;
begin
  if v_uid is null then
    return 'none';
  end if;
  if p_user_id = v_uid then
    return 'self';
  end if;
  select status into v_status
  from public.follows
  where follower_id = v_uid and followed_id = p_user_id;
  return case v_status
    when 'accepted' then 'following'
    when 'pending' then 'requested'
    else 'none'
  end;
end
$$;

create or replace function public.get_my_followers(
  p_limit integer default 50,
  p_offset integer default 0
)
returns table (
  follower_id uuid,
  display_name text,
  username text,
  avatar_url text,
  followed_at timestamptz,
  total_count bigint
)
language sql
security definer
stable
set search_path = ''
as $$
  select
    p.id,
    p.display_name,
    p.username,
    p.avatar_url,
    f.created_at,
    count(*) over() as total_count
  from public.follows f
  join public.profiles p on p.id = f.follower_id
  where f.followed_id = (select auth.uid())
    and f.status = 'accepted'
    and not private.profiles_are_blocked(p.id, (select auth.uid()))
  order by f.created_at desc
  offset greatest(coalesce(p_offset, 0), 0)
  limit least(greatest(coalesce(p_limit, 50), 1), 100);
$$;

create or replace function public.set_my_privacy(p_is_private boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_is_minor boolean;
begin
  if v_uid is null then
    raise exception 'Authentication required.';
  end if;
  select is_minor into v_is_minor from public.profiles where id = v_uid;
  if v_is_minor is null then
    raise exception 'Profile not found.';
  end if;
  if v_is_minor and not p_is_private then
    raise exception 'Teen accounts must remain private.';
  end if;
  update public.profiles
  set profile_visibility = case when p_is_private then 'private'::public.content_visibility else 'public'::public.content_visibility end
  where id = v_uid;
end
$$;

-- Keep the existing responder RPC, but record when the decision happened so
-- requesters can receive an accepted/rejected notification.
create or replace function public.respond_to_follow_request(p_follower_id uuid, p_accept boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_follower_id = (select auth.uid()) then
    raise exception 'You cannot respond to your own follow request';
  end if;
  if not exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid())
      and p.account_status = 'active'
      and (not p.is_minor or p.guardian_consent_status = 'verified')
  ) then
    raise exception 'Your account is not eligible to manage follow requests';
  end if;
  if not exists (
    select 1 from public.profiles p
    where p.id = p_follower_id
      and p.account_status = 'active'
      and (not p.is_minor or p.guardian_consent_status = 'verified')
  ) then
    raise exception 'That account is not eligible to follow';
  end if;
  if private.profiles_are_blocked(p_follower_id, (select auth.uid())) then
    raise exception 'You cannot respond to a blocked account';
  end if;

  update public.follows
  set status = case when p_accept then 'accepted' else 'rejected' end,
      responded_at = now()
  where follower_id = p_follower_id
    and followed_id = (select auth.uid())
    and status = 'pending';

  if not found then
    raise exception 'That follow request is no longer pending';
  end if;
end
$$;

revoke all on function public.follow_user(uuid) from public;
revoke all on function public.follow_user(uuid) from anonymous;
grant execute on function public.follow_user(uuid) to authenticated;

revoke all on function public.unfollow_user(uuid) from public;
revoke all on function public.unfollow_user(uuid) from anonymous;
grant execute on function public.unfollow_user(uuid) to authenticated;

revoke all on function public.cancel_follow_request(uuid) from public;
revoke all on function public.cancel_follow_request(uuid) from anonymous;
grant execute on function public.cancel_follow_request(uuid) to authenticated;

revoke all on function public.remove_follower(uuid) from public;
revoke all on function public.remove_follower(uuid) from anonymous;
grant execute on function public.remove_follower(uuid) to authenticated;

revoke all on function public.get_follow_state(uuid) from public;
revoke all on function public.get_follow_state(uuid) from anonymous;
grant execute on function public.get_follow_state(uuid) to authenticated;

revoke all on function public.get_my_followers(integer, integer) from public;
revoke all on function public.get_my_followers(integer, integer) from anonymous;
grant execute on function public.get_my_followers(integer, integer) to authenticated;

revoke all on function public.set_my_privacy(boolean) from public;
revoke all on function public.set_my_privacy(boolean) from anonymous;
grant execute on function public.set_my_privacy(boolean) to authenticated;

-- -----------------------------------------------------------------------------
-- 4. Follow notifications
--
-- Derived from the follows table so a unique relationship never creates a
-- duplicate event. Read receipts are the durable notification_reads table from
-- features_v3.sql.
-- -----------------------------------------------------------------------------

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
    ) as is_read
  from activity
  order by activity.created_at desc
  limit 100;
$$;

revoke all on function public.get_my_notifications() from public;
revoke all on function public.get_my_notifications() from anonymous;
grant execute on function public.get_my_notifications() to authenticated;

commit;
