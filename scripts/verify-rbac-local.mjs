#!/usr/bin/env node
/**
 * Local RBAC/authz integration check for TachiReel admin RPCs.
 *
 * Starts a throwaway PostgreSQL cluster (system binaries from PG_BIN, or the
 * project-local embedded binaries), stubs `auth.uid()` and `neon_auth.user`,
 * applies neon/schema.sql -> neon/admin_schema.sql -> neon/admin_rbac_v2.sql,
 * then runs neon/tests/rbac_local.sql.
 *
 * This is local-only: it creates test auth users and never touches a configured
 * Neon project.
 */

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import pg from 'pg';

const root = resolve(import.meta.dirname, '..');

function findPgBin() {
  if (process.env.PG_BIN) return resolve(process.env.PG_BIN);
  // Prefer the system PostgreSQL installation when it is available.
  const system = spawnSync('initdb', ['--version'], { encoding: 'utf8' });
  if (system.status === 0) return null;
  const embedded = join(root, 'node_modules/@embedded-postgres/linux-x64/native/bin');
  if (existsSync(join(embedded, 'initdb'))) return embedded;
  return null; // fall back to PATH, where the failure gives a clear error
}

const pgBin = findPgBin();
const env = { ...process.env };
if (pgBin?.includes('@embedded-postgres')) {
  const packageDir = join(root, 'node_modules/@embedded-postgres/linux-x64');
  const lib = join(packageDir, 'native/lib');
  const hydrate = join(packageDir, 'scripts/hydrate-symlinks.js');
  // npm blocks the package's postinstall in many setups, leaving the bundled
  // libraries without their SONAME symlinks. Recreate them once if needed.
  if ((!existsSync(join(lib, 'libpq.so.5')) || !existsSync(join(lib, 'libicui18n.so.60'))) && existsSync(hydrate)) {
    const result = spawnSync(process.execPath, [hydrate], { cwd: packageDir, encoding: 'utf8' });
    if (result.status !== 0) {
      throw new Error(`Could not prepare the embedded PostgreSQL libraries: ${result.stderr}`);
    }
  }
  env.LD_LIBRARY_PATH = [lib, env.LD_LIBRARY_PATH].filter(Boolean).join(':');
}

const binary = (name) => (pgBin ? join(pgBin, name) : name);

function runBinary(args, label) {
  const [command, ...rest] = args;
  const result = spawnSync(binary(command), rest, { env, encoding: 'utf8' });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(
      `${label} failed (${result.status}):\n${result.stderr || result.stdout || 'no output'}`,
    );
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
  email text,
  name text,
  "createdAt" timestamptz not null default now()
);
create table neon_auth.session (
  id text primary key,
  "userId" uuid not null references neon_auth.user(id) on delete cascade,
  "createdAt" timestamptz not null default now()
);
grant usage on schema neon_auth to authenticated, anonymous;
`;

function substituteVariables(sql) {
  const variables = new Map();
  const withoutMeta = sql
    .split('\n')
    .filter((line) => {
      const match = line.match(/^\\set\s+(\S+)\s+'([^']*)'\s*$/);
      if (!match) return true;
      variables.set(match[1], match[2]);
      return false;
    })
    .join('\n');
  return withoutMeta.replace(/:'(\w+)'/g, (_, name) => {
    const value = variables.get(name);
    if (value === undefined) throw new Error(`Missing psql variable :'${name}'`);
    return `'${value}'`;
  });
}

// PostgreSQL 13+ has gen_random_uuid() built in, so the local harness does not
// need the pgcrypto extension.
function prepare(sql) {
  return sql.replace(/create extension if not exists pgcrypto;\n?/gi, '');
}

// Split SQL on top-level semicolons, respecting dollar-quoted function bodies,
// quoted strings, and comments.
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

const notices = [];
let client;
let dataDir;
let logFile;

async function run(label, sql) {
  const statements = splitStatements(prepare(sql));
  console.log(`[verify] ${label}: ${statements.length} statements`);
  for (const [index, statement] of statements.entries()) {
    if (index > 0 && index % 20 === 0) console.log(`[verify] ${label}: ${index}/${statements.length}`);
    try {
      // One statement per simple query. Native PG is fast, and executing each
      // statement commits enum additions before later statements use them.
      await client.query(statement);
    } catch (error) {
      throw new Error(
        `${label} statement ${index + 1} failed: ${error.message}\n  ${statement
          .replace(/\s+/g, ' ')
          .slice(0, 220)}`,
      );
    }
  }
}

try {
  const workDir = mkdtempSync(join(tmpdir(), 'tachireel-rbac-'));
  dataDir = join(workDir, 'data');
  const socketDir = join(workDir, 'socket');
  logFile = join(workDir, 'postgres.log');
  mkdirSync(socketDir);

  runBinary(
    ['initdb', '-D', dataDir, '-U', 'postgres', '--auth=trust', '--no-sync', '--no-locale', '--encoding=UTF8'],
    'initdb',
  );

  const port = await freePort();
  runBinary(
    [
      'pg_ctl',
      '-D',
      dataDir,
      '-l',
      logFile,
      '-o',
      `-p ${port} -k ${socketDir} -c listen_addresses=127.0.0.1 -c fsync=off -c synchronous_commit=off -c full_page_writes=off`,
      '-w',
      'start',
    ],
    'pg_ctl start',
  );

  client = new pg.Client({
    host: '127.0.0.1',
    port,
    user: 'postgres',
    database: 'postgres',
  });
  client.on('notice', (notice) => {
    notices.push(notice.message);
    console.log(notice.message);
  });
  await client.connect();

  await run('stubs', stubs);
  await run('neon/schema.sql', readFileSync(join(root, 'neon/schema.sql'), 'utf8'));
  await run('neon/admin_schema.sql', readFileSync(join(root, 'neon/admin_schema.sql'), 'utf8'));
  await run('neon/admin_rbac_v2.sql', readFileSync(join(root, 'neon/admin_rbac_v2.sql'), 'utf8'));
  await run('neon/features_v3.sql', readFileSync(join(root, 'neon/features_v3.sql'), 'utf8'));
  await run('neon/privacy_v4.sql', readFileSync(join(root, 'neon/privacy_v4.sql'), 'utf8'));
  await run('neon/privacy_v5.sql', readFileSync(join(root, 'neon/privacy_v5.sql'), 'utf8'));
  await run('neon/lifecycle_v9.sql', readFileSync(join(root, 'neon/lifecycle_v9.sql'), 'utf8'));
  await run('neon/oversight_v10.sql', readFileSync(join(root, 'neon/oversight_v10.sql'), 'utf8'));

  // Idempotency: the RBAC, feature and lifecycle migrations must be safe to re-apply.
  await run('neon/admin_rbac_v2.sql (re-apply)', readFileSync(join(root, 'neon/admin_rbac_v2.sql'), 'utf8'));
  await run('neon/features_v3.sql (re-apply)', readFileSync(join(root, 'neon/features_v3.sql'), 'utf8'));
  await run('neon/privacy_v4.sql (re-apply)', readFileSync(join(root, 'neon/privacy_v4.sql'), 'utf8'));
  await run('neon/privacy_v5.sql (re-apply)', readFileSync(join(root, 'neon/privacy_v5.sql'), 'utf8'));
  await run('neon/lifecycle_v9.sql (re-apply)', readFileSync(join(root, 'neon/lifecycle_v9.sql'), 'utf8'));
  await run('neon/oversight_v10.sql (re-apply)', readFileSync(join(root, 'neon/oversight_v10.sql'), 'utf8'));

  await run(
    'neon/tests/rbac_local.sql',
    substituteVariables(readFileSync(join(root, 'neon/tests/rbac_local.sql'), 'utf8')),
  );
  await run(
    'neon/tests/features_local.sql',
    substituteVariables(readFileSync(join(root, 'neon/tests/features_local.sql'), 'utf8')),
  );
  await run(
    'neon/tests/privacy_local.sql',
    substituteVariables(readFileSync(join(root, 'neon/tests/privacy_local.sql'), 'utf8')),
  );
  await run(
    'neon/tests/privacy_v5_local.sql',
    substituteVariables(readFileSync(join(root, 'neon/tests/privacy_v5_local.sql'), 'utf8')),
  );
  await run(
    'neon/tests/lifecycle_local.sql',
    substituteVariables(readFileSync(join(root, 'neon/tests/lifecycle_local.sql'), 'utf8')),
  );
  await run(
    'neon/tests/oversight_v10_local.sql',
    substituteVariables(readFileSync(join(root, 'neon/tests/oversight_v10_local.sql'), 'utf8')),
  );

  const passes = notices.filter((message) => message.includes('PASS:')).length;
  const failures = notices.filter((message) => message.includes('FAIL:'));
  if (failures.length > 0 || passes < 18) {
    throw new Error(`RBAC assertions failed (${passes} passed, ${failures.length} failed).`);
  }
  console.log(`\nAll ${passes} local database assertions passed.`);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  if (logFile && existsSync(logFile)) console.error(`\nPostgreSQL log:\n${readFileSync(logFile, 'utf8')}`);
  process.exitCode = 1;
} finally {
  if (client) await client.end().catch(() => undefined);
  if (dataDir) {
    const result = spawnSync(binary('pg_ctl'), ['-D', dataDir, '-m', 'fast', '-w', 'stop'], { env });
    if (result.status !== 0) console.error('pg_ctl stop failed:', result.stderr?.toString());
  }
  if (dataDir) rmSync(resolve(dataDir, '..'), { recursive: true, force: true });
}
