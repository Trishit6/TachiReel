/**
 * Manual email + password auth against the TachiReel backend.
 * Replaces the former Clerk helpers.
 */

import { clearSession, saveSession } from './backend';
import { PasswordUpdateError } from './signup-validation';

const API_BASE = (process.env.EXPO_PUBLIC_API_URL ?? '').trim().replace(/\/+$/, '');
const API_PREFIX = '/api/v1';

type ApiError = { message?: string; code?: string };

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message) return error.message;
  if (error && typeof error === 'object' && 'message' in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === 'string' && message) return message;
  }
  return fallback;
}

async function post<T>(path: string, body: unknown, token?: string | null): Promise<T> {
  if (!API_BASE) {
    throw new Error('Set EXPO_PUBLIC_API_URL in .env so the app can reach its backend.');
  }

  const response = await fetch(`${API_BASE}${API_PREFIX}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body ?? {}),
  });

  const text = await response.text();
  const payload = text ? (JSON.parse(text) as { success?: boolean; data?: T; error?: ApiError }) : null;

  if (!response.ok || payload?.success === false) {
    const code = payload?.error?.code ?? 'REQUEST_FAILED';
    throw Object.assign(
      new Error(payload?.error?.message ?? `Request failed with status ${response.status}.`),
      { code },
    );
  }

  return (payload?.data ?? null) as T;
}

export type AccountUser = {
  id: string;
  username: string;
  display_name: string;
  email: string | null;
  avatar_url: string | null;
  account_status: string;
};

type SessionPayload = { token: string; user: AccountUser };

export type SignUpInput = {
  email: string;
  password: string;
  username: string;
  displayName: string;
  dateOfBirth: string;
};

export async function createAccount(input: SignUpInput): Promise<AccountUser> {
  const data = await post<SessionPayload>('/auth/register', input);
  await saveSession(data.token);
  return data.user;
}

export async function signInWithPassword(email: string, password: string): Promise<AccountUser> {
  const data = await post<SessionPayload>('/auth/login', { email, password });
  await saveSession(data.token);
  return data.user;
}

export async function signOutAccount(): Promise<void> {
  const token = (await import('./backend')).currentToken();
  try {
    if (token) await post('/auth/logout', {}, token);
  } catch {
    // The token is stateless; a failed logout call must not block sign-out.
  }
  await clearSession();
}

export async function checkUsername(username: string): Promise<{ available: boolean; reason?: string }> {
  if (!API_BASE) return { available: false, reason: 'invalid' };
  const response = await fetch(
    `${API_BASE}${API_PREFIX}/auth/username-available?username=${encodeURIComponent(username)}`,
  );
  const payload = (await response.json()) as { data?: { available: boolean; reason?: string } };
  return payload.data ?? { available: false, reason: 'invalid' };
}

export async function changePassword(currentPassword: string, newPassword: string): Promise<void> {
  try {
    await post('/auth/password', { currentPassword, newPassword });
  } catch (error) {
    throw new PasswordUpdateError(errorMessage(error, 'Could not update your password.'));
  }
}

/** Tokens are stateless, so changing the password cannot revoke other devices. */
export async function revokeAllSessions(): Promise<void> {
  return undefined;
}

/** Password resets are handled inside the app; there is no emailed link. */
export async function resetPassword(_token: string, _newPassword: string): Promise<void> {
  throw new Error('Password reset is handled from the sign-in screen.');
}

export function isInvalidCredentials(error: unknown): boolean {
  const message = errorMessage(error, '').toLowerCase();
  return message.includes('invalid') || (message.includes('password') && message.includes('incorrect'));
}
