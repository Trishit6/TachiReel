#!/usr/bin/env node
/**
 * Secure, idempotent bootstrap for the initial TachiReel Super Admin.
 *
 * Neon Auth has no service-role user-creation API, so the account must sign up
 * first from /admin/login (or /auth) using the fixed address admin@admin.com.
 * Then run this server-only script with a Neon connection string:
 *
 *   DATABASE_URL=postgresql://... \
 *   npm run seed:super-admin
 *
 * The script only grants the existing account its admin role. It never creates
 * users, sets passwords, or prints credentials. DATABASE_URL must stay
 * server-side; never prefix it with EXPO_PUBLIC_.
 */

import { neon } from '@neondatabase/serverless';

const databaseUrl = process.env.DATABASE_URL;
const email = 'admin@admin.com';

if (!databaseUrl) {
  console.error('Missing DATABASE_URL. Use the server-only Neon Postgres connection string; never an EXPO_PUBLIC_* value.');
  process.exit(1);
}

const sql = neon(databaseUrl);

function fail(message) {
  console.error(message);
  process.exit(1);
}

async function main() {
  console.log(`Super Admin bootstrap for ${email}`);

  const users = await sql`
    select u.id, u.email, p.account_status
    from neon_auth.user u
    left join public.profiles p on p.id = u.id
    where lower(coalesce(u.email, '')) = ${email}
    limit 1
  `;
  const user = users[0];
  if (!user) {
    fail(`No Neon Auth account exists for ${email}. Sign up at /admin/login first, then re-run this script.`);
  }
  if (!user.account_status) {
    fail('The account has no profile yet. Open the app once so the profile RPC runs, then re-run this script.');
  }
  if (user.account_status !== 'active') {
    fail('The account is not active. Resolve its guardian/account status before granting admin access.');
  }

  await sql`
    insert into public.admin_roles (user_id, role, is_active, created_by)
    values (${user.id}, 'super_admin', true, ${user.id})
    on conflict (user_id) do update set role = 'super_admin', is_active = true
  `;

  const roles = await sql`
    select user_id, role, is_active, created_at
    from public.admin_roles
    where user_id = ${user.id}
    limit 1
  `;
  const assigned = roles[0];
  if (assigned?.role !== 'super_admin' || assigned.is_active !== true) {
    fail('Role verification failed: the account is not an active Super Admin.');
  }

  console.log('Verified role:', assigned);
  console.log('\nDone. No password was stored in the repository or set by this script.');
}

main().catch((error) => fail(error instanceof Error ? error.message : String(error)));
