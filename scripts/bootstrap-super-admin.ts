import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { hashPassword } from 'better-auth/crypto';
import { and, eq, ne, sql } from 'drizzle-orm';
import {
  accounts,
  admin_audit_logs,
  admin_permissions,
  admin_role_permissions,
  admin_roles,
  admin_user_roles,
  notification_preferences,
  profiles,
  user_settings,
  users,
} from '../server/db/schema';

const PERMISSIONS = [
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

const SUPER_ADMIN_DATE_OF_BIRTH = '1990-01-01';

function usernameFor(email: string): string {
  const base = email.split('@')[0]?.toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 20) || 'admin';
  return `${base}_${randomUUID().slice(0, 8)}`;
}

async function main(): Promise<void> {
  if (!process.env.DATABASE_URL?.trim()) {
    console.error('DATABASE_URL is not set. Configure the Neon connection string in .env, then rerun.');
    return;
  }

  const email = (process.env.SUPER_ADMIN_EMAIL?.trim() || 'admin@admin.com').toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    console.error('SUPER_ADMIN_EMAIL is not a valid email address. No account was created.');
    process.exitCode = 1;
    return;
  }

  const password = process.env.SUPER_ADMIN_PASSWORD ?? '';
  if (password.trim() === '') {
    console.error(
      'SUPER_ADMIN_PASSWORD is required for the first bootstrap. Set a strong server-only value, run: npx tsx scripts/bootstrap-super-admin.ts, then remove it from the environment. Nothing was created.',
    );
    process.exitCode = 1;
    return;
  }

  const { db, closeDb } = await import('../server/db/client');

  try {
    const result = await db.transaction(async (tx) => {
      const existing = await tx
        .select({ id: users.id })
        .from(users)
        .where(sql`lower(${users.email}) = ${email}`)
        .limit(1);

      let userId = existing[0]?.id;
      let userCreated = false;
      let credentialCreated = false;
      if (!userId) {
        const inserted = await tx
          .insert(users)
          .values({
            email,
            emailVerified: true,
            name: 'Super Admin',
            username: usernameFor(email),
            display_name: 'Super Admin',
            date_of_birth: SUPER_ADMIN_DATE_OF_BIRTH,
            is_minor: false,
            account_status: 'active',
            profile_visibility: 'public',
            guardian_consent_status: 'not_required',
            sensitive_content_opt_in: false,
          })
          .returning({ id: users.id });
        userId = inserted[0]?.id;
        if (!userId) throw new Error('USER_INSERT_FAILED');
        userCreated = true;
      }

      const credential = await tx
        .select({ id: accounts.id })
        .from(accounts)
        .where(and(eq(accounts.userId, userId), eq(accounts.providerId, 'credential')))
        .limit(1);
      if (!credential[0]) {
        await tx.insert(accounts).values({
          userId,
          providerId: 'credential',
          accountId: userId,
          password: await hashPassword(password),
        });
        credentialCreated = true;
      }

      const profileExists = await tx
        .select({ id: profiles.id })
        .from(profiles)
        .where(eq(profiles.id, userId))
        .limit(1);
      let profileCreated = false;
      if (!profileExists[0]) {
        await tx
          .insert(profiles)
          .values({
            id: userId,
            username: usernameFor(email),
            display_name: 'Super Admin',
            date_of_birth: SUPER_ADMIN_DATE_OF_BIRTH,
            is_minor: false,
            account_status: 'active',
            profile_visibility: 'public',
            guardian_consent_status: 'not_required',
            sensitive_content_opt_in: false,
          })
          .onConflictDoNothing();
        const verified = await tx
          .select({ id: profiles.id })
          .from(profiles)
          .where(eq(profiles.id, userId))
          .limit(1);
        if (!verified[0]) throw new Error('PROFILE_INSERT_FAILED');
        profileCreated = true;
      }

      await tx.insert(user_settings).values({ user_id: userId }).onConflictDoNothing();
      await tx.insert(notification_preferences).values({ user_id: userId }).onConflictDoNothing();

      await tx
        .insert(admin_permissions)
        .values(
          PERMISSIONS.map((key) => ({
            key,
            description: key.replaceAll('.', ' '),
            module: key.split('.')[0] ?? 'general',
          })),
        )
        .onConflictDoNothing();
      await tx
        .insert(admin_roles)
        .values({
          key: 'super_admin',
          label: 'Super Admin',
          description: 'Super Admin role',
          is_system: true,
          role: 'super_admin',
        })
        .onConflictDoNothing();
      await tx
        .insert(admin_role_permissions)
        .values(
          PERMISSIONS.map((permission_key) => ({ role_key: 'super_admin', permission_key })),
        )
        .onConflictDoNothing();

      const deactivated = await tx
        .update(admin_user_roles)
        .set({ is_active: false, updated_at: new Date() })
        .where(
          and(
            eq(admin_user_roles.user_id, userId),
            eq(admin_user_roles.is_active, true),
            ne(admin_user_roles.role_key, 'super_admin'),
          ),
        )
        .returning({ role_key: admin_user_roles.role_key });

      await tx
        .insert(admin_user_roles)
        .values({ user_id: userId, role_key: 'super_admin', is_active: true })
        .onConflictDoUpdate({
          target: [admin_user_roles.user_id, admin_user_roles.role_key],
          set: { is_active: true, updated_at: new Date() },
        });

      await tx.insert(admin_audit_logs).values({
        actor_id: userId,
        action: 'bootstrap.super_admin',
        action_kind: 'role_change',
        target_type: 'user',
        target_id: userId,
        changes: {
          user_created: userCreated,
          credential_created: credentialCreated,
          profile_created: profileCreated,
          deactivated_roles: deactivated.map((row) => row.role_key),
        },
        metadata: { source: 'scripts/bootstrap-super-admin.ts' },
      });

      return { userCreated, credentialCreated, profileCreated };
    });

    console.log(
      JSON.stringify({
        email,
        user: result.userCreated ? 'created' : 'unchanged',
        credential: result.credentialCreated ? 'created' : 'unchanged',
        profile: result.profileCreated ? 'created' : 'unchanged',
        role: 'super_admin (active)',
        audit: 'written',
      }),
    );
  } catch (error) {
    console.error(
      `Bootstrap failed (${error instanceof Error ? error.name : 'UnknownError'}). Check DATABASE_URL, applied migrations and server logs.`,
    );
    process.exitCode = 1;
  } finally {
    try {
      await closeDb();
    } catch {
      console.error('Could not close the database pool cleanly.');
    }
  }
}

void main();
