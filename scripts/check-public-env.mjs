#!/usr/bin/env node
/**
 * Preflight check for the four public EXPO_PUBLIC_* values.
 *
 * A release APK built without these silently falls back to Preview mode, which
 * looks fine on a desk but has no real backend. Run this before every Android
 * build so that a misconfigured .env cannot produce a "connected-looking" APK:
 *
 *   node scripts/check-public-env.mjs            # format + reachability
 *   node scripts/check-public-env.mjs --no-probe # format only (offline)
 *
 * Reads process.env first, then a local .env (same names Expo uses). Prints the
 * values (they are public by definition) but never prints server-only secrets.
 */

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const REQUIRED = [
  'EXPO_PUBLIC_NEON_URL',
  'EXPO_PUBLIC_MEDIA_SIGN_URL',
  'EXPO_PUBLIC_SUPPORT_CHAT_URL',
  'EXPO_PUBLIC_APP_URL',
];
const PLACEHOLDER = /example|placeholder|changeme|localhost|127\.0\.0\.1|0\.0\.0\.0|your-|\.invalid/i;

function log(message = '') {
  process.stdout.write(`${message}\n`);
}

function loadEnvFile() {
  const path = resolve(root, '.env');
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
  if (name === 'EXPO_PUBLIC_APP_URL' && (url.pathname !== '/' || url.search || url.hash)) {
    fail(`${name} must be a bare origin (no path/query/hash): ${value}`);
  }
  return url;
}

async function probe(label, url, init) {
  try {
    const response = await fetch(url, { ...init, redirect: 'manual', signal: AbortSignal.timeout(12_000) });
    // Any HTTP answer proves the endpoint exists. 404/5xx usually means a wrong path.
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
  const fromFile = loadEnvFile();
  const values = {};
  const problems = [];

  for (const name of REQUIRED) {
    const value = (process.env[name] ?? fromFile[name] ?? '').trim();
    if (!value) {
      problems.push(`${name} is missing (set it in the shell or .env).`);
      continue;
    }
    values[name] = validateUrl(name, value);
  }

  log('Public client configuration');
  log('');
  for (const name of REQUIRED) {
    log(`  ${name.padEnd(32)} ${values[name] ? values[name].href : '— missing —'}`);
  }
  log('');

  if (problems.length > 0) {
    for (const problem of problems) log(`  ✗ ${problem}`);
    fail(
      `${problems.length} required public variable(s) are missing.\n` +
        'Copy .env.example to .env, fill in the deployed values, and retry. ' +
        'Without them the APK boots in Preview mode.',
    );
  }

  log('  ✓ all four values are present, https, and not placeholders');

  if (noProbe) {
    log('\nSkipped reachability probes (--no-probe).');
    return;
  }

  log('\nReachability');
  const neon = values.EXPO_PUBLIC_NEON_URL;
  const join = (base, path) => new URL(`${base.href.replace(/\/+$/, '')}${path}`);
  const checks = [
    ['Neon Auth', join(neon, '/auth/get-session'), { method: 'GET' }, [200, 401, 403]],
    ['Media Worker', join(values.EXPO_PUBLIC_MEDIA_SIGN_URL, '/sign-upload'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }, [200, 400, 401, 403]],
    ['Support function', values.EXPO_PUBLIC_SUPPORT_CHAT_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }, [200, 400, 401, 403]],
    ['App origin', values.EXPO_PUBLIC_APP_URL, { method: 'GET' }, [200, 301, 302, 307, 308]],
  ];

  let failed = 0;
  for (const [label, url, init, expected] of checks) {
    const result = await probe(label, url, init);
    const acceptable = result.ok || expected.some((status) => result.detail === `HTTP ${status}`);
    log(`  ${acceptable ? '✓' : '✗'} ${label.padEnd(16)} ${result.detail}`);
    if (!acceptable) failed += 1;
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
