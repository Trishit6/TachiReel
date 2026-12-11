import { getClerkInstance } from '@clerk/expo';
import { clerkPasswordErrorCode, mapClerkPasswordError, PasswordUpdateError } from './signup-validation';

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message) return error.message;
  if (error && typeof error === 'object' && 'message' in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === 'string' && message) return message;
  }
  if (error && typeof error === 'object' && 'errors' in error) {
    const errors = (error as { errors?: { longMessage?: string; message?: string }[] }).errors;
    const first = errors?.[0];
    if (first?.longMessage || first?.message) return first.longMessage ?? first.message ?? fallback;
  }
  return fallback;
}

export async function changePassword(currentPassword: string, newPassword: string): Promise<void> {
  const clerk = getClerkInstance();
  const user = clerk.user;
  if (!user) throw new Error('You are not signed in.');
  try {
    await user.updatePassword({ currentPassword, newPassword, signOutOfOtherSessions: true });
  } catch (error) {
    throw new PasswordUpdateError(
      mapClerkPasswordError(error, 'Could not update your password.'),
      clerkPasswordErrorCode(error),
    );
  }
}

/**
 * Clerk signs out every other session when the password changes
 * (`signOutOfOtherSessions`), so there is nothing extra to revoke here.
 */
export async function revokeAllSessions(): Promise<void> {
  return undefined;
}

/**
 * Email-link resets are handled by Clerk's reset flow on the sign-in screen;
 * this helper is retained for the (now informational) reset-password route.
 */
export async function resetPassword(_token: string, _newPassword: string): Promise<void> {
  throw new Error('Password reset is handled from the sign-in screen. Request a code there.');
}

export function isInvalidCredentials(error: unknown): boolean {
  const message = errorMessage(error, '').toLowerCase();
  return message.includes('invalid') || message.includes('password') && message.includes('incorrect');
}
