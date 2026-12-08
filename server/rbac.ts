import type { Context, MiddlewareHandler } from 'hono';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { db } from './db/client';
import {
  admin_audit_logs,
  admin_permission_overrides,
  admin_permissions,
  admin_role_permissions,
  admin_roles,
  admin_user_roles,
  profiles,
  users,
} from './db/schema';
import { fail, type AdminAccess, type AppEnv } from './http';
import { requireAuth } from './auth';

export const PERMISSIONS = [
  'dashboard.view',
  'users.view',
  'users.edit',
  'users.suspend',
  'users.delete',
  'posts.view',
  'posts.moderate',
  'posts.delete',
  'posts.restore',
  'reelyx.view',
  'reelyx.moderate',
  'reelyx.feature',
  'comments.view',
  'comments.moderate',
  'reports.view',
  'reports.review',
  'reports.resolve',
  'reports.escalate',
  'support.view',
  'support.reply',
  'support.assign',
  'support.resolve',
  'notifications.view',
  'notifications.create',
  'notifications.send',
  'analytics.view',
  'analytics.export',
  'roles.view',
  'roles.create',
  'roles.edit',
  'roles.delete',
  'permissions.assign',
  'audit_logs.view',
  'settings.view',
  'settings.manage',
  'admins.view',
  'admins.create',
  'admins.edit',
  'admins.deactivate',
  'security.view',
  'security.manage',
  'posts.manage',
  'reelyx.manage',
  'comments.manage',
  'reports.manage',
  'tickets.view',
  'tickets.manage',
  'help.manage',
  'notifications.manage',
  'audit.view',
  'admin.manage',
  'users.verify_minor',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export const LEGACY_ALIASES: Record<string, readonly Permission[]> = {
  'posts.manage': ['posts.view', 'posts.moderate', 'posts.delete', 'posts.restore'],
  'reelyx.manage': ['reelyx.view', 'reelyx.moderate', 'reelyx.feature'],
  'comments.manage': ['comments.view', 'comments.moderate'],
  'reports.manage': ['reports.view', 'reports.review', 'reports.resolve', 'reports.escalate'],
  'tickets.view': ['support.view'],
  'tickets.manage': ['support.view', 'support.reply', 'support.assign', 'support.resolve'],
  'help.manage': ['support.view', 'support.reply', 'support.assign'],
  'notifications.manage': ['notifications.view', 'notifications.create', 'notifications.send'],
  'audit.view': ['audit_logs.view'],
  'admin.manage': ['admins.view', 'admins.create', 'admins.edit', 'admins.deactivate'],
  'users.verify_minor': ['users.edit', 'users.view'],
};

const ADMIN_PERMISSION: Permission[] = PERMISSIONS.filter(
  (permission) => permission !== 'security.manage' && permission !== 'settings.manage',
);

const ROLE_MATRIX: Record<string, readonly Permission[]> = {
  super_admin: PERMISSIONS,
  admin: ADMIN_PERMISSION,
  content_moderator: [
    'dashboard.view',
    'posts.view',
    'posts.moderate',
    'reelyx.view',
    'reelyx.moderate',
    'comments.view',
    'comments.moderate',
    'reports.view',
    'reports.review',
    'reports.resolve',
    'reports.escalate',
    'posts.manage',
    'reelyx.manage',
    'comments.manage',
    'reports.manage',
  ],
  moderator: [
    'dashboard.view',
    'users.view',
    'posts.view',
    'posts.moderate',
    'reelyx.view',
    'reelyx.moderate',
    'comments.view',
    'comments.moderate',
    'reports.view',
    'reports.review',
    'reports.resolve',
    'posts.manage',
    'reelyx.manage',
    'comments.manage',
    'reports.manage',
  ],
  content_manager: [
    'dashboard.view',
    'users.view',
    'posts.view',
    'posts.moderate',
    'posts.delete',
    'posts.restore',
    'reelyx.view',
    'reelyx.moderate',
    'reelyx.feature',
    'comments.view',
    'comments.moderate',
    'posts.manage',
    'reelyx.manage',
    'comments.manage',
  ],
  support_agent: [
    'dashboard.view',
    'users.view',
    'support.view',
    'support.reply',
    'support.resolve',
    'tickets.view',
    'help.manage',
  ],
  support_manager: [
    'dashboard.view',
    'users.view',
    'support.view',
    'support.reply',
    'support.assign',
    'support.resolve',
    'tickets.view',
    'tickets.manage',
    'help.manage',
  ],
  analyst: [
    'dashboard.view',
    'analytics.view',
    'analytics.export',
    'users.view',
    'posts.view',
    'reelyx.view',
    'audit.view',
  ],
  notification_manager: [
    'dashboard.view',
    'users.view',
    'notifications.view',
    'notifications.create',
    'notifications.send',
    'notifications.manage',
  ],
  community_manager: [
    'dashboard.view',
    'users.view',
    'users.edit',
    'posts.view',
    'posts.moderate',
    'reelyx.view',
    'comments.view',
    'comments.moderate',
    'reports.view',
    'reports.review',
    'help.manage',
  ],
};

const ROLE_PRIORITY = [
  'super_admin',
  'admin',
  'support_manager',
  'content_manager',
  'notification_manager',
  'moderator',
  'support_agent',
  'analyst',
  'community_manager',
  'content_moderator',
];

const ROLE_LABELS: Record<string, string> = {
  super_admin: 'Super Admin',
  admin: 'Admin',
  content_moderator: 'Content Moderator (legacy)',
  content_manager: 'Content Manager',
  moderator: 'Moderator',
  support_agent: 'Support Agent',
  support_manager: 'Support Manager',
  analyst: 'Analyst',
  notification_manager: 'Notification Manager',
  community_manager: 'Community Manager',
};

let seedPromise: Promise<void> | null = null;

export async function ensureRbacSeed(): Promise<void> {
  if (!seedPromise) {
    seedPromise = seedRbac().catch((error: unknown) => {
      seedPromise = null;
      throw error;
    });
  }
  return seedPromise;
}

async function seedRbac(): Promise<void> {
  const modules = (permission: string): string => permission.split('.')[0] ?? 'general';
  await db
    .insert(admin_permissions)
    .values(
      PERMISSIONS.map((key) => ({
        key,
        description: key.replaceAll('.', ' '),
        module: modules(key),
      })),
    )
    .onConflictDoNothing();

  await db
    .insert(admin_roles)
    .values(
      Object.keys(ROLE_MATRIX).map((key) => ({
        key,
        label: ROLE_LABELS[key] ?? key,
        description: `${ROLE_LABELS[key] ?? key} role`,
        is_system: true,
        role: key as (typeof import('./db/schema').adminRoleEnum.enumValues)[number],
      })),
    )
    .onConflictDoNothing();

  const pairs = Object.entries(ROLE_MATRIX).flatMap(([roleKey, permissions]) =>
    permissions.map((permissionKey) => ({ role_key: roleKey, permission_key: permissionKey })),
  );
  await db.insert(admin_role_permissions).values(pairs).onConflictDoNothing();
}

function expandPermissions(granted: Set<string>): string[] {
  const expanded = new Set(granted);
  for (const [alias, targets] of Object.entries(LEGACY_ALIASES)) {
    if (expanded.has(alias)) targets.forEach((target) => expanded.add(target));
    if (targets.every((target) => expanded.has(target))) expanded.add(alias);
  }
  return [...expanded].sort();
}

export function hasPermission(access: AdminAccess | null, permission: string): boolean {
  if (!access) return false;
  if (access.role === 'super_admin' || access.permissions.includes('all')) return true;
  if (access.permissions.includes(permission)) return true;
  const targets = LEGACY_ALIASES[permission];
  return targets ? targets.every((target) => access.permissions.includes(target)) : false;
}

export async function getAdminAccess(userId: string): Promise<AdminAccess | null> {
  await ensureRbacSeed();
  const roleRows = await db
    .select({
      role_key: admin_user_roles.role_key,
      role: admin_roles.role,
      label: admin_roles.label,
    })
    .from(admin_user_roles)
    .innerJoin(admin_roles, eq(admin_user_roles.role_key, admin_roles.key))
    .where(and(eq(admin_user_roles.user_id, userId), eq(admin_user_roles.is_active, true)));
  if (roleRows.length === 0) return null;

  const roleKeys = roleRows.map((row) => row.role_key);
  const rolePermissionRows = roleKeys.length
    ? await db
        .select({ permission_key: admin_role_permissions.permission_key })
        .from(admin_role_permissions)
        .where(inArray(admin_role_permissions.role_key, roleKeys))
    : [];
  const overrideRows = await db
    .select({ permission_key: admin_permission_overrides.permission_key, effect: admin_permission_overrides.effect })
    .from(admin_permission_overrides)
    .where(eq(admin_permission_overrides.user_id, userId));

  const granted = new Set<string>(rolePermissionRows.map((row) => row.permission_key));
  for (const override of overrideRows) {
    if (override.effect === 'grant') granted.add(override.permission_key);
    else granted.delete(override.permission_key);
  }
  if (roleRows.some((row) => row.role === 'super_admin' || row.role_key === 'super_admin')) {
    PERMISSIONS.forEach((permission) => granted.add(permission));
    granted.add('all');
  }

  const userRows = await db
    .select({
      id: users.id,
      email: users.email,
      display_name: users.display_name,
      username: users.username,
      avatar_url: profiles.avatar_url,
    })
    .from(users)
    .leftJoin(profiles, eq(profiles.id, users.id))
    .where(eq(users.id, userId))
    .limit(1);
  const user = userRows[0];
  if (!user) return null;

  const primary =
    [...roleRows].sort(
      (a, b) => ROLE_PRIORITY.indexOf(a.role_key) - ROLE_PRIORITY.indexOf(b.role_key),
    )[0] ?? roleRows[0]!;

  return {
    user_id: user.id,
    role: primary.role_key,
    permissions: expandPermissions(granted),
    display_name: user.display_name,
    username: user.username,
    avatar_url: user.avatar_url,
    email: user.email,
  };
}

export function requirePermission(permission: string): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const user = await requireAuth(c);
    const access = await getAdminAccess(user.id);
    if (!access || !hasPermission(access, permission)) {
      throw fail('FORBIDDEN', 'You do not have permission to perform this action.', 403);
    }
    c.set('adminAccess', access);
    await next();
  };
}

type AuditKind = 'create' | 'update' | 'delete' | 'role_change' | 'permission_grant' | 'permission_revoke' | 'login' | 'logout' | 'export' | 'import';

export async function audit(
  c: Context<AppEnv>,
  input: {
    action: string;
    action_kind?: AuditKind;
    target_type?: string;
    target_id?: string;
    changes?: Record<string, unknown>;
    metadata?: Record<string, unknown>;
  },
): Promise<void> {
  const actor = await requireAuth(c);
  const forwarded = c.req.raw.headers.get('x-forwarded-for');
  const ipAddress = forwarded?.split(',')[0]?.trim() ?? c.req.raw.headers.get('x-real-ip');
  const userAgent = c.req.raw.headers.get('user-agent');
  await db.insert(admin_audit_logs).values({
    actor_id: actor.id,
    action: input.action.slice(0, 100),
    action_kind: input.action_kind ?? 'update',
    target_type: input.target_type?.slice(0, 50),
    target_id: input.target_id?.slice(0, 100),
    changes: input.changes ?? {},
    metadata: input.metadata ?? {},
    ip_address: ipAddress?.slice(0, 64) ?? null,
    user_agent: userAgent?.slice(0, 2000) ?? null,
  });
}

export async function isProtectedSuperAdmin(userId: string): Promise<boolean> {
  const rows = await db
    .select({ email: users.email })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (rows[0]?.email.toLowerCase() === 'admin@admin.com') return true;
  const roles = await db
    .select({ role: admin_roles.role, key: admin_roles.key })
    .from(admin_user_roles)
    .innerJoin(admin_roles, eq(admin_user_roles.role_key, admin_roles.key))
    .where(and(eq(admin_user_roles.user_id, userId), eq(admin_user_roles.is_active, true)));
  return roles.some((role) => role.role === 'super_admin' || role.key === 'super_admin');
}

export async function assertAdminTargetModifiable(actorId: string, targetId: string): Promise<void> {
  if (actorId === targetId) {
    throw fail('SELF_MODIFICATION_BLOCKED', 'Administrators cannot modify their own admin access.', 403);
  }
  if (await isProtectedSuperAdmin(targetId)) {
    throw fail('PROTECTED_ADMIN', 'This protected Super Admin account cannot be modified.', 403);
  }
}

export async function assertNotLastSuperAdmin(targetId: string): Promise<void> {
  const rows = await db
    .select({ user_id: admin_user_roles.user_id })
    .from(admin_user_roles)
    .innerJoin(admin_roles, eq(admin_user_roles.role_key, admin_roles.key))
    .where(
      and(
        eq(admin_user_roles.is_active, true),
        sql`(${admin_roles.role} = 'super_admin' OR ${admin_roles.key} = 'super_admin')`,
      ),
    );
  if (rows.length <= 1 && rows.some((row) => row.user_id === targetId)) {
    throw fail('LAST_SUPER_ADMIN', 'The last active Super Admin cannot be removed or deactivated.', 403);
  }
}

export async function assertRoleMutable(roleKey: string): Promise<void> {
  const rows = await db
    .select({ is_system: admin_roles.is_system })
    .from(admin_roles)
    .where(eq(admin_roles.key, roleKey))
    .limit(1);
  if (rows[0]?.is_system) {
    throw fail('SYSTEM_ROLE', 'System roles cannot be modified or deleted.', 403);
  }
}
