/**
 * Manual email + password auth against the TachiReel backend.
 * Replaces the former Clerk helpers.
 */

import { clearSession, saveSession } from './backend';
import { PasswordUpdateError } from './signup-validation';
import {
  createLocalAccount,
  findLocalAccount,
  getActiveLocalAccount,
  isLocalUsernameTaken,
  localProfile,
  localSessionToken,
  setActiveLocalAccount,
  verifyLocalLogin,
  type LocalAccount,
} from './local-accounts';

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

/** A local device account, shaped like the user the backend returns. */
function accountUser(account: LocalAccount): AccountUser {
  const profile = localProfile(account);
  return {
    id: profile.id,
    username: profile.username,
    display_name: profile.display_name,
    email: profile.email,
    avatar_url: profile.avatar_url,
    account_status: profile.account_status,
  };
}

async function startLocalSession(account: LocalAccount): Promise<AccountUser> {
  await setActiveLocalAccount(account);
  await saveSession(localSessionToken(account));
  return accountUser(account);
}

/** A fetch that never reached the server (offline, wrong host, server down). */
function isNetworkFailure(error: unknown): boolean {
  return !(error && typeof error === 'object' && 'code' in error);
}

export type SignUpInput = {
  email: string;
  password: string;
  username: string;
  displayName: string;
  dateOfBirth: string;
};

const BACKEND_UNREACHABLE = 'Could not reach the TachiReel server. Check that the backend is running and that this phone is on the same Wi-Fi.';

export async function createAccount(input: SignUpInput): Promise<AccountUser> {
  if (API_BASE) {
    try {
      const data = await post<SessionPayload>('/auth/register', input);
      await saveSession(data.token);
      return data.user;
    } catch (error) {
      // A real server answer (bad input, taken email) is shown as it is.
      if (!isNetworkFailure(error)) throw error;
      // Never create a device-only account that cannot reach the feed.
      throw Object.assign(new Error(BACKEND_UNREACHABLE), { code: 'NETWORK_ERROR' });
    }
  }
  const account = await createLocalAccount(input);
  return startLocalSession(account);
}

export async function signInWithPassword(email: string, password: string): Promise<AccountUser> {
  if (API_BASE) {
    try {
      const data = await post<SessionPayload>('/auth/login', { email, password });
      await setActiveLocalAccount(null);
      await saveSession(data.token);
      return data.user;
    } catch (error) {
      if (!isNetworkFailure(error)) throw error;
      throw Object.assign(new Error(BACKEND_UNREACHABLE), { code: 'NETWORK_ERROR' });
    }
  }

  const local = await verifyLocalLogin(email, password);
  if (local) return startLocalSession(local);

  if (await findLocalAccount(email)) {
    throw Object.assign(new Error('That email and password combination is not recognised.'), {
      code: 'INVALID_CREDENTIALS',
    });
  }

  if (!API_BASE) {
    throw Object.assign(new Error('Set EXPO_PUBLIC_API_URL in .env so the app can reach its backend.'), {
      code: 'NO_BACKEND',
    });
  }
  throw Object.assign(new Error('Could not reach the server. Check that the backend is running.'), {
    code: 'NETWORK_ERROR',
  });
}

export async function signOutAccount(): Promise<void> {
  const token = (await import('./backend')).currentToken();
  try {
    if (token) await post('/auth/logout', {}, token);
  } catch {
    // The token is stateless; a failed logout call must not block sign-out.
  }
  await setActiveLocalAccount(null);
  await clearSession();
}

export async function checkUsername(username: string): Promise<{ available: boolean; reason?: string }> {
  if (await isLocalUsernameTaken(username)) return { available: false, reason: 'taken' };
  if (!API_BASE) return { available: true };
  try {
    const response = await fetch(
      `${API_BASE}${API_PREFIX}/auth/username-available?username=${encodeURIComponent(username)}`,
    );
    const payload = (await response.json()) as { data?: { available: boolean; reason?: string } };
    return payload.data ?? { available: false, reason: 'invalid' };
  } catch {
    return { available: true };
  }
}

/** The device account that is signed in, if any. */
export function activeLocalAccount(): Promise<LocalAccount | null> {
  return getActiveLocalAccount();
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
