import test from 'node:test';
import assert from 'node:assert/strict';
import { getPublicEnv } from '../src/lib/env.ts';

test('getPublicEnv falls back safely for local dev', () => {
  const old = { ...process.env };
  delete process.env.EXPO_PUBLIC_NEON_URL;
  delete process.env.EXPO_PUBLIC_MEDIA_SIGN_URL;
  delete process.env.EXPO_PUBLIC_SUPPORT_CHAT_URL;
  delete process.env.EXPO_PUBLIC_APP_URL;
  const env = getPublicEnv();
  assert.equal(env.neonUrl, null);
  assert.equal(env.appUrl, 'http://localhost:8081');
  process.env = old;
});

test('getPublicEnv rejects malformed URLs', () => {
  const old = process.env.EXPO_PUBLIC_NEON_URL;
  process.env.EXPO_PUBLIC_NEON_URL = 'not-a-url';
  assert.throws(() => getPublicEnv(), /EXPO_PUBLIC_NEON_URL/);
  if (old === undefined) delete process.env.EXPO_PUBLIC_NEON_URL;
  else process.env.EXPO_PUBLIC_NEON_URL = old;
});
