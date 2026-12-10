#!/usr/bin/env node
/**
 * Preflight check for the public EXPO_PUBLIC_* values of the Convex build.
 *
 * A release APK built without a Convex URL silently falls back to Preview mode,
 * which looks fine on a desk but has no real backend. Run this before every
 * Android build so that a misconfigured .env cannot produce a
 * "connected-looking" APK:
 *
 *   node scripts/check-public-env.mjs            # format + reachability
 *   node scripts/check-public-env.mjs --no-probe # format only (offline)
 *
 * Reads process.env first, then .env.local, then .env (same precedence Expo
 * uses). Prints the values (they are public by definition) but never prints
 * server-only secrets.
 */

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');

/** Required for a connected build. */
const REQUIRED = ['EXPO_PUBLIC_CONVEX_URL', 'EXPO_PUBLIC_APP_URL'];

/**
 * Validated when present, but never required: Convex file storage replaced the
 * media signer Worker, and support runs through Convex, so neither endpoint is
 * needed by the shipped client.
 */
const OPTIONAL = ['EXPO_PUBLIC_CONVEX_SITE_URL'];

const PLACEHOLDER = /example|placeholder|changeme|localhost|127\.0\.0\.1|0\.0\.0\.0|your-|\.invalid/i;
const DATABASE_HOST = /(^|\.)(neon\.tech|convex\.cloud|convex\.site|supabase\.co)$/i;

function log(message = '') {
  process.stdout.write(`${message}\n`);
}

function loadEnvFiles() {
  const values = {};
  // Later files override earlier ones, matching Expo's precedence.
  for (const name of ['.env', '.env.local']) {
    const path = resolve(root, name);
    if (!existsSync(path)) continue;
    for (const rawLine of readFileSync(path, 'utf8').split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const match = /^([A-Z0-9_]+)\s*=\s*(.*)$/.exec(line);
      if (!match) continue;
      values[match[1]] = match[2].replace(/^(['"])(.*)\1$/, '$2').trim();
    }
  }
  return values;
}

function fail(message) {
  process.stderr.write(`\nError: ${message}\n`);
  process.exit(1);
}

function validateUrl(name, value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    fail(`${name} is not a valid URL: ${value}`);
  }
  if (url.protocol !== 'https:') {
    fail(`${name} must use https (got ${url.protocol}). Release builds must never ship http.`);
  }
  if (PLACEHOLDER.test(url.hostname) || PLACEHOLDER.test(value)) {
    fail(`${name} still looks like a placeholder: ${value}`);
  }
  if (url.username || url.password) {
    fail(`${name} must not embed credentials: ${value}`);
  }
  if (name !== 'EXPO_PUBLIC_APP_URL' && (url.pathname !== '/' || url.search || url.hash)) {
    fail(`${name} must be a bare deployment origin (no path/query/hash): ${value}`);
  }
  if (name === 'EXPO_PUBLIC_APP_URL') {
    if (url.pathname !== '/' || url.search || url.hash) {
      fail(`${name} must be a bare origin (no path/query/hash): ${value}`);
    }
    if (DATABASE_HOST.test(url.hostname)) {
      fail(
        `${name} points at a database deployment (${url.hostname}). ` +
          'It must be the public web origin people open in a browser, never the Convex or Neon API host.',
      );
    }
  }
  return url;
}

async function probe(url, init) {
  try {
    const response = await fetch(url, { ...init, redirect: 'manual', signal: AbortSignal.timeout(12_000) });
    if (response.status === 404 || response.status >= 500) {
      return { ok: false, detail: `HTTP ${response.status}` };
    }
    return { ok: true, detail: `HTTP ${response.status}` };
  } catch (error) {
    return { ok: false, detail: error.cause?.code ?? error.name ?? 'network error' };
  }
}

async function main() {
  const noProbe = process.argv.includes('--no-probe');
  const fromFile = loadEnvFiles();
  const values = {};
  const problems = [];

  for (const name of [...REQUIRED, ...OPTIONAL]) {
    const value = (process.env[name] ?? fromFile[name] ?? '').trim();
    if (!value) {
      if (REQUIRED.includes(name)) problems.push(`${name} is missing (set it in the shell or .env).`);
      continue;
    }
    values[name] = validateUrl(name, value);
  }

  log('Public client configuration (Convex)');
  log('');
  for (const name of REQUIRED) {
    log(`  ${name.padEnd(34)} ${values[name] ? values[name].href : '— missing —'}`);
  }
  for (const name of OPTIONAL) {
    log(`  ${name.padEnd(34)} ${values[name] ? values[name].href : '— not set (optional) —'}`);
  }
  log('');

  if (problems.length > 0) {
    for (const problem of problems) log(`  ✗ ${problem}`);
    fail(
      `${problems.length} required public variable(s) are missing.\n` +
        'Set EXPO_PUBLIC_CONVEX_URL to the deployment URL from `npx convex dev` and ' +
        'EXPO_PUBLIC_APP_URL to the deployed web origin, then retry. ' +
        'Without them the APK boots in Preview mode.',
    );
  }

  log('  ✓ required values are present, https, and not placeholders');

  if (noProbe) {
    log('\nSkipped reachability probes (--no-probe).');
    return;
  }

  log('\nReachability');
  const checks = [
    ['Convex deployment', new URL(`${values.EXPO_PUBLIC_CONVEX_URL.href.replace(/\/+$/, '')}/version`), { method: 'GET' }],
    ['App origin', values.EXPO_PUBLIC_APP_URL, { method: 'GET' }],
  ];
  if (values.EXPO_PUBLIC_CONVEX_SITE_URL) {
    checks.push(['Convex HTTP actions', values.EXPO_PUBLIC_CONVEX_SITE_URL, { method: 'GET' }]);
  }

  let failed = 0;
  for (const [label, url, init] of checks) {
    const result = await probe(url, init);
    log(`  ${result.ok ? '✓' : '✗'} ${label.padEnd(20)} ${result.detail}`);
    if (!result.ok) failed += 1;
  }
  if (failed > 0) {
    fail(`${failed} endpoint(s) did not answer as expected. Check the deployment before building.`);
  }
  log('\nAll public endpoints answered. Safe to build the connected APK.');
}

main().catch((error) => {
  process.stderr.write(`\nCheck failed: ${error.stack ?? error.message}\n`);
  process.exitCode = 1;
});
