-- =============================================================================
-- TachiReel moderation oversight + media audit support v10
--
-- Additive and idempotent. Apply after neon/lifecycle_v9.sql.
--
-- Adds:
--   - A user-scoped admin permission check for server-side services (the R2
--     media Worker) that do not have a Neon Auth request context.
--   - Read-only follow-request oversight for administrators.
--
-- Privacy safeguards: follow-request oversight exposes only the public profile
-- summary (username, display name, avatar), the request status and timestamps.
-- It never exposes email, date of birth, bio, private posts, messages or the
-- guardian workflow, and administrators cannot approve or reject a request on
-- the account owner's behalf.
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 1. Permission check by explicit user id.
--    The media Worker verifies the caller's JWT against Neon Auth, then asks
--    Postgres whether that user currently has the required permission. This
--    mirrors private.has_admin_permission() without relying on auth.uid().
-- -----------------------------------------------------------------------------
create or replace function private.admin_has_permission_for(p_user_id uuid, p_permission text)
returns boolean
language sql
security definer
set search_path = ''
stable
as $$
  select exists (
    select 1
    from public.admin_roles r
    join public.profiles p on p.id = r.user_id and p.account_status = 'active'
    left join public.admin_custom_roles c on c.key = r.custom_role
    where r.user_id = p_user_id
      and r.is_active
      and (
        p_permission = any (private.admin_permissions_for_role(r.role))
        or (c.key is not null and p_permission = any (c.permissions))
        or p_permission = any (r.extra_permissions)
      )
  );
$$;

revoke all on function private.admin_has_permission_for(uuid, text) from public;
revoke all on function private.admin_has_permission_for(uuid, text) from anonymous;
revoke all on function private.admin_has_permission_for(uuid, text) from authenticated;

-- -----------------------------------------------------------------------------
-- 2. Follow-request oversight. Read-only by design: administrators can see the
--    request queue for abuse/support purposes, but decisions stay with the
--    account owner through respond_to_follow_request().
-- -----------------------------------------------------------------------------
create or replace function public.admin_list_follow_requests(
  p_status text default '',
  p_search text default '',
  p_limit integer default 25,
  p_offset integer default 0
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_items jsonb;
  v_total integer;
  v_summary jsonb;
  v_status text := coalesce(btrim(p_status), '');
  v_search text := coalesce(btrim(p_search), '');
begin
  perform private.require_admin_permission('users.view');

  -- Record access to the sensitive oversight view here, not only in the UI, so
  -- every API caller is covered. Throttled to one row per administrator per
  -- five minutes so pagination, search and refresh do not flood the log.
  insert into public.admin_audit_logs (actor_id, actor_role, action, resource, changes)
  select
    auth.uid(),
    private.current_admin_role(),
    'oversight.follow_requests_view',
    'user',
    jsonb_build_object('view', 'follow_requests')
  where not exists (
    select 1
    from public.admin_audit_logs a
    where a.actor_id = auth.uid()
      and a.action = 'oversight.follow_requests_view'
      and a.created_at > now() - interval '5 minutes'
  );

  if v_status not in ('', 'pending', 'accepted', 'rejected') then
    raise exception 'Unknown follow request status.';
  end if;

  select count(*)::int into v_total
  from public.follows f
  join public.profiles requester on requester.id = f.follower_id
  join public.profiles target on target.id = f.followed_id
  where (v_status = '' or f.status = v_status)
    and (
      v_search = ''
      or requester.username ilike '%' || v_search || '%'
      or requester.display_name ilike '%' || v_search || '%'
      or target.username ilike '%' || v_search || '%'
      or target.display_name ilike '%' || v_search || '%'
    );

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', f.follower_id::text || ':' || f.followed_id::text,
    'status', f.status,
    'created_at', f.created_at,
    'requester', jsonb_build_object(
      'id', requester.id,
      'username', requester.username,
      'display_name', requester.display_name,
      'avatar_url', requester.avatar_url
    ),
    'target', jsonb_build_object(
      'id', target.id,
      'username', target.username,
      'display_name', target.display_name,
      'avatar_url', target.avatar_url
    )
  ) order by f.created_at desc), '[]'::jsonb)
  into v_items
  from (
    select f.*
    from public.follows f
    join public.profiles requester on requester.id = f.follower_id
    join public.profiles target on target.id = f.followed_id
    where (v_status = '' or f.status = v_status)
      and (
        v_search = ''
        or requester.username ilike '%' || v_search || '%'
        or requester.display_name ilike '%' || v_search || '%'
        or target.username ilike '%' || v_search || '%'
        or target.display_name ilike '%' || v_search || '%'
      )
    order by f.created_at desc
    limit least(greatest(coalesce(p_limit, 25), 1), 100)
    offset greatest(coalesce(p_offset, 0), 0)
  ) f
  join public.profiles requester on requester.id = f.follower_id
  join public.profiles target on target.id = f.followed_id;

  select jsonb_build_object(
    'pending', count(*) filter (where status = 'pending'),
    'accepted', count(*) filter (where status = 'accepted'),
    'rejected', count(*) filter (where status = 'rejected')
  ) into v_summary
  from public.follows;

  return jsonb_build_object(
    'items', v_items,
    'total', v_total,
    'summary', coalesce(v_summary, '{}'::jsonb)
  );
end;
$$;

revoke all on function public.admin_list_follow_requests(text, text, integer, integer) from public;
revoke all on function public.admin_list_follow_requests(text, text, integer, integer) from anonymous;
grant execute on function public.admin_list_follow_requests(text, text, integer, integer) to authenticated;

comment on function public.admin_list_follow_requests(text, text, integer, integer) is
  'Read-only follow-request oversight for users.view administrators. Returns only public profile summaries and request metadata.';

-- Record that an administrator opened a sensitive oversight view. Throttled to
-- one entry per administrator per view every five minutes so refreshing the
-- screen does not flood the audit log.
create or replace function public.admin_log_oversight_view(p_view text default 'follow_requests')
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_admin_permission('users.view');
  if p_view <> 'follow_requests' then
    raise exception 'Unknown oversight view.';
  end if;

  insert into public.admin_audit_logs (actor_id, actor_role, action, resource, changes)
  select
    auth.uid(),
    private.current_admin_role(),
    'oversight.' || p_view || '_view',
    'user',
    jsonb_build_object('view', p_view)
  where not exists (
    select 1
    from public.admin_audit_logs a
    where a.actor_id = auth.uid()
      and a.action = 'oversight.' || p_view || '_view'
      and a.created_at > now() - interval '5 minutes'
  );

  return jsonb_build_object('success', true, 'view', p_view);
end;
$$;

revoke all on function public.admin_log_oversight_view(text) from public;
revoke all on function public.admin_log_oversight_view(text) from anonymous;
grant execute on function public.admin_log_oversight_view(text) to authenticated;

comment on function public.admin_log_oversight_view(text) is
  'Writes a throttled audit entry when staff open a sensitive oversight view.';

commit;
