/**
 * Local test accounts.
 *
 * These accounts live only on the device (SecureStore on native, localStorage
 * on web). They let you open the app without a running backend. They are only
 * used for the two seeded test logins and for a sign-up that cannot reach the
 * server; a real backend is never bypassed when it answers.
 */

import { authStorage } from './storage';

export type LocalAccount = {
  id: string;
  email: string;
  password: string;
  username: string;
  display_name: string;
  role: 'admin' | 'member';
  created_at: string;
};

const ACCOUNTS_KEY = 'tachireel.local-accounts';
const ACTIVE_KEY = 'tachireel.local-account';

/** Test logins that always work on the device. */
export const SEED_ACCOUNTS: LocalAccount[] = [
  {
    id: 'local-admin',
    email: 'admin@admin.com',
    password: 'password',
    username: 'admin',
    display_name: 'Admin',
    role: 'admin',
    created_at: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'local-user',
    email: 'user@user.com',
    password: 'User@123',
    username: 'user',
    display_name: 'TachiReel User',
    role: 'member',
    created_at: '2026-01-01T00:00:00.000Z',
  },
];

export function normaliseEmail(email: string): string {
  return email.trim().toLowerCase();
}

async function readAccounts(): Promise<LocalAccount[]> {
  const stored = await authStorage.getItem(ACCOUNTS_KEY);
  let saved: LocalAccount[] = [];
  if (stored) {
    try {
      const parsed = JSON.parse(stored) as LocalAccount[];
      if (Array.isArray(parsed)) saved = parsed.filter((account) => account?.email);
    } catch {
      saved = [];
    }
  }

  // Seeded accounts always win, so a stale stored copy cannot break the login.
  const merged = [...SEED_ACCOUNTS];
  for (const account of saved) {
    if (!merged.some((entry) => normaliseEmail(entry.email) === normaliseEmail(account.email))) {
      merged.push(account);
    }
  }
  return merged;
}

async function writeAccounts(accounts: LocalAccount[]): Promise<void> {
  await authStorage.setItem(ACCOUNTS_KEY, JSON.stringify(accounts));
}

export async function findLocalAccount(email: string): Promise<LocalAccount | null> {
  const account = (await readAccounts()).find(
    (entry) => normaliseEmail(entry.email) === normaliseEmail(email),
  );
  return account ?? null;
}

/** Returns the account on a matching password, or null when they do not match. */
export async function verifyLocalLogin(email: string, password: string): Promise<LocalAccount | null> {
  const account = await findLocalAccount(email);
  if (!account || account.password !== password) return null;
  return account;
}

export function usernameTaken(accounts: LocalAccount[], username: string): boolean {
  const target = username.trim().toLowerCase();
  return accounts.some((account) => account.username.toLowerCase() === target);
}

export async function isLocalUsernameTaken(username: string): Promise<boolean> {
  return usernameTaken(await readAccounts(), username);
}

export type LocalSignUp = {
  email: string;
  password: string;
  username: string;
  displayName: string;
};

export async function createLocalAccount(input: LocalSignUp): Promise<LocalAccount> {
  const accounts = await readAccounts();
  if (await findLocalAccount(input.email)) {
    throw new Error('An account with this email already exists. Log in instead.');
  }
  if (usernameTaken(accounts, input.username)) {
    throw new Error('That username is already taken.');
  }

  const account: LocalAccount = {
    id: `local-${Date.now().toString(36)}`,
    email: normaliseEmail(input.email),
    password: input.password,
    username: input.username.trim().toLowerCase(),
    display_name: input.displayName.trim(),
    role: 'member',
    created_at: new Date().toISOString(),
  };
  await writeAccounts([...accounts, account]);
  return account;
}

export async function setActiveLocalAccount(account: LocalAccount | null): Promise<void> {
  if (!account) {
    await authStorage.removeItem(ACTIVE_KEY);
    return;
  }
  await authStorage.setItem(ACTIVE_KEY, account.email);
}

export async function getActiveLocalAccount(): Promise<LocalAccount | null> {
  const email = await authStorage.getItem(ACTIVE_KEY);
  if (!email) return null;
  return findLocalAccount(email);
}

/**
 * A local session token. The rest of the app reads `sub` from the payload, so
 * the token keeps the same three-part shape as a server JWT.
 */
export function localSessionToken(account: LocalAccount): string {
  const payload = base64Url(JSON.stringify({ sub: account.id, email: account.email }));
  return `local.${payload}.local`;
}

export function isLocalToken(token: string | null): boolean {
  return Boolean(token && token.startsWith('local.'));
}

function base64Url(value: string): string {
  if (typeof btoa === 'function') {
    return btoa(value).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  const globalBuffer = (globalThis as { Buffer?: { from: (input: string, enc: string) => { toString: (enc: string) => string } } }).Buffer;
  if (globalBuffer) {
    return globalBuffer
      .from(value, 'utf8')
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
  }
  return value;
}

/** Profile shape the app expects from `users.me`. */
export function localProfile(account: LocalAccount) {
  return {
    id: account.id,
    username: account.username,
    display_name: account.display_name,
    email: account.email,
    avatar_url: null,
    bio: account.role === 'admin' ? 'Local admin test account.' : 'Local test account.',
    is_minor: false,
    account_status: 'active' as const,
    profile_visibility: 'public' as const,
    sensitive_content_opt_in: false,
    guardian_consent_status: 'not_required' as const,
    is_local: true,
    role: account.role,
    created_at: account.created_at,
  };
}
