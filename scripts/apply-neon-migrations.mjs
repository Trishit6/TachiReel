#!/usr/bin/env node
/**
 * Applies the neon/ migrations to a Neon branch in order, exactly once.
 *
 *   npm run db:migrate                  # apply every pending migration
 *   npm run db:migrate -- --status      # show what is applied / pending
 *   npm run db:migrate -- --dry-run     # list pending migrations, change nothing
 *   npm run db:migrate -- --force       # continue when a recorded file changed
 *
 * Connection string: DIRECT_URL from the shell, else DIRECT_URL from .env. It
 * must be the unpooled (direct) endpoint: pooled connections cannot hold a
 * transaction across DDL. The value is never printed.
 *
 * Bookkeeping lives in private.neon_migrations, so re-running is a no-op.
 * Migrations are additive except neon/schema.sql, which is the fresh-setup
 * script: it is only allowed to run when public.profiles does not exist yet.
 */

import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import pg from 'pg';

const root = resolve(import.meta.dirname, '..');
const migrationsDir = join(root, 'neon');

// Apply order is part of the contract; see docs/NEON.md.
const MIGRATIONS = [
  'schema.sql',
  'admin_schema.sql',
  'admin_rbac_v2.sql',
  'features_v3.sql',
  'privacy_v4.sql',
  'privacy_v5.sql',
  'perf_v6.sql',
  'creator_v7.sql',
  'follows_v8.sql',
  'lifecycle_v9.sql',
  'oversight_v10.sql',
  'demo_v11.sql',
];

function log(message = '') {
  process.stdout.write(`${message}\n`);
}

function fail(message) {
  process.stderr.write(`\nError: ${message}\n`);
  process.exit(1);
}

function loadEnvFile() {
  const path = join(root, '.env');
  if (!existsSync(path)) return {};
  const values = {};
  for (const rawLine of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match = /^([A-Z0-9_]+)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;
    values[match[1]] = match[2].replace(/^(['"])(.*)\1$/, '$2').trim();
  }
  return values;
}

function sha256(text) {
  return createHash('sha256').update(text).digest('hex');
}

// Split SQL on top-level semicolons, respecting dollar-quoted function bodies,
// quoted strings, and comments. Same algorithm as scripts/verify-rbac-local.mjs.
// Each statement must go out as its own simple query: a single multi-statement
// query runs in one implicit transaction, and admin_rbac_v2.sql adds a value to
// public.admin_role and then uses it ("unsafe use of new value" otherwise).
function splitStatements(sql) {
  const statements = [];
  let start = 0;
  let index = 0;
  while (index < sql.length) {
    const char = sql[index];
    const next = sql[index + 1];

    if (char === '-' && next === '-') {
      const end = sql.indexOf('\n', index);
      index = end < 0 ? sql.length : end + 1;
      continue;
    }
    if (char === '/' && next === '*') {
      const end = sql.indexOf('*/', index + 2);
      index = end < 0 ? sql.length : end + 2;
      continue;
    }
    if (char === "'" || char === '"') {
      const quote = char;
      index += 1;
      while (index < sql.length) {
        if (sql[index] === quote) {
          if (sql[index + 1] === quote) index += 2;
          else {
            index += 1;
            break;
          }
        } else index += 1;
      }
      continue;
    }
    if (char === '$') {
      const match = /^(\$[A-Za-z_][A-Za-z0-9_]*\$|\$\$)/.exec(sql.slice(index));
      if (match) {
        const tag = match[0];
        const end = sql.indexOf(tag, index + tag.length);
        index = end < 0 ? sql.length : end + tag.length;
        continue;
      }
    }
    if (char === ';') {
      const statement = sql.slice(start, index).trim();
      if (statement) statements.push(statement);
      index += 1;
      start = index;
      continue;
    }
    index += 1;
  }
  const tail = sql.slice(start).trim();
  if (tail) statements.push(tail);
  return statements.filter((statement) =>
    statement.split('\n').some((line) => line.trim() && !line.trim().startsWith('--')),
  );
}

function hostOf(connectionString) {
  try {
    return new URL(connectionString).hostname;
  } catch {
    return '(unparseable host)';
  }
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const statusOnly = args.has('--status');
  const dryRun = args.has('--dry-run');
  const force = args.has('--force');

  const fromFile = loadEnvFile();
  const connectionString = (process.env.DIRECT_URL ?? fromFile.DIRECT_URL ?? '').trim();
  if (!connectionString) {
    fail(
      'Missing DIRECT_URL. Run `neon env pull` or set the unpooled connection string\n' +
        'in the shell or .env. Never use the pooled DATABASE_URL for migrations.',
    );
  }
  if (/-pooler\./.test(connectionString)) {
    fail('DIRECT_URL points at a -pooler host. Migrations need the unpooled endpoint.');
  }

  const client = new pg.Client({
    connectionString,
    ssl: /localhost|127\.0\.0\.1/.test(connectionString) ? undefined : { rejectUnauthorized: false },
    connectionTimeoutMillis: 20_000,
    statement_timeout: 120_000,
  });
  await client.connect();
  log(`Target database: ${hostOf(connectionString)}`);

  await client.query('create schema if not exists private');
  await client.query(`
    create table if not exists private.neon_migrations (
      filename text primary key,
      checksum text not null,
      applied_at timestamptz not null default now()
    )
  `);
  await client.query('revoke all on private.neon_migrations from public');
  await client.query('revoke all on schema private from public');

  const { rows: appliedRows } = await client.query(
    'select filename, checksum, applied_at from private.neon_migrations order by applied_at',
  );
  const applied = new Map(appliedRows.map((row) => [row.filename, row]));

  const plan = [];
  for (const filename of MIGRATIONS) {
    const path = join(migrationsDir, filename);
    if (!existsSync(path)) fail(`Migration file is missing: neon/${filename}`);
    const sql = readFileSync(path, 'utf8');
    const checksum = sha256(sql);
    const record = applied.get(filename);
    if (record && record.checksum !== checksum) {
      if (!force) {
        fail(
          `neon/${filename} changed after it was applied (${record.applied_at.toISOString()}).\n` +
            'Restore the original file, or rerun with --force if you know the change is safe.',
        );
      }
      plan.push({ filename, sql, checksum, state: 'changed' });
      continue;
    }
    plan.push({ filename, sql, checksum, state: record ? 'applied' : 'pending' });
  }

  const unknown = appliedRows.filter((row) => !MIGRATIONS.includes(row.filename));
  if (unknown.length > 0) {
    log(`\nWarning: recorded migrations not in the apply order: ${unknown.map((row) => row.filename).join(', ')}`);
  }

  log('\nMigration status');
  for (const item of plan) {
    const when = applied.get(item.filename)?.applied_at;
    const state = item.state === 'applied' ? `applied ${when.toISOString().slice(0, 10)}` : item.state;
    log(`  ${item.filename.padEnd(20)} ${state}`);
  }

  const work = plan.filter((item) => item.state !== 'applied');
  if (work.length === 0) {
    log('\nNothing to apply. Database schema is up to date.');
    await client.end();
    return;
  }
  if (statusOnly || dryRun) {
    log(`\n${work.length} migration(s) pending. Nothing changed (${statusOnly ? '--status' : '--dry-run'}).`);
    await client.end();
    return;
  }

  // Fresh-setup guard: schema.sql is not idempotent and must only ever run once,
  // against a database that has no application tables yet.
  if (work.some((item) => item.filename === 'schema.sql')) {
    const exists = await client.query(
      "select to_regclass('public.profiles') as profiles, to_regclass('public.posts') as posts",
    );
    const { profiles, posts } = exists.rows[0];
    if (profiles || posts) {
      fail(
        'public.profiles/public.posts already exist, so neon/schema.sql was applied outside this\n' +
          'bookkeeping table. Refusing to run the fresh-setup schema over live data.\n' +
          'If the schema is already in place, record it manually:\n' +
          "  insert into private.neon_migrations (filename, checksum) values ('schema.sql', '<sha256>')",
      );
    }
  }

  for (const item of work) {
    log(`\nApplying neon/${item.filename} ...`);
    const statements = splitStatements(item.sql);
    const startedAt = Date.now();
    for (const [index, statement] of statements.entries()) {
      try {
        await client.query(statement);
      } catch (error) {
        await client.query('rollback').catch(() => {});
        fail(
          `neon/${item.filename} statement ${index + 1}/${statements.length} failed: ${error.message}\n  ${statement
            .replace(/\s+/g, ' ')
            .slice(0, 220)}`,
        );
      }
    }
    log(`  ${statements.length} statements ok in ${Date.now() - startedAt} ms`);
    await client.query(
      'insert into private.neon_migrations (filename, checksum) values ($1, $2) on conflict (filename) do update set checksum = excluded.checksum, applied_at = now()',
      [item.filename, item.checksum],
    );
    log(`  ok in ${Date.now() - startedAt} ms`);
  }

  const tables = await client.query(
    "select count(*)::int as n from information_schema.tables where table_schema = 'public'",
  );
  log(`\nDone. ${work.length} migration(s) applied; public tables now: ${tables.rows[0].n}.`);
  await client.end();
}

main().catch((error) => {
  process.stderr.write(`\nMigration run failed: ${error.stack ?? error.message}\n`);
  process.exitCode = 1;
});
