import test from 'node:test';
import assert from 'node:assert/strict';
import { getPublicEnv } from '../src/lib/env.ts';

const PUBLIC_KEYS = [
  'EXPO_PUBLIC_CONVEX_URL',
  'EXPO_PUBLIC_CONVEX_SITE_URL',
  'EXPO_PUBLIC_APP_URL',
] as const;

function clearPublicEnv(): void {
  for (const key of PUBLIC_KEYS) delete process.env[key];
}

test('getPublicEnv falls back safely for local dev', () => {
  const old = { ...process.env };
  clearPublicEnv();
  const env = getPublicEnv();
  assert.equal(env.convexUrl, null);
  assert.equal(env.convexSiteUrl, null);
  assert.equal(env.appUrl, 'http://localhost:8081');
  process.env = old;
});

test('getPublicEnv rejects malformed Convex URLs', () => {
  const old = process.env.EXPO_PUBLIC_CONVEX_URL;
  process.env.EXPO_PUBLIC_CONVEX_URL = 'not-a-url';
  assert.throws(() => getPublicEnv(), /EXPO_PUBLIC_CONVEX_URL/);
  if (old === undefined) delete process.env.EXPO_PUBLIC_CONVEX_URL;
  else process.env.EXPO_PUBLIC_CONVEX_URL = old;
});
