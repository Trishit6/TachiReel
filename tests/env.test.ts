import test from 'node:test';
import assert from 'node:assert/strict';
import { getMissingProductionEnv, getPublicEnv } from '../src/lib/env.ts';

const PUBLIC_KEYS = ['EXPO_PUBLIC_API_URL', 'EXPO_PUBLIC_APP_URL'] as const;

function clearPublicEnv(): void {
  for (const key of PUBLIC_KEYS) delete process.env[key];
}

test('getPublicEnv falls back safely for local dev', () => {
  const old = { ...process.env };
  clearPublicEnv();
  const env = getPublicEnv();
  assert.equal(env.apiUrl, null);
  assert.equal(env.appUrl, 'http://localhost:8081');
  process.env = old;
});

test('getPublicEnv rejects a malformed backend URL', () => {
  const old = process.env.EXPO_PUBLIC_API_URL;
  process.env.EXPO_PUBLIC_API_URL = 'not-a-url';
  assert.throws(() => getPublicEnv(), /EXPO_PUBLIC_API_URL/);
  if (old === undefined) delete process.env.EXPO_PUBLIC_API_URL;
  else process.env.EXPO_PUBLIC_API_URL = old;
});

test('production configuration requires the backend URL', () => {
  const old = { ...process.env };
  process.env.EXPO_PUBLIC_APP_URL = 'https://tachireel.example';
  delete process.env.EXPO_PUBLIC_API_URL;
  assert.deepEqual(getMissingProductionEnv(), ['EXPO_PUBLIC_API_URL']);
  process.env = old;
});
