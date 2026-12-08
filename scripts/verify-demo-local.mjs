#!/usr/bin/env node
/**
 * Local integration check for the demo dataset pipeline.
 *
 * Starts a throwaway PostgreSQL cluster, applies every neon/ migration including
 * neon/demo_v11.sql, then drives scripts/seed-demo.mjs end to end:
 *
 *   seed -> verify -> seed again (idempotency) -> RLS visibility as a real user
 *   -> cleanup --dry-run -> cleanup -> re-seed
 *
 * It never touches a configured Neon project. Provide PostgreSQL binaries with
 * PG_BIN (for example C:\Android\pg\pgsql\bin) or via PATH.
 */

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import pg from 'pg';

const root = resolve(import.meta.dirname, '..');
const seedScript = join(root, 'scripts/seed-demo.mjs');

function findPgBin() {
  if (process.env.PG_BIN) return resolve(process.env.PG_BIN);
  const system = spawnSync('initdb', ['--version'], { encoding: 'utf8' });
  if (system.status === 0) return null;
  const embedded = join(root, 'node_modules/@embedded-postgres/linux-x64/native/bin');
  if (existsSync(join(embedded, 'initdb'))) return embedded;
  return null;
}

const pgBin = findPgBin();
const env = { ...process.env };
if (pgBin?.includes('@embedded-postgres')) {
  const packageDir = join(root, 'node_modules/@embedded-postgres/linux-x64');
  env.LD_LIBRARY_PATH = [join(packageDir, 'native/lib'), env.LD_LIBRARY_PATH].filter(Boolean).join(':');
}
const binary = (name) => (pgBin ? join(pgBin, name) : name);

function runBinary(args, label, stdio = 'pipe') {
  const [command, ...rest] = args;
  const result = spawnSync(binary(command), rest, { env, encoding: 'utf8', stdio });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${label} failed (${result.status}):\n${result.stderr || result.stdout || 'no output'}`);
  }
  return result.stdout;
}

function freePort() {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close((error) => (error ? reject(error) : resolvePort(port)));
    });
  });
}

const stubs = `
create role authenticated nologin noinherit;
create role anonymous nologin noinherit;
create schema auth;
create or replace function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
grant usage on schema auth to authenticated, anonymous;
create schema neon_auth;
create table neon_auth.user (
  id uuid primary key default gen_random_uuid(),
  email text unique,
  name text,
  "createdAt" timestamptz not null default now()
);
create table neon_auth.session (
  id text primary key,
  "userId" uuid not null references neon_auth.user(id) on delete cascade,
  "createdAt" timestamptz not null default now()
);
create table neon_auth.account (
  id text primary key,
  "userId" uuid not null references neon_auth.user(id) on delete cascade,
  password text
);
grant usage on schema neon_auth to authenticated, anonymous;
`;

function prepare(sql) {
  return sql.replace(/create extension if not exists pgcrypto;\n?/gi, '');
}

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
  return statements.filter((statement) => statement.split('\n').some((line) => line.trim() && !line.trim().startsWith('--')));
}

const checks = [];
function check(name, ok, detail = '') {
  checks.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

function seedCli(args, databaseUrl, extraEnv = {}) {
  const result = spawnSync(process.execPath, [seedScript, ...args], {
    cwd: root,
    env: { ...env, DATABASE_URL: databaseUrl, ...extraEnv },
    encoding: 'utf8',
  });
  if (result.status !== 0) {
    throw new Error(`seed-demo.mjs ${args.join(' ')} failed:\n${result.stdout}\n${result.stderr}`);
  }
  return `${result.stdout}\n${result.stderr}`;
}

const MIGRATIONS = [
  'neon/schema.sql',
  'neon/admin_schema.sql',
  'neon/admin_rbac_v2.sql',
  'neon/features_v3.sql',
  'neon/privacy_v4.sql',
  'neon/privacy_v5.sql',
  'neon/perf_v6.sql',
  'neon/creator_v7.sql',
  'neon/follows_v8.sql',
  'neon/lifecycle_v9.sql',
  'neon/oversight_v10.sql',
];

// Neon applies this when "Data API -> Configuration -> Grant public schema
// access" is enabled (docs/NEON.md). It is deliberately run before demo_v11.sql,
// which revokes the client roles from the demo registry, matching the real
// setup order: enable the Data API once, then apply migrations top to bottom.
const DATA_API_GRANTS = `
grant usage on schema public to authenticated, anonymous;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant select on all tables in schema public to anonymous;
grant usage, select on all sequences in schema public to authenticated, anonymous;
`;

const TABLES = {
  profiles: `select count(*)::int as n from public.profiles`,
  posts: `select count(*)::int as n from public.posts`,
  likes: `select count(*)::int as n from public.post_likes`,
  comments: `select count(*)::int as n from public.comments`,
  follows: `select count(*)::int as n from public.follows`,
  saves: `select count(*)::int as n from public.saved_posts`,
  collections: `select count(*)::int as n from public.collections`,
  playlists: `select count(*)::int as n from public.playlists`,
  reports: `select count(*)::int as n from public.reports`,
  tickets: `select count(*)::int as n from public.support_tickets`,
  audits: `select count(*)::int as n from public.admin_audit_logs`,
  notices: `select count(*)::int as n from public.user_notices`,
  views: `select count(*)::int as n from public.post_views`,
  shares: `select count(*)::int as n from public.post_shares`,
  registry: `select count(*)::int as n from public.demo_seed_records`,
};

async function snapshot(client) {
  const out = {};
  for (const [name, sql] of Object.entries(TABLES)) {
    out[name] = (await client.query(sql)).rows[0].n;
  }
  return out;
}

function manifestFor(opsId) {
  const posts = [];
  for (let index = 0; index < 100; index += 1) {
    const video = index % 9 === 0;
    posts.push({
      media_type: video ? 'video' : 'photo',
      media_key: `${opsId}/demo/posts/${String(index + 1).padStart(3, '0')}.${video ? 'mp4' : 'jpg'}`,
      thumbnail_key: video ? `${opsId}/demo/posters/${String(index + 1).padStart(3, '0')}.jpg` : null,
    });
  }
  const reelyx = [];
  for (let index = 0; index < 30; index += 1) {
    reelyx.push({
      media_key: `${opsId}/demo/reelyx/${String(index + 1).padStart(3, '0')}.mp4`,
      thumbnail_key: `${opsId}/demo/posters/r${String(index + 1).padStart(3, '0')}.jpg`,
      duration_seconds: 8 + (index % 12),
    });
  }
  return { version: 1, dataset: 'friends_v1', posts, reelyx, avatars: {} };
}

let client;
let dataDir;
let logFile;

try {
  const workDir = mkdtempSync(join(tmpdir(), 'tachireel-demo-'));
  dataDir = join(workDir, 'data');
  logFile = join(workDir, 'postgres.log');
  const manifestPath = join(workDir, 'manifest.json');
  const socketDir = join(workDir, 'socket');
  mkdirSync(socketDir);

  runBinary(['initdb', '-D', dataDir, '-U', 'postgres', '--auth=trust', '--no-sync', '--no-locale', '--encoding=UTF8'], 'initdb');

  const port = await freePort();
  const socketOption = process.platform === 'win32' ? '' : ` -k ${socketDir}`;
  runBinary(
    [
      'pg_ctl',
      '-D',
      dataDir,
      '-l',
      logFile,
      '-o',
      `-p ${port}${socketOption} -c listen_addresses=127.0.0.1 -c fsync=off -c synchronous_commit=off -c full_page_writes=off`,
      '-w',
      'start',
    ],
    'pg_ctl start',
    'ignore',
  );

  const databaseUrl = `postgresql://postgres@127.0.0.1:${port}/postgres`;
  client = new pg.Client({ host: '127.0.0.1', port, user: 'postgres', database: 'postgres' });
  await client.connect();

  async function runSql(label, sql) {
    const statements = splitStatements(prepare(sql));
    for (const [index, statement] of statements.entries()) {
      try {
        await client.query(statement);
      } catch (error) {
        throw new Error(`${label} statement ${index + 1} failed: ${error.message}\n  ${statement.replace(/\s+/g, ' ').slice(0, 220)}`);
      }
    }
    console.log(`[verify] ${label}: ${statements.length} statements`);
  }

  await runSql('stubs', stubs);
  for (const migration of MIGRATIONS) {
    await runSql(migration, readFileSync(join(root, migration), 'utf8'));
  }
  await runSql('Neon Data API grants', DATA_API_GRANTS);
  await runSql('neon/demo_v11.sql', readFileSync(join(root, 'neon/demo_v11.sql'), 'utf8'));
  await runSql('neon/demo_v11.sql (re-apply)', readFileSync(join(root, 'neon/demo_v11.sql'), 'utf8'));

  // A real (non-demo) account used to prove seeded content is visible through RLS.
  const viewer = '11111111-2222-4333-8444-555555555555';
  await client.query(`insert into neon_auth.user (id, email, name) values ($1, 'viewer@example.test', 'Real Viewer')`, [viewer]);
  await client.query(
    `insert into public.profiles (id, username, display_name, date_of_birth, is_minor, profile_visibility)
     values ($1, 'real_viewer', 'Real Viewer', '1992-02-02', false, 'public')`,
    [viewer],
  );

  writeFileSync(manifestPath, JSON.stringify(manifestFor(viewer), null, 2));
  const baseline = await snapshot(client);
  check('baseline has exactly one real profile', baseline.profiles === 1, `${baseline.profiles} profiles`);

  // 1. Seed
  seedCli(['seed', '--manifest', manifestPath], databaseUrl);
  const afterSeed = await snapshot(client);
  check('demo profiles created', afterSeed.profiles === 1 + 58, `${afterSeed.profiles} profiles`);
  check('demo posts and Reelyx created', afterSeed.posts === 130, `${afterSeed.posts} posts`);
  check('engagement created', afterSeed.likes > 1000 && afterSeed.comments > 100 && afterSeed.saves > 50, `${afterSeed.likes} likes / ${afterSeed.comments} comments / ${afterSeed.saves} saves`);
  check('follow graph created', afterSeed.follows > 300, `${afterSeed.follows} follows`);
  check('admin demo data created', afterSeed.reports >= 12 && afterSeed.tickets >= 6 && afterSeed.audits >= 20, `${afterSeed.reports} reports / ${afterSeed.tickets} tickets / ${afterSeed.audits} audit events`);
  check('registry recorded every row', afterSeed.registry > 2000, `${afterSeed.registry} registry rows`);

  // 2. Built-in verify command
  const verifyOutput = seedCli(['verify'], databaseUrl);
  check('seed-demo.mjs verify passes', verifyOutput.includes('All demo dataset checks passed'), '');

  // 3. Idempotency: seeding again must not add rows
  seedCli(['seed', '--manifest', manifestPath], databaseUrl);
  const afterReseed = await snapshot(client);
  const drift = Object.keys(TABLES).filter((table) => afterReseed[table] !== afterSeed[table]);
  check('re-seeding is idempotent', drift.length === 0, drift.length ? `changed: ${drift.join(', ')}` : 'no row-count drift');

  // 4. RLS: a real signed-in user must see seeded public content.
  await client.query('begin');
  await client.query(`set local role authenticated`);
  await client.query(`select set_config('request.jwt.claim.sub', $1, true)`, [viewer]);
  const visible = await client.query(`select count(*)::int as n from public.posts`);
  const visibleFeed = await client.query(
    `select p.id, p.caption, a.username
       from public.posts p join public.profiles a on a.id = p.author_id
      where p.visibility = 'public'
      order by p.created_at desc limit 20`,
  );
  const pendingVisible = await client.query(`select count(*)::int as n from public.posts where sensitive_review_status = 'pending'`);
  const privateAuthorVisible = await client.query(
    `select count(*)::int as n from public.posts p join public.profiles a on a.id = p.author_id
      where a.username = 'demo_creator_wander'`,
  );
  await client.query('commit');

  check('RLS exposes seeded posts to a real user', visible.rows[0].n > 50, `${visible.rows[0].n} readable posts`);
  check('RLS feed join returns demo authors', visibleFeed.rows.some((row) => row.username.startsWith('demo_')), `${visibleFeed.rows.length} feed rows`);
  check('RLS hides pending-review content', pendingVisible.rows[0].n === 0, `${pendingVisible.rows[0].n} pending posts visible`);
  check('RLS hides private-account posts from non-followers', privateAuthorVisible.rows[0].n === 0, `${privateAuthorVisible.rows[0].n} private posts visible`);

  // 5. Following the private account should reveal its followers-only posts.
  const privateCreator = await client.query(`select id from public.profiles where username = 'demo_creator_wander'`);
  await client.query(`insert into public.follows (follower_id, followed_id, status) values ($1, $2, 'accepted') on conflict do nothing`, [viewer, privateCreator.rows[0].id]);
  await client.query('begin');
  await client.query(`set local role authenticated`);
  await client.query(`select set_config('request.jwt.claim.sub', $1, true)`, [viewer]);
  const afterFollow = await client.query(
    `select count(*)::int as n from public.posts p join public.profiles a on a.id = p.author_id
      where a.username = 'demo_creator_wander'`,
  );
  await client.query('commit');
  check('accepted follow reveals followers-only posts', afterFollow.rows[0].n > 0, `${afterFollow.rows[0].n} posts after follow`);

  // 6. Cleanup must remove demo rows and keep real data.
  const dryRunOutput = seedCli(['cleanup', '--dry-run'], databaseUrl);
  check('cleanup dry-run reports rows without deleting', dryRunOutput.includes('would delete') && (await snapshot(client)).profiles === afterSeed.profiles, '');
  seedCli(['cleanup', '--yes'], databaseUrl);
  const afterCleanup = await snapshot(client);
  check('cleanup removes every demo profile', afterCleanup.profiles === 1, `${afterCleanup.profiles} profile remains`);
  check('cleanup removes demo posts', afterCleanup.posts === 0, `${afterCleanup.posts} posts remain`);
  check('cleanup leaves no demo registry rows', afterCleanup.registry === 0, `${afterCleanup.registry} registry rows`);
  check('cleanup removes seeded audit events', afterCleanup.audits === 0, `${afterCleanup.audits} audit rows`);
  const viewerStillThere = await client.query(`select username from public.profiles where id = $1`, [viewer]);
  check('cleanup never touches real users', viewerStillThere.rowCount === 1, viewerStillThere.rows[0]?.username ?? 'missing');

  // 7. Re-seed after cleanup restores the dataset.
  seedCli(['seed', '--manifest', manifestPath], databaseUrl);
  const afterSecondSeed = await snapshot(client);
  check('re-seeding after cleanup restores content', afterSecondSeed.posts === 130 && afterSecondSeed.profiles === 59, `${afterSecondSeed.posts} posts / ${afterSecondSeed.profiles} profiles`);

  const failed = checks.filter((entry) => !entry.ok);
  console.log(`\n${checks.length - failed.length}/${checks.length} demo pipeline checks passed.`);
  if (failed.length > 0) process.exitCode = 1;
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  if (logFile && existsSync(logFile)) console.error(`\nPostgreSQL log:\n${readFileSync(logFile, 'utf8')}`);
  process.exitCode = 1;
} finally {
  if (client) await client.end().catch(() => undefined);
  if (dataDir) {
    spawnSync(binary('pg_ctl'), ['-D', dataDir, '-m', 'fast', '-w', 'stop'], { env });
    rmSync(resolve(dataDir, '..'), { recursive: true, force: true });
  }
}
