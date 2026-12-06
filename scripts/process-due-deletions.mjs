#!/usr/bin/env node
/**
 * Completes account deletion requests whose grace period has elapsed.
 *
 * This is a server-only job: it connects with DATABASE_URL (never an
 * EXPO_PUBLIC_* value) and calls public.process_due_account_deletions(), which
 * is revoked from anonymous/authenticated and only granted to the database
 * owner and Cloudflare/Neon service roles.
 *
 *   DATABASE_URL=postgresql://... npm run deletions:run
 *   DATABASE_URL=postgresql://... npm run deletions:run -- --limit 50
 *   DATABASE_URL=postgresql://... npm run deletions:run -- --dry-run
 *
 * Run it on a schedule (see .github/workflows/process-account-deletions.yml) or
 * from any cron runner that has the server-only connection string.
 */

import { neon } from '@neondatabase/serverless';

function parseArgs(argv) {
  const options = { limit: 25, dryRun: false, help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--help' || arg === '-h') options.help = true;
    else if (arg === '--limit') {
      const value = Number(argv[index + 1]);
      if (!Number.isInteger(value) || value < 1 || value > 200) {
        throw new Error('--limit must be an integer between 1 and 200.');
      }
      options.limit = value;
      index += 1;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return options;
}

function usage() {
  console.log('Usage: node scripts/process-due-deletions.mjs [--limit 1..200] [--dry-run]');
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    usage();
    return;
  }

  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error('Missing DATABASE_URL. Use the server-only Neon Postgres connection string; never an EXPO_PUBLIC_* value.');
  }

  const sql = neon(databaseUrl);
  const startedAt = new Date().toISOString();

  if (options.dryRun) {
    const rows = await sql`
      select count(*)::int as due, min(scheduled_for) as oldest
      from public.account_deletion_requests
      where status in ('pending', 'approved') and scheduled_for <= now()
    `;
    const due = rows[0]?.due ?? 0;
    console.log(`[${startedAt}] dry run: ${due} deletion request(s) are due${rows[0]?.oldest ? ` (oldest ${rows[0].oldest})` : ''}.`);
    return;
  }

  const rows = await sql`
    select public.process_due_account_deletions(${options.limit}) as result
  `;
  const result = rows[0]?.result ?? { completed: 0, skipped: 0 };
  console.log(`[${startedAt}] due-deletion processor finished: ${result.completed} completed, ${result.skipped} skipped.`);

  if (Number(result.skipped) > 0) {
    // Skipped requests keep their audit note in account_deletion_requests so an
    // administrator can review them in /admin/deletion-requests.
    console.warn('Some requests were skipped. Review decision_note in account_deletion_requests.');
    process.exitCode = 2;
  }
}

main().catch((error) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(message);
  if (message.includes('process_due_account_deletions') || message.includes('does not exist')) {
    console.error('Apply neon/lifecycle_v9.sql before running this job.');
  }
  process.exit(1);
});
