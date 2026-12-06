-- =============================================================================
-- TachiReel follow lists v8
--
-- Additive and idempotent. Apply after neon/privacy_v5.sql.
-- Adds profile-scoped followers/following list RPCs for the mobile app.
-- Respects account privacy, blocks, and active/guardian consent checks.
-- =============================================================================

begin;

create or replace function public.get_profile_followers(
  p_profile_id uuid,
  p_limit integer default 30,
  p_offset integer default 0
)
returns table (
  user_id uuid,
  display_name text,
  username text,
  avatar_url text,
  bio text,
  profile_visibility public.content_visibility,
  is_minor boolean,
  followed_at timestamptz,
  viewer_follow_state text,
  total_count bigint
)
language plpgsql
security definer
stable
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_target public.profiles%rowtype;
  v_allowed boolean := false;
begin
  if v_uid is null then
    raise exception 'Authentication required.';
  end if;
  if not exists (
    select 1 from public.profiles viewer
    where viewer.id = v_uid
      and viewer.account_status = 'active'
      and (not viewer.is_minor or viewer.guardian_consent_status = 'verified')
  ) then
    raise exception 'Your account is not eligible to view followers.';
  end if;

  select * into v_target from public.profiles p where p.id = p_profile_id;
  if v_target.id is null or v_target.account_status <> 'active' or (v_target.is_minor and v_target.guardian_consent_status <> 'verified') then
    raise exception 'This profile is not available.';
  end if;
  if private.profiles_are_blocked(v_uid, p_profile_id) then
    raise exception 'This profile is not available.';
  end if;

  if p_profile_id = v_uid then
    v_allowed := true;
  elsif v_target.profile_visibility = 'public' then
    v_allowed := true;
  elsif private.follow_is_eligible(v_uid, p_profile_id) then
    v_allowed := true;
  end if;

  if not v_allowed then
    raise exception 'This account is private.';
  end if;

  return query
  select
    p.id,
    p.display_name,
    p.username,
    p.avatar_url,
    p.bio,
    p.profile_visibility,
    p.is_minor,
    f.created_at,
    case
      when p.id = v_uid then 'self'
      when my.status = 'accepted' then 'following'
      when my.status = 'pending' then 'requested'
      else 'none'
    end as viewer_follow_state,
    count(*) over()::bigint as total_count
  from public.follows f
  join public.profiles p on p.id = f.follower_id
  left join public.follows my on my.follower_id = v_uid and my.followed_id = p.id
  where f.followed_id = p_profile_id
    and f.status = 'accepted'
    and p.account_status = 'active'
    and (not p.is_minor or p.guardian_consent_status = 'verified')
    and not private.profiles_are_blocked(v_uid, p.id)
  order by f.created_at desc, p.id desc
  offset greatest(coalesce(p_offset, 0), 0)
  limit least(greatest(coalesce(p_limit, 30), 1), 100);
end
$$;

create or replace function public.get_profile_following(
  p_profile_id uuid,
  p_limit integer default 30,
  p_offset integer default 0
)
returns table (
  user_id uuid,
  display_name text,
  username text,
  avatar_url text,
  bio text,
  profile_visibility public.content_visibility,
  is_minor boolean,
  followed_at timestamptz,
  viewer_follow_state text,
  total_count bigint
)
language plpgsql
security definer
stable
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_target public.profiles%rowtype;
  v_allowed boolean := false;
begin
  if v_uid is null then
    raise exception 'Authentication required.';
  end if;
  if not exists (
    select 1 from public.profiles viewer
    where viewer.id = v_uid
      and viewer.account_status = 'active'
      and (not viewer.is_minor or viewer.guardian_consent_status = 'verified')
  ) then
    raise exception 'Your account is not eligible to view following.';
  end if;

  select * into v_target from public.profiles p where p.id = p_profile_id;
  if v_target.id is null or v_target.account_status <> 'active' or (v_target.is_minor and v_target.guardian_consent_status <> 'verified') then
    raise exception 'This profile is not available.';
  end if;
  if private.profiles_are_blocked(v_uid, p_profile_id) then
    raise exception 'This profile is not available.';
  end if;

  if p_profile_id = v_uid then
    v_allowed := true;
  elsif v_target.profile_visibility = 'public' then
    v_allowed := true;
  elsif private.follow_is_eligible(v_uid, p_profile_id) then
    v_allowed := true;
  end if;

  if not v_allowed then
    raise exception 'This account is private.';
  end if;

  return query
  select
    p.id,
    p.display_name,
    p.username,
    p.avatar_url,
    p.bio,
    p.profile_visibility,
    p.is_minor,
    f.created_at,
    case
      when p.id = v_uid then 'self'
      when my.status = 'accepted' then 'following'
      when my.status = 'pending' then 'requested'
      else 'none'
    end as viewer_follow_state,
    count(*) over()::bigint as total_count
  from public.follows f
  join public.profiles p on p.id = f.followed_id
  left join public.follows my on my.follower_id = v_uid and my.followed_id = p.id
  where f.follower_id = p_profile_id
    and f.status = 'accepted'
    and p.account_status = 'active'
    and (not p.is_minor or p.guardian_consent_status = 'verified')
    and not private.profiles_are_blocked(v_uid, p.id)
  order by f.created_at desc, p.id desc
  offset greatest(coalesce(p_offset, 0), 0)
  limit least(greatest(coalesce(p_limit, 30), 1), 100);
end
$$;

revoke all on function public.get_profile_followers(uuid, integer, integer) from public;
revoke all on function public.get_profile_followers(uuid, integer, integer) from anonymous;
grant execute on function public.get_profile_followers(uuid, integer, integer) to authenticated;

revoke all on function public.get_profile_following(uuid, integer, integer) from public;
revoke all on function public.get_profile_following(uuid, integer, integer) from anonymous;
grant execute on function public.get_profile_following(uuid, integer, integer) to authenticated;

commit;
