-- Local-only assertions for neon/privacy_v5.sql. Run by `npm run verify:rbac`
-- after the RBAC, feature and privacy harnesses. Never run this against production.

\set member      '44444444-4444-4444-4444-444444444444'
\set target      '12121212-1212-1212-1212-121212121212'
\set outsider    'ffffffff-ffff-ffff-ffff-ffffffffffff'
\set bootstrap   '11111111-1111-1111-1111-111111111111'
\set disposable  '99999999-9999-4999-8999-999999999999'

-- Isolate the blocking assertions from the earlier privacy lifecycle.
reset request.jwt.claim.sub;
update public.profiles set profile_visibility = 'public', account_status = 'active' where id = :'target';
delete from public.blocks
where (blocker_id = :'member' and blocked_id = :'target')
   or (blocker_id = :'target' and blocked_id = :'member');

insert into public.posts (id, author_id, caption, media_type, media_key, visibility, sensitive_review_status)
values (
  'b1b1b1b1-b1b1-4b1b-8b1b-b1b1b1b1b1b1',
  :'target',
  'A public post used for block filtering',
  'photo',
  'target/block-filter.jpg',
  'public',
  'safe'
)
on conflict (id) do update set
  author_id = excluded.author_id,
  visibility = excluded.visibility,
  sensitive_review_status = excluded.sensitive_review_status;

set role authenticated;
set request.jwt.claim.sub = '44444444-4444-4444-4444-444444444444';

do $$
declare
  v_state text;
  v_rows integer;
begin
  -- Establish a real relationship first, then prove block_user tears it down.
  perform public.follow_user('12121212-1212-1212-1212-121212121212');
  select count(*) into v_rows from public.follows
  where follower_id = '44444444-4444-4444-4444-444444444444'
    and followed_id = '12121212-1212-1212-1212-121212121212';
  if v_rows <> 1 then
    raise exception 'FAIL: setup follow before blocking was not created.';
  end if;

  v_state := public.block_user('12121212-1212-1212-1212-121212121212');
  if v_state <> 'blocked' then
    raise exception 'FAIL: block_user returned %.', v_state;
  end if;
  if public.get_block_state('12121212-1212-1212-1212-121212121212') <> 'blocked' then
    raise exception 'FAIL: block state was not persisted.';
  end if;

  select count(*) into v_rows from public.follows
  where (follower_id = '44444444-4444-4444-4444-444444444444'
     and followed_id = '12121212-1212-1212-1212-121212121212')
     or (follower_id = '12121212-1212-1212-1212-121212121212'
     and followed_id = '44444444-4444-4444-4444-444444444444');
  if v_rows <> 0 then
    raise exception 'FAIL: blocking left % follow edges behind.', v_rows;
  end if;

  select count(*) into v_rows from public.profiles
  where id = '12121212-1212-1212-1212-121212121212';
  if v_rows <> 0 then
    raise exception 'FAIL: blocked profile is still visible through RLS.';
  end if;

  select count(*) into v_rows from public.posts
  where id = 'b1b1b1b1-b1b1-4b1b-8b1b-b1b1b1b1b1b1';
  if v_rows <> 0 then
    raise exception 'FAIL: blocked author post is still visible through RLS.';
  end if;

  select count(*) into v_rows from public.get_my_blocked_users(30, 0)
  where id = '12121212-1212-1212-1212-121212121212';
  if v_rows <> 1 then
    raise exception 'FAIL: blocked account was not listed.';
  end if;

  raise notice 'PASS: blocking removes follows and hides profile/post content';
end
$$;

reset role;

set role authenticated;
set request.jwt.claim.sub = 'ffffffff-ffff-ffff-ffff-ffffffffffff';
do $$
declare v_rows integer;
begin
  select count(*) into v_rows from public.profiles
  where id = '12121212-1212-1212-1212-121212121212';
  if v_rows <> 1 then
    raise exception 'FAIL: one user block leaked into another viewer.';
  end if;
  raise notice 'PASS: blocks are scoped to the two accounts involved';
end
$$;

reset role;

set role authenticated;
set request.jwt.claim.sub = '12121212-1212-1212-1212-121212121212';
do $$
declare v_state text;
begin
  v_state := public.get_block_state('44444444-4444-4444-4444-444444444444');
  if v_state <> 'blocked_by' then
    raise exception 'FAIL: blocked account saw state % instead of blocked_by.', v_state;
  end if;
  raise notice 'PASS: the blocked account sees a blocked_by state';
end
$$;

reset role;

set role authenticated;
set request.jwt.claim.sub = '44444444-4444-4444-4444-444444444444';
do $$
declare
  v_state text;
  v_rows integer;
begin
  perform public.unblock_user('12121212-1212-1212-1212-121212121212');
  v_state := public.get_block_state('12121212-1212-1212-1212-121212121212');
  if v_state <> 'none' then
    raise exception 'FAIL: unblock left state %.', v_state;
  end if;
  select count(*) into v_rows from public.profiles
  where id = '12121212-1212-1212-1212-121212121212';
  if v_rows <> 1 then
    raise exception 'FAIL: profile stayed hidden after unblock.';
  end if;
  raise notice 'PASS: unblock restores the public profile';
end
$$;

reset role;

-- -----------------------------------------------------------------------------
-- User reports are validated and rate-limited server-side.
-- -----------------------------------------------------------------------------
set role authenticated;
set request.jwt.claim.sub = '44444444-4444-4444-4444-444444444444';
do $$
declare
  v_id uuid;
begin
  v_id := public.report_user('12121212-1212-1212-1212-121212121212', 'harassment', 'Repeated unwanted messages.');
  if v_id is null then
    raise exception 'FAIL: report_user returned no report id.';
  end if;

  begin
    perform public.report_user('12121212-1212-1212-1212-121212121212', 'not-a-category', 'Bad category.');
    raise exception 'FAIL: invalid report category was accepted.';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if;
  end;

  begin
    perform public.report_user('44444444-4444-4444-4444-444444444444', 'other', 'Self report.');
    raise exception 'FAIL: self report was accepted.';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if;
  end;

  raise notice 'PASS: user reports validate category and target';
end
$$;

reset role;

do $$
declare v_rows integer;
begin
  select count(*) into v_rows from public.reports
  where reporter_id = '44444444-4444-4444-4444-444444444444'
    and reported_user_id = '12121212-1212-1212-1212-121212121212'
    and category = 'harassment'
    and status = 'open';
  if v_rows <> 1 then
    raise exception 'FAIL: report row was not stored as expected.';
  end if;
  raise notice 'PASS: user reports store open rows';
end
$$;

-- -----------------------------------------------------------------------------
-- Notification pagination returns a stable total and an offsetable page.
-- -----------------------------------------------------------------------------
set role authenticated;
set request.jwt.claim.sub = '44444444-4444-4444-4444-444444444444';
do $$
declare
  v_rows integer;
  v_total bigint;
begin
  select count(*), max(total_count) into v_rows, v_total
  from public.get_my_notifications(1, 0);
  if v_rows <> 1 then
    raise exception 'FAIL: notification page returned % rows for limit 1.', v_rows;
  end if;
  if v_total is null or v_total < 1 then
    raise exception 'FAIL: notification total_count was not returned.';
  end if;
  raise notice 'PASS: notifications are paginated with a total count';
end
$$;

reset role;

-- -----------------------------------------------------------------------------
-- Self-service deletion cascades the auth user and is blocked for the
-- protected bootstrap Super Admin.
-- -----------------------------------------------------------------------------
insert into neon_auth.user (id, email, name)
values (:'disposable', 'disposable@example.com', 'Disposable Member')
on conflict (id) do nothing;

insert into public.profiles (id, username, display_name, date_of_birth, is_minor, profile_visibility, account_status, guardian_consent_status)
values (:'disposable', 'disposablemember', 'Disposable Member', '1990-01-01', false, 'public', 'active', 'not_required')
on conflict (id) do nothing;

set role authenticated;
set request.jwt.claim.sub = '99999999-9999-4999-8999-999999999999';
do $$
begin
  perform public.delete_my_account();
  raise notice 'PASS: self-service account deletion completed';
end
$$;

reset role;

do $$
declare v_rows integer;
begin
  select count(*) into v_rows from neon_auth.user
  where id = '99999999-9999-4999-8999-999999999999';
  if v_rows <> 0 then
    raise exception 'FAIL: auth user survived self deletion.';
  end if;
  select count(*) into v_rows from public.profiles
  where id = '99999999-9999-4999-8999-999999999999';
  if v_rows <> 0 then
    raise exception 'FAIL: profile survived self deletion.';
  end if;
end
$$;

set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
do $$
begin
  begin
    perform public.delete_my_account();
    raise exception 'FAIL: bootstrap Super Admin deleted their own account.';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if;
  end;
  raise notice 'PASS: the protected bootstrap Super Admin cannot self-delete';
end
$$;

reset role;

do $$
declare v_rows integer;
begin
  select count(*) into v_rows from neon_auth.user
  where id = '11111111-1111-1111-1111-111111111111';
  if v_rows <> 1 then
    raise exception 'FAIL: bootstrap Super Admin was removed.';
  end if;
end
$$;
