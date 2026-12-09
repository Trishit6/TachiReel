#!/usr/bin/env node
/**
 * Local verification of the media Worker's Neon Auth JWT handling.
 *
 *   npm run media:verify-jwt
 *
 * Live pass: fetches the branch JWKS named by NEON_AUTH_JWKS_URL (shell or repo
 * `.env`), then sends the Worker an unauthenticated request and a forged EdDSA
 * token carrying the branch's real `kid`. Expects 401s and at least one real
 * JWKS fetch, so a broken URL or unreachable branch fails loudly instead of
 * passing on a cached/missing key set.
 *
 * Positive control (spawned child process, fresh module state because the Worker
 * caches its JWKS set): serves a local JWKS plus a correctly signed token and
 * asserts 200 from /sign-upload and 400 for a path outside the caller's prefix.
 *
 * Needs Node >= 22.18 (type-stripped `.ts` import) and
 * `npm install --prefix workers/media` for jose/aws4fetch/@neondatabase/serverless.
 * No storage, database, or account credentials are used.
 */

import http from 'node:http';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const workerDir = import.meta.dirname;
const root = resolve(workerDir, '..', '..');
const SUB = '11111111-1111-1111-1111-111111111111';
const LIVE_TIMEOUT_MS = 20_000;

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

function fail(message) {
  process.stderr.write(`\nError: ${message}\n`);
  process.exit(1);
}

function log(message = '') {
  process.stdout.write(`${message}\n`);
}

async function importWorker() {
  try {
    return (await import(new URL('./index.ts', import.meta.url))).default;
  } catch (error) {
    if (error instanceof Error && /Cannot find (module|package)/.test(error.message)) {
      fail(
        'The media Worker dependencies are not installed.\n' +
          'Run: npm install --prefix workers/media',
      );
    }
    if (error instanceof SyntaxError || /typescript|strip/i.test(String(error))) {
      fail(
        'This check imports TypeScript directly, which needs Node >= 22.18.\n' +
          `Current Node: ${process.versions.node}`,
      );
    }
    throw error;
  }
}

function envFor(jwksUrl) {
  return {
    S3_ENDPOINT: 'https://s3.verify-jwt.invalid',
    AWS_REGION: 'ap-southeast-1',
    AWS_ACCESS_KEY_ID: 'verify-jwt-key',
    AWS_SECRET_ACCESS_KEY: 'verify-jwt-secret',
    NEON_AUTH_JWKS_URL: jwksUrl,
    APP_ORIGIN: 'http://localhost:8081',
  };
}

function post(worker, env, path, { token, body } = {}) {
  const headers = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (body) headers['content-type'] = 'application/json';
  return worker.fetch(
    new Request(`http://worker.local${path}`, {
      method: 'POST',
      headers,
      body: body ? JSON.stringify(body) : undefined,
    }),
    env,
  );
}

async function expectStatus(label, response, expected) {
  const text = await response.text();
  const ok = response.status === expected;
  log(`${ok ? 'PASS' : 'FAIL'} ${label} -> ${response.status} (expected ${expected})`);
  if (!ok) log(`     body: ${text.slice(0, 160)}`);
  return ok;
}

async function localControl() {
  const { exportJWK, generateKeyPair, SignJWT } = await import('jose');
  const { publicKey, privateKey } = await generateKeyPair('EdDSA', { crv: 'Ed25519' });
  const jwk = { ...(await exportJWK(publicKey)), alg: 'EdDSA', use: 'sig', kid: 'local-verify-kid' };

  const server = http.createServer((request, response) => {
    if (request.url === '/jwks') {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ keys: [jwk] }));
      return;
    }
    response.writeHead(404).end();
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address();

  const worker = await importWorker();
  const env = envFor(`http://127.0.0.1:${port}/jwks`);
  const token = await new SignJWT({ sub: SUB })
    .setProtectedHeader({ alg: 'EdDSA', kid: 'local-verify-kid' })
    .setIssuedAt()
    .sign(privateKey);

  let pass = true;
  pass = (await expectStatus(
    'positive control: correctly signed token',
    await post(worker, env, '/sign-upload', {
      token,
      body: { bucket: 'post-media', path: `${SUB}/x.jpg`, contentType: 'image/jpeg' },
    }),
    200,
  )) && pass;
  pass = (await expectStatus(
    'positive control: path outside caller prefix',
    await post(worker, env, '/sign-upload', {
      token,
      body: { bucket: 'post-media', path: '22222222-2222-2222-2222-222222222222/x.jpg' },
    }),
    400,
  )) && pass;

  server.close();
  if (!pass) process.exitCode = 1;
  else log('Positive control passed: valid JWT authorizes, prefix isolation holds.');
}

async function liveCheck() {
  const fromFile = loadEnvFile();
  const jwksUrl = (process.env.NEON_AUTH_JWKS_URL ?? fromFile.NEON_AUTH_JWKS_URL ?? '').trim();
  if (!jwksUrl) {
    fail(
      'Missing NEON_AUTH_JWKS_URL. Set it in the shell or the repo `.env`.\n' +
        'Format: https://<branch>.neonauth.<region>.aws.neon.tech/<db>/auth/.well-known/jwks.json',
    );
  }
  let parsed;
  try {
    parsed = new URL(jwksUrl);
  } catch {
    fail(`NEON_AUTH_JWKS_URL is not a valid URL: ${jwksUrl}`);
  }
  if (parsed.pathname.endsWith('/auth/jwks')) {
    fail(
      'NEON_AUTH_JWKS_URL uses `/auth/jwks`, which returns 404 on Neon Auth.\n' +
        'Use the `.well-known/jwks.json` path instead.',
    );
  }

  const { generateKeyPair, SignJWT } = await import('jose');
  const realFetch = globalThis.fetch;
  const fetched = [];
  globalThis.fetch = (input, init) => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    fetched.push(url);
    return realFetch(input, init);
  };

  log(`JWKS: ${jwksUrl}`);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), LIVE_TIMEOUT_MS);
  let jwks;
  try {
    const response = await realFetch(jwksUrl, { signal: controller.signal });
    if (!response.ok) fail(`JWKS request returned HTTP ${response.status}.`);
    jwks = await response.json();
  } finally {
    clearTimeout(timer);
  }
  const key = Array.isArray(jwks.keys) ? jwks.keys[0] : undefined;
  if (!key?.kid) fail('JWKS response has no usable key with a `kid`.');
  log(`Branch JWKS: ${jwks.keys.length} key(s), alg=${key.alg ?? '?'}, kid=${key.kid}`);

  const worker = await importWorker();
  const env = envFor(jwksUrl);
  let pass = true;
  pass = (await expectStatus(
    'no Authorization header',
    await post(worker, env, '/sign-upload', { body: {} }),
    401,
  )) && pass;
  pass = (await expectStatus(
    'bearer garbage',
    await post(worker, env, '/sign-upload', { token: 'not-a-jwt', body: {} }),
    401,
  )) && pass;

  // Correct EdDSA shape and the branch's real kid, but our own key: jose must
  // reach the branch JWKS, select that kid, and reject the signature.
  const { privateKey } = await generateKeyPair('EdDSA', { crv: 'Ed25519' });
  const forged = await new SignJWT({ sub: SUB })
    .setProtectedHeader({ alg: 'EdDSA', kid: key.kid })
    .setIssuedAt()
    .sign(privateKey);
  pass = (await expectStatus(
    'forged EdDSA token with real kid',
    await post(worker, env, '/sign-upload', {
      token: forged,
      body: { bucket: 'post-media', path: `${SUB}/x.jpg` },
    }),
    401,
  )) && pass;

  const jwksHits = fetched.filter((url) => url === jwksUrl).length;
  const reached = jwksHits >= 1;
  log(
    `${reached ? 'PASS' : 'FAIL'} Worker fetched the branch JWKS during verification (${jwksHits} fetch(es))`,
  );
  pass = reached && pass;

  if (!pass) {
    process.exitCode = 1;
    return;
  }
  log('Live check passed: unauthenticated and forged tokens are rejected after a real JWKS fetch.');

  // Fresh module state for the positive control (the Worker caches its JWKS set).
  log('\nRunning positive control in a child process ...');
  const child = spawnSync(process.execPath, [import.meta.filename, '--local-control'], {
    stdio: 'inherit',
  });
  if (child.error) fail(`Could not start the positive control: ${child.error.message}`);
  if (child.status !== 0) process.exitCode = 1;
}

if (process.argv.includes('--local-control')) await localControl();
else await liveCheck();
