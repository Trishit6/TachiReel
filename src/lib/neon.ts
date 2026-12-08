// Must stay first: the auth client reads `crypto.randomUUID()` at import time.
import './web-crypto-polyfill';
import { createClient } from '@neon/neon-js/supabase';
import { Platform } from 'react-native';
import { authStorage } from './storage';

const neonUrl = process.env.EXPO_PUBLIC_NEON_URL?.trim();
const appOrigin = process.env.EXPO_PUBLIC_APP_URL?.trim() || 'http://localhost:8081';

export const isNeonConfigured = Boolean(neonUrl);

const COOKIE_KEY = 'tachireel.neon.cookies';
let cookieJar: Map<string, string> | null = null;

function parseCookieHeader(value: string): Map<string, string> {
  const jar = new Map<string, string>();
  for (const part of value.split(';')) {
    const separator = part.indexOf('=');
    if (separator < 0) continue;
    const name = part.slice(0, separator).trim();
    const cookieValue = part.slice(separator + 1).trim();
    if (name) jar.set(name, cookieValue);
  }
  return jar;
}

async function readCookieJar(): Promise<Map<string, string>> {
  if (cookieJar) return cookieJar;
  cookieJar = new Map();
  const stored = await authStorage.getItem(COOKIE_KEY);
  if (stored) cookieJar = parseCookieHeader(stored);
  return cookieJar;
}

async function writeCookieJar(): Promise<void> {
  if (!cookieJar) return;
  const serialized = [...cookieJar.entries()].map(([name, value]) => `${name}=${value}`).join('; ');
  if (serialized) await authStorage.setItem(COOKIE_KEY, serialized);
  else await authStorage.removeItem(COOKIE_KEY);
}

function readSetCookies(headers: Headers): string[] {
  const withGetSetCookie = headers as Headers & { getSetCookie?: () => string[] };
  if (typeof withGetSetCookie.getSetCookie === 'function') return withGetSetCookie.getSetCookie();
  const combined = headers.get('set-cookie');
  if (!combined) return [];
  return combined.split(/,(?=\s*[^;,=\s]+=)/g);
}

async function applySetCookies(headers: Headers): Promise<void> {
  const jar = await readCookieJar();
  let changed = false;
  for (const raw of readSetCookies(headers)) {
    const [pair] = raw.split(';');
    const separator = pair.indexOf('=');
    if (separator < 0) continue;
    const name = pair.slice(0, separator).trim();
    const value = pair.slice(separator + 1).trim();
    if (!name) continue;
    if (value) jar.set(name, value);
    else jar.delete(name);
    changed = true;
  }
  if (changed) await writeCookieJar();
}

// Better Auth keeps its session in cookies. Browsers do that automatically,
// but React Native has no cookie jar, so persist the cookie header on device
// and replay it on every auth request.
const nativeFetch: typeof fetch = async (input, init) => {
  const jar = await readCookieJar();
  const headers = new Headers(init?.headers);
  if (jar.size > 0) headers.set('cookie', [...jar.entries()].map(([name, value]) => `${name}=${value}`).join('; '));
  const response = await fetch(input, { ...init, headers });
  void applySetCookies(response.headers);
  return response;
};

export const neon = isNeonConfigured
  ? createClient(neonUrl!, {
      // Guardian consent and public profile reads are available without a
      // session, so the Data API must be allowed to use the anonymous role.
      auth: {
        allowAnonymous: true,
        ...(Platform.OS === 'web'
          ? undefined
          : {
              fetchOptions: {
                customFetchImpl: nativeFetch,
                // Neon Auth checks trusted origins. Native requests have none,
                // so send the app origin that is configured in the Neon console.
                headers: { Origin: appOrigin },
              },
            }),
      },
    })
  : null;

// The app has no generated database types yet, so helper functions accept the
// concrete client returned by createClient. This keeps the PostgREST query
// surface (from/rpc/auth) without pretending the schema is typed.
export type NeonClient = NonNullable<typeof neon>;

export async function clearNeonSession(): Promise<void> {
  cookieJar = new Map();
  await authStorage.removeItem(COOKIE_KEY);
}

export function isTeen(dateOfBirth: string, now = new Date()): boolean {
  const birthDate = new Date(`${dateOfBirth}T00:00:00`);
  if (Number.isNaN(birthDate.getTime()) || birthDate > now) return true;

  let age = now.getFullYear() - birthDate.getFullYear();
  const monthDifference = now.getMonth() - birthDate.getMonth();
  if (monthDifference < 0 || (monthDifference === 0 && now.getDate() < birthDate.getDate())) age -= 1;
  return age < 18;
}

export function canViewSensitiveContent(dateOfBirth: string, sensitiveContentReviewed: boolean): boolean {
  return !isTeen(dateOfBirth) && sensitiveContentReviewed;
}
