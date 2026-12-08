-- =============================================================================
-- TachiReel account lifecycle and platform-control v9
--
-- Additive and idempotent. Apply after neon/follows_v8.sql.
--
-- Adds:
--   - Deactivated / banned account states (inside the existing enum).
--   - Self-service deactivation, reactivation, deletion requests with a grace
--     period, and cancellation.
--   - Admin account-state controls (temporary suspension, ban, restore).
--   - Posting / commenting / messaging restrictions enforced in RLS.
--   - Private administrator notes on accounts.
--   - Append-only user activity events for significant actions.
--   - Per-user notices so moderation actions are communicated.
--   - Audit-log export for authorized administrators.
--
-- Nothing here deletes or rewrites user data. Deletion only happens through
-- delete_my_account(), request_my_account_deletion() + the processor, or an
-- authorized admin execute action, all of which keep the safety guards.
-- =============================================================================

-- Enum values are added outside the transaction block so the values are
-- committed before any later statement in this file references them.
alter type public.account_status add value if not exists 'deactivated';
alter type public.account_status add value if not exists 'banned';

begin;

-- -----------------------------------------------------------------------------
-- 1. Lifecycle metadata (RPC-only; no RLS policies means clients cannot read
--    or write it directly).
-- -----------------------------------------------------------------------------
create table if not exists public.account_lifecycle (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  suspended_until timestamptz,
  suspended_reason text,
  deactivated_at timestamptz,
  banned_at timestamptz,
  ban_reason text,
  updated_at timestamptz not null default now()
);

alter table public.account_lifecycle enable row level security;

-- -----------------------------------------------------------------------------
-- 2. Restrictions. One active row per scope at a time; history is preserved.
-- -----------------------------------------------------------------------------
create table if not exists public.user_restrictions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  scope text not null check (scope in ('post', 'comment', 'message')),
  reason text not null check (char_length(btrim(reason)) between 3 and 500),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz,
  revoked_at timestamptz,
  revoked_by uuid references public.profiles(id) on delete set null
);

alter table public.user_restrictions enable row level security;
create index if not exists user_restrictions_active_idx
  on public.user_restrictions (user_id, scope, created_at desc);

create or replace function private.is_restricted(p_user_id uuid, p_scope text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.user_restrictions r
    where r.user_id = p_user_id
      and r.scope = p_scope
      and r.revoked_at is null
      and (r.expires_at is null or r.expires_at > now())
  );
$$;

revoke all on function private.is_restricted(uuid, text) from public;
revoke all on function private.is_restricted(uuid, text) from anonymous;
-- RLS policy expressions run with the caller's privileges, so authenticated
-- users must be able to evaluate this boolean helper.
grant execute on function private.is_restricted(uuid, text) to authenticated;

-- Re-create the three insert policies with the restriction check. Policy
-- expressions cannot be altered in place, so drop and recreate them.
drop policy if exists "active users can create own posts" on public.posts;
create policy "active users can create own posts" on public.posts for insert to authenticated with check (
  author_id = auth.uid()
  and sensitive_review_status = 'pending'
  and exists (select 1 from public.profiles p where p.id = auth.uid() and p.account_status = 'active' and (not p.is_minor or p.guardian_consent_status = 'verified'))
  and not private.is_restricted(auth.uid(), 'post')
);

drop policy if exists "active users can comment" on public.comments;
create policy "active users can comment" on public.comments for insert to authenticated with check (
  author_id = auth.uid()
  and exists (select 1 from public.profiles p where p.id = auth.uid() and p.account_status = 'active')
  and exists (select 1 from public.posts p where p.id = post_id)
  and not private.is_restricted(auth.uid(), 'comment')
);

drop policy if exists "active members can send messages" on public.messages;
create policy "active members can send messages" on public.messages for insert to authenticated with check (
  sender_id = auth.uid()
  and private.is_conversation_member(conversation_id)
  and not private.conversation_is_blocked(conversation_id)
  and exists (select 1 from public.profiles p where p.id = auth.uid() and p.account_status = 'active' and (not p.is_minor or p.guardian_consent_status = 'verified'))
  and not private.is_restricted(auth.uid(), 'message')
);

-- -----------------------------------------------------------------------------
-- 3. Self-service lifecycle RPCs.
-- -----------------------------------------------------------------------------

-- Allow the self-service RPCs below to change protected safety fields. Direct
-- client updates still hit this trigger with no flag set and are rejected.
create or replace function public.protect_profile_safety_fields()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_setting('app.safety_write', true) = 'on' then
    return new;
  end if;
  if auth.uid() is not null and auth.uid() = old.id then
    if new.date_of_birth is distinct from old.date_of_birth
      or new.is_minor is distinct from old.is_minor
      or new.guardian_consent_status is distinct from old.guardian_consent_status
      or new.account_status is distinct from old.account_status then
      raise exception 'Age, consent, and account status are managed by verified safety workflows';
    end if;
    if old.is_minor and (new.profile_visibility = 'public' or new.sensitive_content_opt_in) then
      raise exception 'Minor accounts must remain private and cannot view sensitive content';
    end if;
  end if;
  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- 3a. Make audit writes safe for service-role jobs with no live actor. Without
--     this, a scheduled deletion that still carries a stale JWT claim would
--     fail its actor foreign key.
-- -----------------------------------------------------------------------------
create or replace function private.write_admin_audit(
  p_action text,
  p_resource text,
  p_resource_id text,
  p_changes jsonb default '{}'::jsonb,
  p_metadata jsonb default '{}'::jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_headers jsonb := '{}'::jsonb;
  v_actor uuid := auth.uid();
begin
  begin
    v_headers := coalesce(nullif(current_setting('request.headers', true), ''), '{}'::jsonb);
  exception when others then
    v_headers := '{}'::jsonb;
  end;

  if v_actor is not null and not exists (select 1 from public.profiles where id = v_actor) then
    v_actor := null;
  end if;

  insert into public.admin_audit_logs (
    actor_id, actor_role, action, resource, resource_id, changes, metadata
  ) values (
    v_actor,
    private.current_admin_role(),
    p_action,
    p_resource,
    p_resource_id,
    coalesce(p_changes, '{}'::jsonb),
    coalesce(p_metadata, '{}'::jsonb) || jsonb_build_object(
      'user_agent', nullif(v_headers ->> 'user-agent', '')
    )
  );
end;
$$;

create or replace function private.deletion_grace_days()
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_days integer := 30;
begin
  begin
    select (value #>> '{}')::int into v_days
    from public.admin_platform_settings
    where key = 'account_deletion_grace_days';
  exception when others then
    v_days := 30;
  end;
  if v_days is null then v_days := 30; end if;
  return least(greatest(v_days, 0), 90);
end;
$$;

create or replace function private.assert_account_may_leave(p_user_id uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_is_super boolean;
  v_super_count integer;
begin
  if private.is_bootstrap_super_admin(p_user_id) then
    raise exception 'The initial Super Admin account is protected. Use the server-side seed process.';
  end if;

  select exists (
    select 1 from public.admin_roles r
    where r.user_id = p_user_id and r.role = 'super_admin' and r.is_active
  ) into v_is_super;

  if v_is_super then
    select count(*)::int into v_super_count
    from public.admin_roles r
    where r.role = 'super_admin' and r.is_active;
    if v_super_count <= 1 then
      raise exception 'At least one active Super Admin must remain. Promote another administrator first.';
    end if;
  end if;
end;
$$;

revoke all on function private.assert_account_may_leave(uuid) from public;
revoke all on function private.assert_account_may_leave(uuid) from anonymous;
revoke all on function private.assert_account_may_leave(uuid) from authenticated;

create or replace function public.deactivate_my_account()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
begin
  if v_me is null then
    raise exception using message = 'Log in to deactivate your account.', errcode = '42501';
  end if;
  perform private.assert_account_may_leave(v_me);

  perform set_config('app.safety_write', 'on', true);
  update public.profiles
  set account_status = 'deactivated', updated_at = now()
  where id = v_me;

  insert into public.account_lifecycle (user_id, deactivated_at, updated_at)
  values (v_me, now(), now())
  on conflict (user_id) do update
    set deactivated_at = now(), suspended_until = null, suspended_reason = null, updated_at = now();

  insert into public.user_activity_events (user_id, actor_id, event, metadata)
  values (v_me, v_me, 'account.deactivated', '{}'::jsonb);

  return jsonb_build_object('success', true, 'status', 'deactivated');
end;
$$;

create or replace function public.reactivate_my_account()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v_status public.account_status;
  v_is_minor boolean;
  v_consent text;
  v_banned timestamptz;
  v_pending_deletion boolean;
  v_suspended_until timestamptz;
begin
  if v_me is null then
    raise exception using message = 'Log in to reactivate your account.', errcode = '42501';
  end if;

  select account_status, is_minor, guardian_consent_status
  into v_status, v_is_minor, v_consent
  from public.profiles where id = v_me;

  select banned_at, suspended_until into v_banned, v_suspended_until
  from public.account_lifecycle where user_id = v_me;

  if v_banned is not null or v_status = 'banned' then
    raise exception 'This account is banned and cannot be reactivated here. Contact support.';
  end if;

  if v_suspended_until is not null and v_suspended_until > now() then
    raise exception 'This account is suspended until %. Contact support.', to_char(v_suspended_until, 'DD Mon YYYY HH24:MI');
  end if;

  select exists (
    select 1 from public.account_deletion_requests
    where user_id = v_me and status in ('pending', 'approved')
  ) into v_pending_deletion;

  if v_pending_deletion then
    raise exception 'A deletion request is active. Cancel it instead of reactivating.';
  end if;

  if v_is_minor and v_consent <> 'verified' then
    raise exception 'This minor account still requires verified guardian consent.';
  end if;

  perform set_config('app.safety_write', 'on', true);
  update public.profiles
  set account_status = 'active', updated_at = now()
  where id = v_me;

  update public.account_lifecycle
  set deactivated_at = null, suspended_until = null, suspended_reason = null, updated_at = now()
  where user_id = v_me;

  insert into public.user_activity_events (user_id, actor_id, event, metadata)
  values (v_me, v_me, 'account.reactivated', '{}'::jsonb);

  return jsonb_build_object('success', true, 'status', 'active');
end;
$$;

-- -----------------------------------------------------------------------------
-- 4. Deletion requests with a grace period.
-- -----------------------------------------------------------------------------
create table if not exists public.account_deletion_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles(id) on delete set null,
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'cancelled', 'rejected', 'completed')),
  reason text not null default '' check (char_length(reason) <= 1000),
  requested_at timestamptz not null default now(),
  scheduled_for timestamptz not null,
  processed_at timestamptz,
  processed_by uuid references public.profiles(id) on delete set null,
  decision_note text
);

alter table public.account_deletion_requests enable row level security;
create unique index if not exists account_deletion_one_pending_idx
  on public.account_deletion_requests (user_id)
  where status in ('pending', 'approved');
create index if not exists account_deletion_status_idx
  on public.account_deletion_requests (status, scheduled_for);

create or replace function public.request_my_account_deletion(p_reason text default '')
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v_id uuid;
  v_scheduled timestamptz;
  v_reason text := left(coalesce(btrim(p_reason), ''), 1000);
begin
  if v_me is null then
    raise exception using message = 'Log in to request account deletion.', errcode = '42501';
  end if;
  perform private.assert_account_may_leave(v_me);

  if exists (
    select 1 from public.account_deletion_requests
    where user_id = v_me and status in ('pending', 'approved')
  ) then
    raise exception 'A deletion request is already active. Cancel it before requesting again.';
  end if;

  v_scheduled := now() + make_interval(days => private.deletion_grace_days());

  insert into public.account_deletion_requests (user_id, status, reason, scheduled_for)
  values (v_me, 'pending', v_reason, v_scheduled)
  returning id into v_id;

  perform set_config('app.safety_write', 'on', true);
  update public.profiles
  set account_status = 'deactivated', updated_at = now()
  where id = v_me;

  insert into public.account_lifecycle (user_id, deactivated_at, updated_at)
  values (v_me, now(), now())
  on conflict (user_id) do update
    set deactivated_at = now(), updated_at = now();

  insert into public.user_notices (user_id, kind, title, body)
  values (
    v_me, 'account', 'Deletion scheduled',
    case when private.deletion_grace_days() = 0
      then 'Your account deletion request was recorded and is queued for processing.'
      else 'Your account is deactivated and will be deleted on ' || to_char(v_scheduled, 'DD Mon YYYY') || '. You can cancel before then in Settings.'
    end
  );

  insert into public.user_activity_events (user_id, actor_id, event, metadata)
  values (v_me, v_me, 'account.deletion_requested', jsonb_build_object('scheduled_for', v_scheduled));

  return jsonb_build_object(
    'success', true, 'id', v_id, 'status', 'pending',
    'scheduled_for', v_scheduled, 'grace_days', private.deletion_grace_days()
  );
end;
$$;

create or replace function public.cancel_my_account_deletion()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v_id uuid;
begin
  if v_me is null then
    raise exception using message = 'Log in to cancel account deletion.', errcode = '42501';
  end if;

  update public.account_deletion_requests
  set status = 'cancelled', processed_at = now()
  where user_id = v_me and status in ('pending', 'approved')
  returning id into v_id;

  if v_id is null then
    raise exception 'There is no active deletion request to cancel.';
  end if;

  if (select account_status from public.profiles where id = v_me) = 'deactivated' then
    perform set_config('app.safety_write', 'on', true);
    update public.profiles set account_status = 'active', updated_at = now() where id = v_me;
    update public.account_lifecycle set deactivated_at = null, updated_at = now() where user_id = v_me;
  end if;

  insert into public.user_notices (user_id, kind, title, body)
  values (v_me, 'account', 'Deletion cancelled', 'Your account deletion request was cancelled and the account is active again.');

  insert into public.user_activity_events (user_id, actor_id, event, metadata)
  values (v_me, v_me, 'account.deletion_cancelled', '{}'::jsonb);

  return jsonb_build_object('success', true, 'id', v_id, 'status', 'cancelled');
end;
$$;

create or replace function public.get_my_deletion_request()
returns table (
  id uuid,
  status text,
  reason text,
  requested_at timestamptz,
  scheduled_for timestamptz,
  decision_note text
)
language sql
security definer
set search_path = ''
stable
as $$
  select r.id, r.status, r.reason, r.requested_at, r.scheduled_for, r.decision_note
  from public.account_deletion_requests r
  where r.user_id = auth.uid()
  order by r.requested_at desc
  limit 1;
$$;

-- -----------------------------------------------------------------------------
-- 5. Notices (user-facing messages from account and moderation actions).
-- -----------------------------------------------------------------------------
create table if not exists public.user_notices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null default 'account' check (kind in ('account', 'moderation', 'content', 'security')),
  title text not null check (char_length(title) between 2 and 160),
  body text not null check (char_length(body) between 2 and 2000),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  read_at timestamptz
);

alter table public.user_notices enable row level security;
create index if not exists user_notices_user_idx
  on public.user_notices (user_id, created_at desc);

create or replace function public.get_my_notices(p_limit integer default 30, p_offset integer default 0)
returns table (
  id uuid,
  kind text,
  title text,
  body text,
  created_at timestamptz,
  read_at timestamptz
)
language sql
security definer
set search_path = ''
stable
as $$
  select n.id, n.kind, n.title, n.body, n.created_at, n.read_at
  from public.user_notices n
  where n.user_id = auth.uid()
  order by n.created_at desc
  limit least(greatest(coalesce(p_limit, 30), 1), 100)
  offset greatest(coalesce(p_offset, 0), 0);
$$;

create or replace function public.mark_my_notice_read(p_notice_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.user_notices
  set read_at = coalesce(read_at, now())
  where id = p_notice_id and user_id = auth.uid();
  if not found then
    raise exception 'Notice not found.';
  end if;
  return jsonb_build_object('success', true);
end;
$$;

-- -----------------------------------------------------------------------------
-- 6. Append-only user activity events. Trigger-written; never client-written.
-- -----------------------------------------------------------------------------
create table if not exists public.user_activity_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles(id) on delete cascade,
  actor_id uuid references public.profiles(id) on delete set null,
  event text not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

alter table public.user_activity_events enable row level security;
create index if not exists user_activity_user_idx
  on public.user_activity_events (user_id, created_at desc);
create index if not exists user_activity_event_idx
  on public.user_activity_events (event, created_at desc);

create or replace function private.record_user_activity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid;
  v_actor uuid := auth.uid();
  v_event text;
  v_meta jsonb := '{}'::jsonb;
  v_fields text[] := '{}';
begin
  -- Service jobs and cascaded deletes can carry a stale JWT claim. Never write
  -- an actor foreign key that no longer exists.
  if v_actor is not null and not exists (select 1 from public.profiles where id = v_actor) then
    v_actor := null;
  end if;

  if tg_table_name = 'profiles' then
    if tg_op = 'INSERT' then
      v_user := new.id;
      v_event := 'account.created';
      v_meta := jsonb_build_object('username', new.username);
    elsif tg_op = 'UPDATE' then
      v_user := new.id;
      if new.username is distinct from old.username then v_fields := array_append(v_fields, 'username'); end if;
      if new.display_name is distinct from old.display_name then v_fields := array_append(v_fields, 'display_name'); end if;
      if new.bio is distinct from old.bio then v_fields := array_append(v_fields, 'bio'); end if;
      if new.avatar_url is distinct from old.avatar_url then v_fields := array_append(v_fields, 'avatar_url'); end if;
      if new.profile_visibility is distinct from old.profile_visibility then v_fields := array_append(v_fields, 'profile_visibility'); end if;
      if new.account_status is distinct from old.account_status then
        v_fields := array_append(v_fields, 'account_status');
        v_meta := v_meta || jsonb_build_object('from', old.account_status, 'to', new.account_status);
      end if;
      if cardinality(v_fields) = 0 then
        return new;
      end if;
      v_event := 'profile.updated';
      v_meta := v_meta || jsonb_build_object('fields', to_jsonb(v_fields));
    else
      return coalesce(new, old);
    end if;

  elsif tg_table_name = 'posts' then
    v_user := case when tg_op = 'DELETE' then old.author_id else new.author_id end;
    v_event := case when tg_op = 'DELETE' then 'post.deleted' else 'post.created' end;
    v_meta := jsonb_build_object('post_id', case when tg_op = 'DELETE' then old.id else new.id end, 'media_type', case when tg_op = 'DELETE' then old.media_type else new.media_type end);

  elsif tg_table_name = 'comments' then
    v_user := case when tg_op = 'DELETE' then old.author_id else new.author_id end;
    v_event := case when tg_op = 'DELETE' then 'comment.deleted' else 'comment.created' end;
    v_meta := jsonb_build_object('comment_id', case when tg_op = 'DELETE' then old.id else new.id end, 'post_id', case when tg_op = 'DELETE' then old.post_id else new.post_id end);

  elsif tg_table_name = 'follows' then
    v_user := case when tg_op = 'DELETE' then old.follower_id else new.follower_id end;
    v_event := case when tg_op = 'DELETE' then 'follow.removed' else 'follow.created' end;
    v_meta := jsonb_build_object('followed_id', case when tg_op = 'DELETE' then old.followed_id else new.followed_id end);

  elsif tg_table_name = 'post_likes' then
    v_user := case when tg_op = 'DELETE' then old.user_id else new.user_id end;
    v_event := case when tg_op = 'DELETE' then 'like.removed' else 'like.created' end;
    v_meta := jsonb_build_object('post_id', case when tg_op = 'DELETE' then old.post_id else new.post_id end);

  elsif tg_table_name = 'reports' then
    v_user := case when tg_op = 'DELETE' then old.reporter_id else new.reporter_id end;
    v_event := 'report.submitted';
    v_meta := jsonb_build_object('category', case when tg_op = 'DELETE' then old.category else new.category end);

  elsif tg_table_name = 'blocks' then
    v_user := case when tg_op = 'DELETE' then old.blocker_id else new.blocker_id end;
    v_event := case when tg_op = 'DELETE' then 'block.removed' else 'block.created' end;
    v_meta := jsonb_build_object('blocked_id', case when tg_op = 'DELETE' then old.blocked_id else new.blocked_id end);
  else
    return coalesce(new, old);
  end if;

  -- Account deletion removes the profile first and cascades to posts/comments/
  -- follows/likes. Skip activity rows whose owner is already gone: the insert
  -- would otherwise violate user_activity_events.user_id -> profiles(id) and
  -- abort the deletion.
  if v_user is not null and not exists (select 1 from public.profiles where id = v_user) then
    return coalesce(new, old);
  end if;

  if v_user is not null then
    insert into public.user_activity_events (user_id, actor_id, event, metadata)
    values (v_user, v_actor, v_event, coalesce(v_meta, '{}'::jsonb));
  end if;
  return coalesce(new, old);
end;
$$;

revoke all on function private.record_user_activity() from public;
revoke all on function private.record_user_activity() from anonymous;
revoke all on function private.record_user_activity() from authenticated;

drop trigger if exists user_activity_profiles on public.profiles;
create trigger user_activity_profiles
  after insert or update on public.profiles
  for each row execute function private.record_user_activity();

drop trigger if exists user_activity_posts on public.posts;
create trigger user_activity_posts
  after insert or delete on public.posts
  for each row execute function private.record_user_activity();

drop trigger if exists user_activity_comments on public.comments;
create trigger user_activity_comments
  after insert or delete on public.comments
  for each row execute function private.record_user_activity();

drop trigger if exists user_activity_follows on public.follows;
create trigger user_activity_follows
  after insert or delete on public.follows
  for each row execute function private.record_user_activity();

drop trigger if exists user_activity_likes on public.post_likes;
create trigger user_activity_likes
  after insert or delete on public.post_likes
  for each row execute function private.record_user_activity();

drop trigger if exists user_activity_reports on public.reports;
create trigger user_activity_reports
  after insert on public.reports
  for each row execute function private.record_user_activity();

drop trigger if exists user_activity_blocks on public.blocks;
create trigger user_activity_blocks
  after insert or delete on public.blocks
  for each row execute function private.record_user_activity();

-- Notify authors when moderation removes or restores their content. The
-- admin RPC already required the permission and wrote the audit entry; this
-- trigger only adds the user-facing message, without exposing internal notes.
create or replace function private.notify_content_moderation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_table_name = 'posts' then
    if new.sensitive_review_status is not distinct from old.sensitive_review_status then
      return new;
    end if;
    if new.sensitive_review_status = 'removed' and old.sensitive_review_status <> 'removed' then
      insert into public.user_notices (user_id, kind, title, body, created_by)
      values (
        new.author_id, 'content', 'Post removed',
        'One of your posts or Reelyx videos was removed by moderation. If you believe this was a mistake, you can contact support.',
        auth.uid()
      );
    elsif old.sensitive_review_status = 'removed' and new.sensitive_review_status <> 'removed' then
      insert into public.user_notices (user_id, kind, title, body, created_by)
      values (new.author_id, 'content', 'Content restored', 'Your content was restored and can appear in feeds again.', auth.uid());
    end if;
  elsif tg_table_name = 'comments' then
    if new.moderation_status is not distinct from old.moderation_status then
      return new;
    end if;
    if new.moderation_status = 'removed' and old.moderation_status <> 'removed' then
      insert into public.user_notices (user_id, kind, title, body, created_by)
      values (
        new.author_id, 'content', 'Comment removed',
        'One of your comments was removed by moderation. If you believe this was a mistake, you can contact support.',
        auth.uid()
      );
    elsif old.moderation_status = 'removed' and new.moderation_status <> 'removed' then
      insert into public.user_notices (user_id, kind, title, body, created_by)
      values (new.author_id, 'content', 'Comment restored', 'Your comment was restored.', auth.uid());
    end if;
  end if;
  return new;
end;
$$;

revoke all on function private.notify_content_moderation() from public;
revoke all on function private.notify_content_moderation() from anonymous;
revoke all on function private.notify_content_moderation() from authenticated;

drop trigger if exists notify_content_moderation_posts on public.posts;
create trigger notify_content_moderation_posts
  after update of sensitive_review_status on public.posts
  for each row execute function private.notify_content_moderation();

drop trigger if exists notify_content_moderation_comments on public.comments;
create trigger notify_content_moderation_comments
  after update of moderation_status on public.comments
  for each row execute function private.notify_content_moderation();

-- -----------------------------------------------------------------------------
-- 7. Administrator notes on accounts.
-- -----------------------------------------------------------------------------
create table if not exists public.admin_user_notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  body text not null check (char_length(btrim(body)) between 2 and 2000),
  author_id uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

alter table public.admin_user_notes enable row level security;
create index if not exists admin_user_notes_user_idx
  on public.admin_user_notes (user_id, created_at desc);

-- -----------------------------------------------------------------------------
-- 8. Admin account-control RPCs.
-- -----------------------------------------------------------------------------
create or replace function public.admin_set_account_state(
  p_user_id uuid,
  p_state text,
  p_until timestamptz default null,
  p_reason text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reason text := btrim(coalesce(p_reason, ''));
  v_status public.account_status;
  v_is_minor boolean;
  v_consent text;
  v_until timestamptz;
  v_action text;
begin
  perform private.require_admin_permission('users.suspend');
  perform private.check_admin_rate_limit('admin_set_account_state', 20, 60);

  if p_state not in ('active', 'suspended', 'banned', 'deactivated') then
    raise exception 'Unknown account state.';
  end if;
  if p_user_id = auth.uid() then
    raise exception 'You cannot change your own account from the admin panel.';
  end if;
  if char_length(v_reason) < 3 then
    raise exception 'A reason of at least 3 characters is required.';
  end if;
  if private.is_bootstrap_super_admin(p_user_id) then
    raise exception 'The initial Super Admin cannot be changed from the admin panel.';
  end if;

  if p_state in ('suspended', 'banned', 'deactivated')
     and exists (select 1 from public.admin_roles r where r.user_id = p_user_id and r.role = 'super_admin' and r.is_active)
     and (select count(*) from public.admin_roles r where r.role = 'super_admin' and r.is_active) <= 1 then
    raise exception 'The last active Super Admin cannot be suspended, banned or deactivated.';
  end if;

  select account_status, is_minor, guardian_consent_status
  into v_status, v_is_minor, v_consent
  from public.profiles where id = p_user_id;
  if not found then
    raise exception 'User not found.';
  end if;

  if p_state = 'active' and v_is_minor and v_consent <> 'verified' then
    raise exception 'This minor account still requires verified guardian consent.';
  end if;

  v_until := case when p_state = 'suspended' then p_until else null end;
  if p_state = 'suspended' and v_until is not null and v_until <= now() then
    raise exception 'Suspension end time must be in the future.';
  end if;

  perform set_config('app.safety_write', 'on', true);
  update public.profiles
  set account_status = p_state::public.account_status, updated_at = now()
  where id = p_user_id;

  insert into public.account_lifecycle (
    user_id, suspended_until, suspended_reason, deactivated_at, banned_at, ban_reason, updated_at
  ) values (
    p_user_id,
    v_until,
    case when p_state = 'suspended' then v_reason end,
    case when p_state = 'deactivated' then now() end,
    case when p_state = 'banned' then now() end,
    case when p_state = 'banned' then v_reason end,
    now()
  )
  on conflict (user_id) do update set
    suspended_until = excluded.suspended_until,
    suspended_reason = excluded.suspended_reason,
    deactivated_at = excluded.deactivated_at,
    banned_at = excluded.banned_at,
    ban_reason = excluded.ban_reason,
    updated_at = now();

  v_action := case p_state
    when 'banned' then 'user.ban'
    when 'suspended' then 'user.suspend'
    when 'deactivated' then 'user.deactivate'
    else 'user.restore'
  end;

  perform private.write_admin_audit(
    v_action, 'user', p_user_id::text,
    jsonb_build_object(
      'reason', v_reason, 'previous_status', v_status, 'new_status', p_state,
      'until', v_until
    )
  );

  insert into public.user_notices (user_id, kind, title, body, created_by)
  values (
    p_user_id, 'account',
    case p_state
      when 'suspended' then 'Account suspended'
      when 'banned' then 'Account banned'
      when 'deactivated' then 'Account deactivated'
      else 'Account restored'
    end,
    case p_state
      when 'suspended' then 'Your account was suspended by moderation. Reason: ' || v_reason
      when 'banned' then 'Your account was banned by moderation. Reason: ' || v_reason
      when 'deactivated' then 'Your account was deactivated by moderation. Reason: ' || v_reason
      else 'Your account was restored. You can use TachiReel again.'
    end,
    auth.uid()
  );

  insert into public.user_activity_events (user_id, actor_id, event, metadata)
  values (p_user_id, auth.uid(), v_action, jsonb_build_object('reason', v_reason, 'until', v_until));

  return jsonb_build_object('success', true, 'user_id', p_user_id, 'state', p_state, 'until', v_until);
end;
$$;

create or replace function public.admin_set_restriction(
  p_user_id uuid,
  p_scope text,
  p_action text,
  p_reason text default '',
  p_until timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reason text := btrim(coalesce(p_reason, ''));
  v_id uuid;
begin
  perform private.require_admin_permission('users.suspend');
  perform private.check_admin_rate_limit('admin_set_restriction', 30, 60);

  if p_scope not in ('post', 'comment', 'message') then
    raise exception 'Unknown restriction scope.';
  end if;
  if p_user_id = auth.uid() then
    raise exception 'You cannot restrict your own account.';
  end if;
  if private.is_bootstrap_super_admin(p_user_id) then
    raise exception 'The initial Super Admin cannot be restricted.';
  end if;

  if p_action = 'apply' then
    if char_length(v_reason) < 3 then
      raise exception 'A reason of at least 3 characters is required.';
    end if;
    if p_until is not null and p_until <= now() then
      raise exception 'Restriction end time must be in the future.';
    end if;
    update public.user_restrictions
    set revoked_at = now(), revoked_by = auth.uid()
    where user_id = p_user_id and scope = p_scope and revoked_at is null;

    insert into public.user_restrictions (user_id, scope, reason, created_by, expires_at)
    values (p_user_id, p_scope, v_reason, auth.uid(), p_until)
    returning id into v_id;

    perform private.write_admin_audit(
      'user.restrict', 'user', p_user_id::text,
      jsonb_build_object('scope', p_scope, 'reason', v_reason, 'until', p_until)
    );

    insert into public.user_notices (user_id, kind, title, body, created_by)
    values (
      p_user_id, 'moderation', 'Posting restriction',
      'Your ability to ' || case p_scope
        when 'post' then 'create posts and Reelyx videos'
        when 'comment' then 'comment'
        else 'send messages'
      end || ' was restricted. Reason: ' || v_reason,
      auth.uid()
    );

    insert into public.user_activity_events (user_id, actor_id, event, metadata)
    values (p_user_id, auth.uid(), 'restriction.applied', jsonb_build_object('scope', p_scope, 'until', p_until));

    return jsonb_build_object('success', true, 'id', v_id, 'scope', p_scope, 'action', 'apply');
  elsif p_action = 'revoke' then
    update public.user_restrictions
    set revoked_at = now(), revoked_by = auth.uid()
    where user_id = p_user_id and scope = p_scope and revoked_at is null
    returning id into v_id;

    perform private.write_admin_audit(
      'user.restriction_revoked', 'user', p_user_id::text,
      jsonb_build_object('scope', p_scope, 'reason', v_reason)
    );

    insert into public.user_activity_events (user_id, actor_id, event, metadata)
    values (p_user_id, auth.uid(), 'restriction.revoked', jsonb_build_object('scope', p_scope));

    return jsonb_build_object('success', true, 'id', v_id, 'scope', p_scope, 'action', 'revoke');
  end if;

  raise exception 'Unknown restriction action.';
end;
$$;

create or replace function public.admin_add_user_note(p_user_id uuid, p_body text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_body text := btrim(coalesce(p_body, ''));
  v_id uuid;
begin
  perform private.require_admin_permission('users.view');
  if char_length(v_body) < 2 then
    raise exception 'Enter a note before saving.';
  end if;
  insert into public.admin_user_notes (user_id, body, author_id)
  values (p_user_id, left(v_body, 2000), auth.uid())
  returning id into v_id;
  perform private.write_admin_audit('user.note', 'user', p_user_id::text, jsonb_build_object('note_id', v_id));
  return jsonb_build_object('success', true, 'id', v_id);
end;
$$;

create or replace function public.admin_get_user_lifecycle(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
stable
as $$
declare
  v_result jsonb;
begin
  perform private.require_admin_permission('users.view');
  select jsonb_build_object(
    'profile', jsonb_build_object(
      'id', p.id, 'username', p.username, 'display_name', p.display_name,
      'account_status', p.account_status, 'profile_visibility', p.profile_visibility,
      'is_minor', p.is_minor, 'guardian_consent_status', p.guardian_consent_status,
      'created_at', p.created_at
    ),
    'lifecycle', coalesce((
      select to_jsonb(l) - 'user_id' from public.account_lifecycle l where l.user_id = p.id
    ), '{}'::jsonb),
    'restrictions', coalesce((
      select jsonb_agg(to_jsonb(r) order by r.created_at desc)
      from public.user_restrictions r
      where r.user_id = p.id and r.revoked_at is null
    ), '[]'::jsonb),
    'restriction_history', coalesce((
      select jsonb_agg(to_jsonb(r) order by r.created_at desc)
      from (
        select * from public.user_restrictions
        where user_id = p.id order by created_at desc limit 20
      ) r
    ), '[]'::jsonb),
    'notes', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', n.id, 'body', n.body, 'created_at', n.created_at,
        'author_username', a.username
      ) order by n.created_at desc)
      from public.admin_user_notes n
      left join public.profiles a on a.id = n.author_id
      where n.user_id = p.id
    ), '[]'::jsonb),
    'deletion_request', coalesce((
      select to_jsonb(d) - 'user_id'
      from public.account_deletion_requests d
      where d.user_id = p.id
      order by d.requested_at desc limit 1
    ), '{}'::jsonb)
  ) into v_result
  from public.profiles p
  where p.id = p_user_id;

  if v_result is null then
    raise exception 'User not found.';
  end if;
  return v_result;
end;
$$;

create or replace function public.admin_list_user_activity(
  p_user_id uuid,
  p_limit integer default 40,
  p_offset integer default 0
)
returns jsonb
language plpgsql
security definer
set search_path = ''
stable
as $$
declare
  v_items jsonb;
  v_total integer;
begin
  perform private.require_admin_permission('audit.view');
  select count(*)::int into v_total
  from public.user_activity_events e
  where e.user_id = p_user_id;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', e.id, 'event', e.event, 'metadata', e.metadata,
    'created_at', e.created_at, 'actor_username', a.username
  ) order by e.created_at desc), '[]'::jsonb)
  into v_items
  from (
    select * from public.user_activity_events
    where user_id = p_user_id
    order by created_at desc
    limit least(greatest(coalesce(p_limit, 40), 1), 200)
    offset greatest(coalesce(p_offset, 0), 0)
  ) e
  left join public.profiles a on a.id = e.actor_id;

  return jsonb_build_object('items', v_items, 'total', v_total);
end;
$$;

-- -----------------------------------------------------------------------------
-- 9. Deletion-request administration and the due-request processor.
-- -----------------------------------------------------------------------------
create or replace function public.admin_list_deletion_requests(
  p_status text default '',
  p_limit integer default 25,
  p_offset integer default 0
)
returns jsonb
language plpgsql
security definer
set search_path = ''
stable
as $$
declare
  v_items jsonb;
  v_total integer;
begin
  perform private.require_admin_permission('users.delete');

  select count(*)::int into v_total
  from public.account_deletion_requests d
  where (coalesce(p_status, '') = '' or d.status = p_status);

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', d.id, 'user_id', d.user_id, 'status', d.status, 'reason', d.reason,
    'requested_at', d.requested_at, 'scheduled_for', d.scheduled_for,
    'processed_at', d.processed_at, 'decision_note', d.decision_note,
    'username', p.username, 'display_name', p.display_name,
    'avatar_url', p.avatar_url, 'account_status', p.account_status
  ) order by d.requested_at desc), '[]'::jsonb)
  into v_items
  from (
    select * from public.account_deletion_requests
    where (coalesce(p_status, '') = '' or status = p_status)
    order by requested_at desc
    limit least(greatest(coalesce(p_limit, 25), 1), 100)
    offset greatest(coalesce(p_offset, 0), 0)
  ) d
  left join public.profiles p on p.id = d.user_id;

  return jsonb_build_object('items', v_items, 'total', v_total);
end;
$$;

create or replace function private.execute_account_deletion(p_user_id uuid, p_actor uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.assert_account_may_leave(p_user_id);
  delete from neon_auth.user where id = p_user_id;
end;
$$;

revoke all on function private.execute_account_deletion(uuid, uuid) from public;
revoke all on function private.execute_account_deletion(uuid, uuid) from anonymous;
revoke all on function private.execute_account_deletion(uuid, uuid) from authenticated;

create or replace function public.admin_mutate_deletion_request(
  p_request_id uuid,
  p_action text,
  p_note text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_request public.account_deletion_requests%rowtype;
  v_note text := btrim(coalesce(p_note, ''));
begin
  perform private.require_admin_permission('users.delete');
  perform private.check_admin_rate_limit('admin_deletion_request', 10, 60);

  select * into v_request from public.account_deletion_requests where id = p_request_id;
  if not found then
    raise exception 'Deletion request not found.';
  end if;
  if v_request.status not in ('pending', 'approved') then
    raise exception 'This deletion request is already %.', v_request.status;
  end if;

  if p_action = 'approve' then
    update public.account_deletion_requests
    set status = 'approved', processed_by = auth.uid(), decision_note = v_note
    where id = p_request_id;
    perform private.write_admin_audit('user.deletion_approved', 'user', coalesce(v_request.user_id::text, ''), jsonb_build_object('request_id', p_request_id, 'note', v_note));
    return jsonb_build_object('success', true, 'status', 'approved');

  elsif p_action = 'reject' or p_action = 'cancel' then
    update public.account_deletion_requests
    set status = case when p_action = 'reject' then 'rejected' else 'cancelled' end,
        processed_at = now(), processed_by = auth.uid(), decision_note = v_note
    where id = p_request_id;

    if v_request.user_id is not null
       and (select account_status from public.profiles where id = v_request.user_id) = 'deactivated' then
      perform set_config('app.safety_write', 'on', true);
      update public.profiles set account_status = 'active', updated_at = now() where id = v_request.user_id;
      update public.account_lifecycle set deactivated_at = null, updated_at = now() where user_id = v_request.user_id;
    end if;

    if v_request.user_id is not null then
      insert into public.user_notices (user_id, kind, title, body, created_by)
      values (v_request.user_id, 'account', 'Deletion request reviewed',
        case when p_action = 'reject' then 'Your account deletion request was declined and the account is active again.'
        else 'Your account deletion request was cancelled by support.' end, auth.uid());
    end if;

    perform private.write_admin_audit('user.deletion_rejected', 'user', coalesce(v_request.user_id::text, ''), jsonb_build_object('request_id', p_request_id, 'note', v_note));
    return jsonb_build_object('success', true, 'status', case when p_action = 'reject' then 'rejected' else 'cancelled' end);

  elsif p_action = 'execute' then
    if v_request.user_id is null then
      raise exception 'The account for this request no longer exists.';
    end if;
    perform private.execute_account_deletion(v_request.user_id, auth.uid());
    update public.account_deletion_requests
    set status = 'completed', processed_at = now(), processed_by = auth.uid(), decision_note = v_note
    where id = p_request_id;
    perform private.write_admin_audit('user.deletion_executed', 'user', v_request.user_id::text, jsonb_build_object('request_id', p_request_id, 'note', v_note));
    return jsonb_build_object('success', true, 'status', 'completed');
  end if;

  raise exception 'Unknown deletion action.';
end;
$$;

-- Run by a scheduled server-side job with the service role (never the app).
create or replace function public.process_due_account_deletions(p_limit integer default 25)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row record;
  v_done integer := 0;
  v_skipped integer := 0;
begin
  for v_row in
    select * from public.account_deletion_requests
    where status in ('pending', 'approved') and scheduled_for <= now()
    order by scheduled_for
    limit least(greatest(coalesce(p_limit, 25), 1), 200)
    for update skip locked
  loop
    begin
      if v_row.user_id is null then
        update public.account_deletion_requests
        set status = 'completed', processed_at = now(), decision_note = coalesce(decision_note, 'Account already removed')
        where id = v_row.id;
      else
        perform private.execute_account_deletion(v_row.user_id, null);
        update public.account_deletion_requests
        set status = 'completed', processed_at = now()
        where id = v_row.id;
        perform private.write_admin_audit('user.deletion_executed', 'user', v_row.user_id::text, jsonb_build_object('request_id', v_row.id, 'automatic', true));
      end if;
      v_done := v_done + 1;
    exception when others then
      v_skipped := v_skipped + 1;
      update public.account_deletion_requests
      set decision_note = left(coalesce(decision_note, '') || ' [auto: ' || sqlerrm || ']', 1000)
      where id = v_row.id;
    end;
  end loop;

  return jsonb_build_object('completed', v_done, 'skipped', v_skipped);
end;
$$;

revoke all on function public.process_due_account_deletions(integer) from public;
revoke all on function public.process_due_account_deletions(integer) from anonymous;
revoke all on function public.process_due_account_deletions(integer) from authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function public.process_due_account_deletions(integer) to service_role';
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- 10. Audit export.
-- -----------------------------------------------------------------------------
create or replace function public.admin_export_audit(
  p_from timestamptz default null,
  p_to timestamptz default null,
  p_action text default '',
  p_resource text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = ''
stable
as $$
declare
  v_items jsonb;
begin
  perform private.require_admin_permission('audit_logs.view');
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', a.id, 'actor_id', a.actor_id, 'actor_role', a.actor_role,
    'actor_username', p.username, 'action', a.action, 'resource', a.resource,
    'resource_id', a.resource_id, 'changes', a.changes, 'metadata', a.metadata,
    'created_at', a.created_at
  ) order by a.created_at desc), '[]'::jsonb)
  into v_items
  from (
    select * from public.admin_audit_logs
    where (p_from is null or created_at >= p_from)
      and (p_to is null or created_at <= p_to)
      and (coalesce(p_action, '') = '' or action = p_action)
      and (coalesce(p_resource, '') = '' or resource = p_resource)
    order by created_at desc
    limit 5000
  ) a
  left join public.profiles p on p.id = a.actor_id;

  return jsonb_build_object('exported_at', now(), 'count', jsonb_array_length(v_items), 'items', v_items);
end;
$$;

-- -----------------------------------------------------------------------------
-- 11. Grants. Only the intended roles may call the user-facing RPCs.
-- -----------------------------------------------------------------------------
revoke all on function public.deactivate_my_account() from public;
revoke all on function public.deactivate_my_account() from anonymous;
grant execute on function public.deactivate_my_account() to authenticated;

revoke all on function public.reactivate_my_account() from public;
revoke all on function public.reactivate_my_account() from anonymous;
grant execute on function public.reactivate_my_account() to authenticated;

revoke all on function public.request_my_account_deletion(text) from public;
revoke all on function public.request_my_account_deletion(text) from anonymous;
grant execute on function public.request_my_account_deletion(text) to authenticated;

revoke all on function public.cancel_my_account_deletion() from public;
revoke all on function public.cancel_my_account_deletion() from anonymous;
grant execute on function public.cancel_my_account_deletion() to authenticated;

revoke all on function public.get_my_deletion_request() from public;
revoke all on function public.get_my_deletion_request() from anonymous;
grant execute on function public.get_my_deletion_request() to authenticated;

revoke all on function public.get_my_notices(integer, integer) from public;
revoke all on function public.get_my_notices(integer, integer) from anonymous;
grant execute on function public.get_my_notices(integer, integer) to authenticated;

revoke all on function public.mark_my_notice_read(uuid) from public;
revoke all on function public.mark_my_notice_read(uuid) from anonymous;
grant execute on function public.mark_my_notice_read(uuid) to authenticated;

revoke all on function public.admin_set_account_state(uuid, text, timestamptz, text) from public;
revoke all on function public.admin_set_account_state(uuid, text, timestamptz, text) from anonymous;
grant execute on function public.admin_set_account_state(uuid, text, timestamptz, text) to authenticated;

revoke all on function public.admin_set_restriction(uuid, text, text, text, timestamptz) from public;
revoke all on function public.admin_set_restriction(uuid, text, text, text, timestamptz) from anonymous;
grant execute on function public.admin_set_restriction(uuid, text, text, text, timestamptz) to authenticated;

revoke all on function public.admin_add_user_note(uuid, text) from public;
revoke all on function public.admin_add_user_note(uuid, text) from anonymous;
grant execute on function public.admin_add_user_note(uuid, text) to authenticated;

revoke all on function public.admin_get_user_lifecycle(uuid) from public;
revoke all on function public.admin_get_user_lifecycle(uuid) from anonymous;
grant execute on function public.admin_get_user_lifecycle(uuid) to authenticated;

revoke all on function public.admin_list_user_activity(uuid, integer, integer) from public;
revoke all on function public.admin_list_user_activity(uuid, integer, integer) from anonymous;
grant execute on function public.admin_list_user_activity(uuid, integer, integer) to authenticated;

revoke all on function public.admin_list_deletion_requests(text, integer, integer) from public;
revoke all on function public.admin_list_deletion_requests(text, integer, integer) from anonymous;
grant execute on function public.admin_list_deletion_requests(text, integer, integer) to authenticated;

revoke all on function public.admin_mutate_deletion_request(uuid, text, text) from public;
revoke all on function public.admin_mutate_deletion_request(uuid, text, text) from anonymous;
grant execute on function public.admin_mutate_deletion_request(uuid, text, text) to authenticated;

revoke all on function public.admin_export_audit(timestamptz, timestamptz, text, text) from public;
revoke all on function public.admin_export_audit(timestamptz, timestamptz, text, text) from anonymous;
grant execute on function public.admin_export_audit(timestamptz, timestamptz, text, text) to authenticated;

-- Keep the grace-period setting present and valid.
insert into public.admin_platform_settings (key, value)
values ('account_deletion_grace_days', '30'::jsonb)
on conflict (key) do nothing;

commit;
