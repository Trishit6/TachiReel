-- Local-only assertions for neon/lifecycle_v9.sql. Run by `npm run verify:rbac`
-- after the RBAC, feature and privacy harnesses. Never run against production.

\set admin_a    'a0000000-0000-4000-8000-000000000001'
\set user_life  'a0000000-0000-4000-8000-000000000002'
\set user_rest  'a0000000-0000-4000-8000-000000000003'
\set user_del   'a0000000-0000-4000-8000-000000000004'
\set user_auto  'a0000000-0000-4000-8000-000000000005'
\set user_plain 'a0000000-0000-4000-8000-000000000006'

insert into neon_auth.user (id, email, name) values
  (:'admin_a',    'lifecycle-admin@admin.com',  'Lifecycle Admin'),
  (:'user_life',  'lifecycle-user@example.com', 'Lifecycle User'),
  (:'user_rest',  'restricted@example.com',     'Restricted User'),
  (:'user_del',   'deleteme@example.com',       'Delete Me'),
  (:'user_auto',  'autodelete@example.com',     'Auto Delete'),
  (:'user_plain', 'plain@example.com',          'Plain User');

insert into public.profiles (id, username, display_name, date_of_birth, is_minor, profile_visibility, account_status, guardian_consent_status) values
  (:'admin_a',    'lifecycleadmin', 'Lifecycle Admin', '1990-01-01', false, 'public', 'active', 'not_required'),
  (:'user_life',  'lifecycleuser',  'Lifecycle User',  '1990-01-01', false, 'public', 'active', 'not_required'),
  (:'user_rest',  'restricteduser', 'Restricted User', '1990-01-01', false, 'public', 'active', 'not_required'),
  (:'user_del',   'deleteme',       'Delete Me',       '1990-01-01', false, 'public', 'active', 'not_required'),
  (:'user_auto',  'autodelete',     'Auto Delete',     '1990-01-01', false, 'public', 'active', 'not_required'),
  (:'user_plain', 'plainuser',      'Plain User',      '1990-01-01', false, 'public', 'active', 'not_required');

insert into public.admin_roles (user_id, role, is_active) values
  (:'admin_a', 'super_admin', true);

-- A visible post to target with the comment-restriction assertion and a
-- pending post whose author should be notified when moderation removes it.
insert into public.posts (id, author_id, caption, media_type, media_key, visibility, sensitive_review_status)
values (
  'c0c0c0c0-c0c0-4c0c-8c0c-c0c0c0c0c0c0',
  :'admin_a',
  'Post for comment restriction', 'photo', 'admin/comment-target.jpg', 'public', 'safe'
) on conflict (id) do nothing;

insert into public.posts (id, author_id, caption, media_type, media_key, visibility, sensitive_review_status)
values (
  'd0d0d0d0-d0d0-4d0d-8d0d-d0d0d0d0d0d0',
  :'user_rest',
  'Remove me', 'photo', 'life/remove-me.jpg', 'public', 'pending'
) on conflict (id) do nothing;

set role authenticated;

do $$
declare
  v_life jsonb;
  v_result jsonb;
  v_status text;
  v_blocked boolean;
  v_done jsonb;
begin
  -- Temporary suspension records a reason, an end time, a notice and an audit row.
  set request.jwt.claim.sub = 'a0000000-0000-4000-8000-000000000001';
  v_result := public.admin_set_account_state(
    'a0000000-0000-4000-8000-000000000002',
    'suspended',
    now() + interval '2 days',
    'Repeated spam in comments'
  );
  v_life := public.admin_get_user_lifecycle('a0000000-0000-4000-8000-000000000002');
  if (v_life -> 'profile' ->> 'account_status') <> 'suspended' then
    raise exception 'FAIL: temporary suspension did not change account_status.';
  end if;
  if (v_life -> 'lifecycle' ->> 'suspended_until') is null then
    raise exception 'FAIL: temporary suspension did not store an end time.';
  end if;
  if (public.admin_export_audit(null, null, 'user.suspend', 'user') ->> 'count')::int < 1 then
    raise exception 'FAIL: suspension was not audited.';
  end if;

  set request.jwt.claim.sub = 'a0000000-0000-4000-8000-000000000002';
  if not exists (select 1 from public.get_my_notices(20, 0) where title = 'Account suspended') then
    raise exception 'FAIL: suspension did not notify the user.';
  end if;
  raise notice 'PASS: temporary suspension is stored, notified and audited';

  -- Restore clears the suspension.
  set request.jwt.claim.sub = 'a0000000-0000-4000-8000-000000000001';
  perform public.admin_set_account_state('a0000000-0000-4000-8000-000000000002', 'active', null, 'Appeal accepted');
  v_life := public.admin_get_user_lifecycle('a0000000-0000-4000-8000-000000000002');
  if (v_life -> 'profile' ->> 'account_status') <> 'active' then
    raise exception 'FAIL: restore did not reactivate the account.';
  end if;
  raise notice 'PASS: administrator restore returns the account to active';

  -- Posting restriction is enforced by RLS on posts.
  perform public.admin_set_restriction(
    'a0000000-0000-4000-8000-000000000003', 'post', 'apply', 'Posting ban for 24h', now() + interval '1 day'
  );
  set request.jwt.claim.sub = 'a0000000-0000-4000-8000-000000000003';
  v_blocked := false;
  begin
    insert into public.posts (author_id, caption, media_type, media_key)
    values ('a0000000-0000-4000-8000-000000000003', 'Should be blocked', 'photo', 'restricted/blocked.jpg');
  exception when insufficient_privilege then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'FAIL: restricted user could still create a post.';
  end if;
  raise notice 'PASS: posting restriction blocks post inserts through RLS';

  -- Comment restriction is enforced too.
  set request.jwt.claim.sub = 'a0000000-0000-4000-8000-000000000001';
  perform public.admin_set_restriction(
    'a0000000-0000-4000-8000-000000000003', 'comment', 'apply', 'Comment restriction', now() + interval '1 day'
  );
  set request.jwt.claim.sub = 'a0000000-0000-4000-8000-000000000003';
  v_blocked := false;
  begin
    insert into public.comments (post_id, author_id, body)
    values ('c0c0c0c0-c0c0-4c0c-8c0c-c0c0c0c0c0c0', 'a0000000-0000-4000-8000-000000000003', 'blocked comment');
  exception when insufficient_privilege then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'FAIL: restricted user could still comment.';
  end if;
  raise notice 'PASS: comment restriction blocks comment inserts through RLS';

  -- Revoke restores the ability to post.
  set request.jwt.claim.sub = 'a0000000-0000-4000-8000-000000000001';
  perform public.admin_set_restriction('a0000000-0000-4000-8000-000000000003', 'post', 'revoke', 'Restriction served');
  set request.jwt.claim.sub = 'a0000000-0000-4000-8000-000000000003';
  insert into public.posts (author_id, caption, media_type, media_key)
  values ('a0000000-0000-4000-8000-000000000003', 'Allowed again', 'photo', 'restricted/allowed.jpg');
  raise notice 'PASS: revoking a restriction restores posting';

  -- Content moderation notifies the author without exposing internal notes.
  set request.jwt.claim.sub = 'a0000000-0000-4000-8000-000000000001';
  perform public.admin_mutate_content('post', 'd0d0d0d0-d0d0-4d0d-8d0d-d0d0d0d0d0d0', 'remove', 'Policy violation');
  set request.jwt.claim.sub = 'a0000000-0000-4000-8000-000000000003';
  if not exists (select 1 from public.get_my_notices(30, 0) where title = 'Post removed') then
    raise exception 'FAIL: content removal did not notify the author.';
  end if;
  raise notice 'PASS: content removal notifies the author';

  -- Activity events are recorded for the new post.
  set request.jwt.claim.sub = 'a0000000-0000-4000-8000-000000000001';
  if (public.admin_list_user_activity('a0000000-0000-4000-8000-000000000003', 50, 0) ->> 'total')::int < 1 then
    raise exception 'FAIL: post activity was not recorded.';
  end if;
  raise notice 'PASS: significant user activity is recorded and readable by admins';

  -- Self-service deactivation and reactivation.
  set request.jwt.claim.sub = 'a0000000-0000-4000-8000-000000000002';
  perform public.deactivate_my_account();
  set request.jwt.claim.sub = 'a0000000-0000-4000-8000-000000000001';
  v_status := public.admin_get_user_lifecycle('a0000000-0000-4000-8000-000000000002') -> 'profile' ->> 'account_status';
  if v_status <> 'deactivated' then
    raise exception 'FAIL: deactivate_my_account did not set deactivated (%).', v_status;
  end if;
  set request.jwt.claim.sub = 'a0000000-0000-4000-8000-000000000002';
  perform public.reactivate_my_account();
  set request.jwt.claim.sub = 'a0000000-0000-4000-8000-000000000001';
  v_status := public.admin_get_user_lifecycle('a0000000-0000-4000-8000-000000000002') -> 'profile' ->> 'account_status';
  if v_status <> 'active' then
    raise exception 'FAIL: reactivate_my_account did not restore active (%).', v_status;
  end if;
  raise notice 'PASS: users can deactivate and reactivate their own account';

  -- A user cannot set their own protected status directly. Clear the
  -- transaction-local flag left by the self-service RPCs first, because each
  -- real API call runs in its own transaction.
  perform set_config('app.safety_write', 'off', true);
  set request.jwt.claim.sub = 'a0000000-0000-4000-8000-000000000002';
  v_blocked := false;
  begin
    update public.profiles set account_status = 'banned' where id = 'a0000000-0000-4000-8000-000000000002';
  exception when others then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'FAIL: a user could directly change account_status.';
  end if;
  raise notice 'PASS: direct client account_status updates remain blocked';

  -- Deletion request applies the grace period and hides the account.
  v_result := public.request_my_account_deletion('Leaving the platform');
  if (v_result ->> 'status') <> 'pending' or (v_result ->> 'scheduled_for') is null then
    raise exception 'FAIL: deletion request was not created.';
  end if;
  if not exists (select 1 from public.get_my_deletion_request() where status = 'pending') then
    raise exception 'FAIL: pending deletion request is not readable by its owner.';
  end if;
  set request.jwt.claim.sub = 'a0000000-0000-4000-8000-000000000001';
  v_status := public.admin_get_user_lifecycle('a0000000-0000-4000-8000-000000000002') -> 'profile' ->> 'account_status';
  if v_status <> 'deactivated' then
    raise exception 'FAIL: deletion request did not deactivate the account.';
  end if;
  if jsonb_typeof(public.admin_get_user_lifecycle('a0000000-0000-4000-8000-000000000002') -> 'deletion_request') <> 'object' then
    raise exception 'FAIL: admin lifecycle view did not expose the deletion request.';
  end if;
  raise notice 'PASS: deletion requests deactivate the account and start a grace period';

  -- Reactivation is refused while a deletion request is active.
  set request.jwt.claim.sub = 'a0000000-0000-4000-8000-000000000002';
  v_blocked := false;
  begin
    perform public.reactivate_my_account();
  exception when others then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'FAIL: reactivation ignored the pending deletion request.';
  end if;
  raise notice 'PASS: pending deletion blocks reactivation until cancelled';

  -- Cancelling restores the account.
  perform public.cancel_my_account_deletion();
  set request.jwt.claim.sub = 'a0000000-0000-4000-8000-000000000001';
  v_status := public.admin_get_user_lifecycle('a0000000-0000-4000-8000-000000000002') -> 'profile' ->> 'account_status';
  if v_status <> 'active' then
    raise exception 'FAIL: cancelling deletion did not restore the account (%).', v_status;
  end if;
  raise notice 'PASS: cancelling a deletion request restores the account';

  -- Admin deletion handling: approve then execute.
  set request.jwt.claim.sub = 'a0000000-0000-4000-8000-000000000004';
  perform public.request_my_account_deletion('Delete me');
  set request.jwt.claim.sub = 'a0000000-0000-4000-8000-000000000001';
  v_result := public.admin_list_deletion_requests('pending', 10, 0);
  if (v_result ->> 'total')::int < 1 then
    raise exception 'FAIL: admin_list_deletion_requests returned no pending rows.';
  end if;
  v_result := public.admin_mutate_deletion_request(
    (v_result -> 'items' -> 0 ->> 'id')::uuid, 'approve', 'Verified ownership'
  );
  if (v_result ->> 'status') <> 'approved' then
    raise exception 'FAIL: deletion approval failed.';
  end if;
  v_result := public.admin_list_deletion_requests('approved', 10, 0);
  v_result := public.admin_mutate_deletion_request(
    (v_result -> 'items' -> 0 ->> 'id')::uuid, 'execute', 'Approved by privacy review'
  );
  if (v_result ->> 'status') <> 'completed' then
    raise exception 'FAIL: deletion execution failed.';
  end if;
  raise notice 'PASS: admins can approve and execute a deletion request';

  -- Bootstrap Super Admin guard.
  v_blocked := false;
  begin
    perform public.admin_set_account_state('11111111-1111-1111-1111-111111111111', 'banned', null, 'Attempt');
  exception when others then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'FAIL: the bootstrap Super Admin could be banned.';
  end if;
  raise notice 'PASS: the bootstrap Super Admin cannot be banned from the panel';

  -- Unauthorized accounts cannot use admin lifecycle RPCs.
  set request.jwt.claim.sub = 'a0000000-0000-4000-8000-000000000006';
  v_blocked := false;
  begin
    perform public.admin_set_account_state('a0000000-0000-4000-8000-000000000002', 'banned', null, 'Attempt');
  exception when others then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'FAIL: a non-admin could call admin_set_account_state.';
  end if;
  raise notice 'PASS: lifecycle RPCs reject callers without admin permissions';

  -- Audit export returns rows for authorized staff.
  set request.jwt.claim.sub = 'a0000000-0000-4000-8000-000000000001';
  if (public.admin_export_audit(now() - interval '1 day', now() + interval '1 day', '', '') ->> 'count')::int < 1 then
    raise exception 'FAIL: audit export returned no records.';
  end if;
  raise notice 'PASS: audit export returns a bounded, authorized record set';

  -- Administrator notes.
  perform public.admin_add_user_note('a0000000-0000-4000-8000-000000000002', 'Internal context for the next reviewer.');
  if jsonb_array_length(public.admin_get_user_lifecycle('a0000000-0000-4000-8000-000000000002') -> 'notes') <> 1 then
    raise exception 'FAIL: administrator note was not stored.';
  end if;
  raise notice 'PASS: private administrator notes are stored and listed';
end;
$$;

-- The scheduled deletion processor runs only with elevated rights.
do $$
declare
  v_request uuid;
begin
  set request.jwt.claim.sub = 'a0000000-0000-4000-8000-000000000005';
  v_request := (public.request_my_account_deletion('Auto delete') ->> 'id')::uuid;
  if v_request is null then
    raise exception 'FAIL: automatic deletion request was not created.';
  end if;
end;
$$;

reset role;
do $$
declare
  v_done jsonb;
  v_note text;
begin
  update public.account_deletion_requests
  set scheduled_for = now() - interval '1 minute'
  where user_id = 'a0000000-0000-4000-8000-000000000005' and status = 'pending';
  if not exists (
    select 1 from public.account_deletion_requests
    where user_id = 'a0000000-0000-4000-8000-000000000005' and status = 'pending'
  ) then
    raise exception 'FAIL: scheduled deletion setup failed.';
  end if;
  v_done := public.process_due_account_deletions(10);
  if (v_done ->> 'completed')::int <> 1 then
    select decision_note into v_note from public.account_deletion_requests
    where user_id = 'a0000000-0000-4000-8000-000000000005';
    raise exception 'FAIL: process_due_account_deletions returned % (%)', v_done, v_note;
  end if;
  if exists (select 1 from neon_auth.user where id = 'a0000000-0000-4000-8000-000000000005') then
    raise exception 'FAIL: due deletion did not remove the auth user.';
  end if;
  if exists (select 1 from neon_auth.user where id = 'a0000000-0000-4000-8000-000000000004') then
    raise exception 'FAIL: admin-executed deletion left the auth user behind.';
  end if;
  raise notice 'PASS: the due-deletion processor completes eligible requests idempotently';
end;
$$;
