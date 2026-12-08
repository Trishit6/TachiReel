import { and, eq, inArray } from 'drizzle-orm';
import { db } from '../db/client';
import {
  admin_permission_overrides,
  admin_role_permissions,
  admin_roles,
  admin_user_roles,
} from '../db/schema';

export type StreamEvent = {
  id: string;
  type: string;
  created_at: string;
  data: unknown;
};

type Listener = (event: StreamEvent) => void;

const listeners = new Map<string, Set<Listener>>();

export function publish(userId: string, type: string, data: unknown): void {
  const event: StreamEvent = {
    id: crypto.randomUUID(),
    type,
    created_at: new Date().toISOString(),
    data,
  };
  const targets = listeners.get(userId);
  if (!targets) return;
  for (const listener of [...targets]) listener(event);
}

export function subscribe(userId: string, listener: Listener): () => void {
  const existing = listeners.get(userId) ?? new Set<Listener>();
  existing.add(listener);
  listeners.set(userId, existing);
  return () => {
    existing.delete(listener);
    if (existing.size === 0) listeners.delete(userId);
  };
}

export async function publishToPermissionHolders(
  permission: string,
  type: string,
  data: unknown,
): Promise<void> {
  const granted = await db
    .select({ user_id: admin_permission_overrides.user_id })
    .from(admin_permission_overrides)
    .where(
      and(
        eq(admin_permission_overrides.permission_key, permission),
        eq(admin_permission_overrides.effect, 'grant'),
      ),
    );

  const revoked = await db
    .select({ user_id: admin_permission_overrides.user_id })
    .from(admin_permission_overrides)
    .where(
      and(
        eq(admin_permission_overrides.permission_key, permission),
        eq(admin_permission_overrides.effect, 'revoke'),
      ),
    );

  const roleGrant = await db
    .select({ role_key: admin_role_permissions.role_key })
    .from(admin_role_permissions)
    .where(eq(admin_role_permissions.permission_key, permission));

  const grantedRoleKeys = new Set(roleGrant.map((row) => row.role_key));
  const revokedIds = new Set(revoked.map((row) => row.user_id));
  const extraIds = new Set(granted.map((row) => row.user_id));

  const roleHolders = grantedRoleKeys.size
    ? await db
        .select({ user_id: admin_user_roles.user_id, role_key: admin_user_roles.role_key })
        .from(admin_user_roles)
        .where(
          and(eq(admin_user_roles.is_active, true), inArray(admin_user_roles.role_key, [...grantedRoleKeys])),
        )
    : [];

  const superAdmins = await db
    .select({ user_id: admin_user_roles.user_id })
    .from(admin_user_roles)
    .innerJoin(admin_roles, eq(admin_user_roles.role_key, admin_roles.key))
    .where(and(eq(admin_user_roles.is_active, true), eq(admin_roles.role, 'super_admin')));

  const targets = new Set<string>([
    ...extraIds,
    ...roleHolders.map((row) => row.user_id),
    ...superAdmins.map((row) => row.user_id),
  ]);
  for (const id of revokedIds) targets.delete(id);
  for (const userId of targets) publish(userId, type, data);
}
