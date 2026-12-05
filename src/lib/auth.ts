import { neon } from './neon';

type SessionAuth = {
  revokeSessions?: () => Promise<{ error?: { message?: string } | null } | undefined>;
};

type PasswordAuth = {
  changePassword?: (input: {
    currentPassword?: string;
    newPassword: string;
    revokeOtherSessions?: boolean;
  }) => Promise<{ error?: { message?: string } | null } | undefined>;
  resetPassword?: (input: {
    token: string;
    newPassword: string;
  }) => Promise<{ error?: { message?: string } | null } | undefined>;
};

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message) return error.message;
  if (error && typeof error === 'object' && 'message' in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === 'string' && message) return message;
  }
  return fallback;
}

function passwordAuth(): PasswordAuth {
  if (!neon) throw new Error('Connect a Neon project in .env to manage passwords.');
  return neon.auth.getBetterAuthInstance() as unknown as PasswordAuth;
}

export async function changePassword(currentPassword: string, newPassword: string): Promise<void> {
  const auth = passwordAuth();
  if (!auth.changePassword) throw new Error('Password changes are not available in this build.');
  const result = await auth.changePassword({ currentPassword, newPassword, revokeOtherSessions: true });
  if (result?.error) throw new Error(errorMessage(result.error, 'Could not update your password.'));
}

export async function revokeAllSessions(): Promise<void> {
  if (!neon) throw new Error('Connect a Neon project in .env to manage sessions.');
  const auth = neon.auth.getBetterAuthInstance() as unknown as SessionAuth;
  if (!auth.revokeSessions) throw new Error('Session management is not available in this build.');
  const result = await auth.revokeSessions();
  if (result?.error) throw new Error(errorMessage(result.error, 'Could not end your other sessions.'));
}

export async function resetPassword(token: string, newPassword: string): Promise<void> {
  const auth = passwordAuth();
  if (!auth.resetPassword) throw new Error('Password resets are not available in this build.');
  const result = await auth.resetPassword({ token, newPassword });
  if (result?.error) throw new Error(errorMessage(result.error, 'Could not reset your password.'));
}

export function isInvalidCredentials(error: unknown): boolean {
  const message = errorMessage(error, '').toLowerCase();
  return message.includes('invalid_credentials') || message.includes('invalid email or password');
}
