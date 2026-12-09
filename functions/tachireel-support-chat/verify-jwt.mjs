#!/usr/bin/env node
/**
 * Local verification of the support function's Neon Auth JWT handling.
 *
 *   npm run support:verify-jwt
 *
 * Live pass: fetches the branch JWKS named by NEON_AUTH_JWKS_URL (shell or repo
 * `.env`), runs the real handler from `./index.ts`, and sends it no auth, a
 * garbage bearer, and a forged EdDSA token carrying the branch's real `kid`.
 * Expects 401s and at least one real JWKS fetch. If EXPO_PUBLIC_SUPPORT_CHAT_URL
 * is set, the deployed function is also probed (GET/OPTIONS/no-auth/forged).
 *
 * Positive control (spawned child, fresh module state because the function reads
 * its env and JWKS at import time): serves a local JWKS and a correctly signed
 * EdDSA token, then requires 400 for an empty message (auth passed) and 401 for
 * a valid signature with a non-UUID subject.
 *
 * Tokens are signed with Node's `node:crypto`, so no extra dependency is needed.
 * The handler gets a dummy DATABASE_URL and AI Gateway env so it reaches the auth
 * check instead of its 503 "not configured" path; no database, AI, or account
 * credentials are used.
 */

import http from 'node:http';
import { spawnSync } from 'node:child_process';
import { generateKeyPairSync, sign } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const functionDir = import.meta.dirname;
const root = resolve(functionDir, '..', '..');
const SUB = '11111111-1111-1111-1111-111111111111';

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

function base64url(value) {
  return Buffer.from(value).toString('base64url');
}

function createKey() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  return { jwk: publicKey.export({ format: 'jwk' }), privateKey };
}

function signToken(privateKey, { kid, sub = SUB, alg = 'EdDSA' }) {
  const header = base64url(JSON.stringify({ alg, typ: 'JWT', kid }));
  const payload = base64url(JSON.stringify({ sub, iat: Math.floor(Date.now() / 1000) }));
  const signature = sign(null, Buffer.from(`${header}.${payload}`), privateKey).toString('base64url');
  return `${header}.${payload}.${signature}`;
}

async function importHandler() {
  try {
    return (await import(new URL('./index.ts', import.meta.url))).default;
  } catch (error) {
    if (error instanceof Error && /Cannot find (module|package)/.test(error.message)) {
      fail('Missing handler dependencies. Run: npm install');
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

function setHandlerEnv(jwksUrl) {
  // Dummy values so the handler passes its config gate and reaches JWT checks.
  process.env.DATABASE_URL = 'postgresql://user:pass@127.0.0.1:5432/neondb';
  process.env.NEON_AUTH_JWKS_URL = jwksUrl;
  process.env.NEON_AI_GATEWAY_BASE_URL = 'https://gateway.invalid';
  process.env.NEON_AI_GATEWAY_TOKEN = 'verify-jwt-token';
}

function post(handler, { token, body } = {}) {
  const headers = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (body) headers['content-type'] = 'application/json';
  return handler.fetch(
    new Request('http://support.local/', {
      method: 'POST',
      headers,
      body: body ? JSON.stringify(body) : undefined,
    }),
  );
}

async function expect(label, response, expected) {
  const text = await response.text();
  const ok = expected.includes(response.status);
  log(`${ok ? 'PASS' : 'FAIL'} ${label} -> ${response.status} (expected ${expected.join('/')})`);
  if (!ok) log(`     body: ${text.slice(0, 180)}`);
  return { ok, text };
}

async function localControl() {
  const key = createKey();
  const jwk = { ...key.jwk, alg: 'EdDSA', use: 'sig', kid: 'local-verify-kid' };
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

  setHandlerEnv(`http://127.0.0.1:${port}/jwks`);
  const handler = await importHandler();

  let pass = true;
  const empty = await expect(
    'control: valid JWT, empty message',
    await post(handler, { token: signToken(key.privateKey, { kid: 'local-verify-kid' }), body: {} }),
    [400],
  );
  pass = empty.ok && pass;

  const badSubject = await expect(
    'control: valid JWT, non-UUID subject',
    await post(handler, {
      token: signToken(key.privateKey, { kid: 'local-verify-kid', sub: 'not-a-uuid' }),
      body: { message: 'hello' },
    }),
    [401],
  );
  pass = badSubject.ok && pass;

  server.close();
  log(pass ? 'Positive control passed.' : 'Positive control FAILED.');
  if (!pass) process.exitCode = 1;
}

async function live() {
  const fromFile = loadEnvFile();
  const jwksUrl = (process.env.NEON_AUTH_JWKS_URL ?? fromFile.NEON_AUTH_JWKS_URL ?? '').trim();
  const deployedUrl = (process.env.EXPO_PUBLIC_SUPPORT_CHAT_URL ?? fromFile.EXPO_PUBLIC_SUPPORT_CHAT_URL ?? '').trim();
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
  const timer = setTimeout(() => controller.abort(), 20_000);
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

  const forged = signToken(createKey().privateKey, { kid: key.kid });
  setHandlerEnv(jwksUrl);
  const handler = await importHandler();

  let pass = true;
  pass = (await expect('no Authorization header', await post(handler, { body: { message: 'hello' } }), [401])).ok && pass;
  pass = (await expect('bearer garbage', await post(handler, { token: 'not-a-jwt', body: { message: 'hello' } }), [401])).ok && pass;
  pass = (await expect('forged EdDSA with real kid', await post(handler, { token: forged, body: { message: 'hello' } }), [401])).ok && pass;

  const hits = fetched.filter((url) => url === jwksUrl).length;
  const reached = hits >= 1;
  log(`${reached ? 'PASS' : 'FAIL'} handler fetched the branch JWKS during verification (${hits} fetch(es))`);
  pass = reached && pass;

  if (deployedUrl) {
    log(`\nDeployed function: ${deployedUrl}`);
    const get = await realFetch(deployedUrl, { method: 'GET' });
    pass = (await expect('deployed GET', get, [405])).ok && pass;

    const options = await realFetch(deployedUrl, {
      method: 'OPTIONS',
      headers: { origin: 'http://localhost:8081' },
    });
    pass = (await expect('deployed OPTIONS', options, [204])).ok && pass;

    const noAuth = await realFetch(deployedUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ message: 'hello' }),
    });
    const noAuthResult = await expect('deployed no auth', noAuth, [401, 503]);
    if (noAuthResult.text.includes('support_ai_not_configured')) {
      log('     note: deployed function reports a missing DB/JWKS/gateway config.');
    }
    pass = noAuthResult.ok && pass;

    const forgedResponse = await realFetch(deployedUrl, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${forged}`,
      },
      body: JSON.stringify({ message: 'hello' }),
    });
    pass = (await expect('deployed forged EdDSA with real kid', forgedResponse, [401, 503])).ok && pass;
  } else {
    log('\nEXPO_PUBLIC_SUPPORT_CHAT_URL is unset; skipped deployed checks.');
  }

  log(pass ? '\nLive check passed.' : '\nLive check FAILED.');
  if (!pass) {
    process.exitCode = 1;
    return;
  }

  // Fresh module state for the positive control (env/JWKS are read at import).
  log('\nRunning positive control in a child process ...');
  const child = spawnSync(process.execPath, [import.meta.filename, '--local-control'], {
    stdio: 'inherit',
  });
  if (child.error) fail(`Could not start the positive control: ${child.error.message}`);
  if (child.status !== 0) process.exitCode = 1;
}

if (process.argv.includes('--local-control')) await localControl();
else await live();
