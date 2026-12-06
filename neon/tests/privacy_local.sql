-- Local-only assertions for neon/privacy_v4.sql. Run by `npm run verify:rbac`
-- after the RBAC and feature harnesses. Never run this against production.

\set member    '44444444-4444-4444-4444-444444444444'
\set target    '12121212-1212-1212-1212-121212121212'
\set outsider  'ffffffff-ffff-ffff-ffff-ffffffffffff'

update public.profiles set profile_visibility = 'public', account_status = 'active' where id = :'member';
update public.profiles set profile_visibility = 'private', account_status = 'active' where id = :'target';
update public.profiles set profile_visibility = 'public', account_status = 'active' where id = :'outsider';
delete from public.follows
where (follower_id = :'member' and followed_id = :'target')
   or (follower_id = :'target' and followed_id = :'member')
   or (follower_id = :'member' and followed_id = :'outsider');

insert into public.posts (id, author_id, caption, media_type, media_key, visibility, sensitive_review_status)
values (
  'e1e1e1e1-e1e1-e1e1-e1e1-e1e1e1e1e1e1',
  :'target',
  'A public-looking post on a private account',
  'photo',
  'target/private-public.jpg',
  'public',
  'safe'
)
on conflict (id) do update set
  author_id = excluded.author_id,
  visibility = excluded.visibility,
  sensitive_review_status = excluded.sensitive_review_status;

-- -----------------------------------------------------------------------------
-- Private request lifecycle
-- -----------------------------------------------------------------------------
set role authenticated;
set request.jwt.claim.sub = '44444444-4444-4444-4444-444444444444';

do $$
declare
  v_status text;
  v_state text;
  v_visible integer;
  v_rows integer;
begin
  v_status := public.follow_user('12121212-1212-1212-1212-121212121212');
  if v_status <> 'pending' then
    raise exception 'FAIL: private account follow did not create a pending request (%).', v_status;
  end if;

  v_status := public.follow_user('12121212-1212-1212-1212-121212121212');
  if v_status <> 'pending' then
    raise exception 'FAIL: duplicate private follow changed the request state.';
  end if;
  select count(*) into v_rows from public.follows
  where follower_id = '44444444-4444-4444-4444-444444444444'
    and followed_id = '12121212-1212-1212-1212-121212121212';
  if v_rows <> 1 then
    raise exception 'FAIL: duplicate follow request created % rows.', v_rows;
  end if;

  v_state := public.get_follow_state('12121212-1212-1212-1212-121212121212');
  if v_state <> 'requested' then
    raise exception 'FAIL: follow state is % instead of requested.', v_state;
  end if;

  select count(*) into v_visible from public.posts
  where id = 'e1e1e1e1-e1e1-e1e1-e1e1-e1e1e1e1e1e1';
  if v_visible <> 0 then
    raise exception 'FAIL: pending requester could read a private account post.';
  end if;

  raise notice 'PASS: private follows create one pending request and hide content';
end
$$;

reset role;

set role authenticated;
set request.jwt.claim.sub = '12121212-1212-1212-1212-121212121212';
do $$
declare
  v_rows integer;
begin
  select count(*) into v_rows from public.get_my_follow_requests()
  where follower_id = '44444444-4444-4444-4444-444444444444';
  if v_rows <> 1 then
    raise exception 'FAIL: owner did not see the pending request.';
  end if;
  perform public.respond_to_follow_request('44444444-4444-4444-4444-444444444444', true);
  select count(*) into v_rows from public.follows
  where follower_id = '44444444-4444-4444-4444-444444444444'
    and followed_id = '12121212-1212-1212-1212-121212121212'
    and status = 'accepted';
  if v_rows <> 1 then
    raise exception 'FAIL: accepting a request did not create an accepted follow.';
  end if;
  raise notice 'PASS: owner can accept a pending request';
end
$$;

reset role;

set role authenticated;
set request.jwt.claim.sub = '44444444-4444-4444-4444-444444444444';
do $$
declare
  v_state text;
  v_visible integer;
  v_accepted integer;
begin
  v_state := public.get_follow_state('12121212-1212-1212-1212-121212121212');
  if v_state <> 'following' then
    raise exception 'FAIL: accepted request state is %.', v_state;
  end if;
  select count(*) into v_visible from public.posts
  where id = 'e1e1e1e1-e1e1-e1e1-e1e1-e1e1e1e1e1e1';
  if v_visible <> 1 then
    raise exception 'FAIL: accepted follower could not read the private post.';
  end if;
  select count(*) into v_accepted from public.get_my_notifications()
  where notification_type = 'follow_accepted'
    and actor_id = '12121212-1212-1212-1212-121212121212';
  if v_accepted < 1 then
    raise exception 'FAIL: requester did not receive an acceptance notification.';
  end if;
  raise notice 'PASS: accepted followers can read private content and are notified';
end
$$;

reset role;

set role authenticated;
set request.jwt.claim.sub = '12121212-1212-1212-1212-121212121212';
do $$
declare
  v_rows integer;
begin
  select count(*) into v_rows from public.get_my_notifications()
  where notification_type = 'follow'
    and actor_id = '44444444-4444-4444-4444-444444444444';
  if v_rows < 1 then
    raise exception 'FAIL: owner did not receive a new-follower notification.';
  end if;
  perform public.remove_follower('44444444-4444-4444-4444-444444444444');
  select count(*) into v_rows from public.get_my_followers(50, 0)
  where follower_id = '44444444-4444-4444-4444-444444444444';
  if v_rows <> 0 then
    raise exception 'FAIL: removed follower is still listed.';
  end if;
  raise notice 'PASS: owner can list and remove followers';
end
$$;

reset role;

-- -----------------------------------------------------------------------------
-- Rejection, cancellation and public follows
-- -----------------------------------------------------------------------------
set role authenticated;
set request.jwt.claim.sub = '44444444-4444-4444-4444-444444444444';

do $$
declare
  v_status text;
  v_state text;
  v_rows integer;
begin
  v_status := public.follow_user('12121212-1212-1212-1212-121212121212');
  if v_status <> 'pending' then
    raise exception 'FAIL: re-request after removal was not pending.';
  end if;
  perform public.cancel_follow_request('12121212-1212-1212-1212-121212121212');
  v_state := public.get_follow_state('12121212-1212-1212-1212-121212121212');
  if v_state <> 'none' then
    raise exception 'FAIL: cancelled request is still %.', v_state;
  end if;

  v_status := public.follow_user('ffffffff-ffff-ffff-ffff-ffffffffffff');
  if v_status <> 'accepted' then
    raise exception 'FAIL: public follow was not immediate (%).', v_status;
  end if;
  v_state := public.get_follow_state('ffffffff-ffff-ffff-ffff-ffffffffffff');
  if v_state <> 'following' then
    raise exception 'FAIL: public follow state is %.', v_state;
  end if;
  perform public.unfollow_user('ffffffff-ffff-ffff-ffff-ffffffffffff');
  v_state := public.get_follow_state('ffffffff-ffff-ffff-ffff-ffffffffffff');
  if v_state <> 'none' then
    raise exception 'FAIL: public unfollow did not remove the relationship.';
  end if;
  raise notice 'PASS: requests can be cancelled and public follows are immediate';
end
$$;

reset role;

set role authenticated;
set request.jwt.claim.sub = '44444444-4444-4444-4444-444444444444';
select public.follow_user('12121212-1212-1212-1212-121212121212');
reset role;

set role authenticated;
set request.jwt.claim.sub = '12121212-1212-1212-1212-121212121212';
do $$
declare
  v_rows integer;
begin
  perform public.respond_to_follow_request('44444444-4444-4444-4444-444444444444', false);
  select count(*) into v_rows from public.follows
  where follower_id = '44444444-4444-4444-4444-444444444444'
    and followed_id = '12121212-1212-1212-1212-121212121212'
    and status = 'accepted';
  if v_rows <> 0 then
    raise exception 'FAIL: rejection created an accepted follow.';
  end if;
  raise notice 'PASS: rejecting a request never creates a follower';
end
$$;

reset role;

set role authenticated;
set request.jwt.claim.sub = '44444444-4444-4444-4444-444444444444';
do $$
declare
  v_rows integer;
begin
  select count(*) into v_rows from public.get_my_notifications()
  where notification_type = 'follow_rejected'
    and actor_id = '12121212-1212-1212-1212-121212121212';
  if v_rows < 1 then
    raise exception 'FAIL: requester was not notified of the rejection.';
  end if;
  begin
    perform public.follow_user('44444444-4444-4444-4444-444444444444');
    raise exception 'FAIL: self-follow was accepted.';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if;
    raise notice 'PASS: self-follow is rejected';
  end;
  raise notice 'PASS: rejection notification is delivered to the requester';
end
$$;

reset role;

-- -----------------------------------------------------------------------------
-- Privacy setting
-- -----------------------------------------------------------------------------
set role authenticated;
set request.jwt.claim.sub = '44444444-4444-4444-4444-444444444444';
do $$
declare
  v_visibility public.content_visibility;
begin
  perform public.set_my_privacy(true);
  select profile_visibility into v_visibility from public.profiles
  where id = '44444444-4444-4444-4444-444444444444';
  if v_visibility <> 'private' then
    raise exception 'FAIL: private setting was not persisted.';
  end if;
  perform public.set_my_privacy(false);
  select profile_visibility into v_visibility from public.profiles
  where id = '44444444-4444-4444-4444-444444444444';
  if v_visibility <> 'public' then
    raise exception 'FAIL: public setting was not persisted.';
  end if;
  raise notice 'PASS: account privacy persists to profiles.profile_visibility';
end
$$;

reset role;
