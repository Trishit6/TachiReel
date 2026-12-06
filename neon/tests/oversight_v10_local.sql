-- Local-only assertions for neon/oversight_v10.sql. Run by `npm run verify:rbac`.
-- Never run against production.

\set admin      '11111111-1111-1111-1111-111111111111'
\set member     '44444444-4444-4444-4444-444444444444'
\set target     '12121212-1212-1212-1212-121212121212'
\set outsider   'a0000000-0000-4000-8000-000000000006'

reset role;
reset request.jwt.claim.sub;
update public.profiles set account_status = 'active' where id in (:'member', :'target', :'outsider');

insert into public.follows (follower_id, followed_id, status, created_at)
values (:'member', :'target', 'pending', now())
on conflict (follower_id, followed_id) do update set status = 'pending', created_at = now();

set role authenticated;

do $$
declare
  v_page jsonb;
  v_item jsonb;
  v_blocked boolean;
begin
  -- The oversight list is available to users.view staff.
  set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
  v_page := public.admin_list_follow_requests('pending', 'member', 10, 0);
  if (v_page ->> 'total')::int < 1 then
    raise exception 'FAIL: follow request oversight returned no pending rows.';
  end if;
  if (v_page -> 'summary' ->> 'pending')::int < 1 then
    raise exception 'FAIL: follow request summary did not count pending rows.';
  end if;

  v_item := v_page -> 'items' -> 0;
  if v_item -> 'requester' ->> 'username' is null or v_item -> 'target' ->> 'username' is null then
    raise exception 'FAIL: oversight row is missing the public profile summary.';
  end if;
  if (v_item -> 'requester') ? 'email' or (v_item -> 'requester') ? 'bio' or (v_item -> 'target') ? 'date_of_birth' then
    raise exception 'FAIL: oversight payload exposed private profile fields.';
  end if;
  raise notice 'PASS: follow request oversight is read-only and privacy-minimal';

  -- Opening the oversight view is audited, but refreshes are throttled.
  perform public.admin_log_oversight_view('follow_requests');
  perform public.admin_log_oversight_view('follow_requests');
  v_page := public.admin_export_audit(null, null, 'oversight.follow_requests_view', 'user');
  if (v_page ->> 'count')::int <> 1 then
    raise exception 'FAIL: oversight view audit was written % times instead of once.', v_page ->> 'count';
  end if;
  raise notice 'PASS: sensitive oversight views are audited with throttling';

  -- Status filters are validated.
  v_blocked := false;
  begin
    perform public.admin_list_follow_requests('everything', '', 10, 0);
  exception when others then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'FAIL: an unknown follow request status was accepted.';
  end if;
  raise notice 'PASS: follow request oversight rejects unknown statuses';

  -- Ordinary accounts cannot read the oversight queue.
  set request.jwt.claim.sub = 'a0000000-0000-4000-8000-000000000006';
  v_blocked := false;
  begin
    perform public.admin_list_follow_requests('pending', '', 10, 0);
  exception when others then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'FAIL: a non-admin could read follow requests.';
  end if;
  raise notice 'PASS: oversight requires users.view';
end;
$$;

reset role;

-- The media Worker permission helper is server-only; verify it as the database
-- owner, the same role the Worker uses through DATABASE_URL.
do $$
begin
  if not private.admin_has_permission_for('11111111-1111-1111-1111-111111111111', 'posts.view') then
    raise exception 'FAIL: the Super Admin did not pass the media permission check.';
  end if;
  if private.admin_has_permission_for('a0000000-0000-4000-8000-000000000006', 'posts.view') then
    raise exception 'FAIL: a non-admin passed the media permission check.';
  end if;
  raise notice 'PASS: media audit permission check resolves admins correctly';
end;
$$;

set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';

do $$
declare
  v_allowed boolean := true;
begin
  begin
    perform private.admin_has_permission_for('11111111-1111-1111-1111-111111111111', 'posts.view');
  exception when insufficient_privilege then
    v_allowed := false;
  end;
  if v_allowed then
    raise exception 'FAIL: clients could call the media permission helper directly.';
  end if;
  raise notice 'PASS: media audit permission check is server-only';
end;
$$;

reset role;
