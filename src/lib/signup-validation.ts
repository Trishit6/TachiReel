export const MIN_PASSWORD_LENGTH = 8;
export const MAX_PASSWORD_LENGTH = 128;

export type PasswordStrength = {
  score: 0 | 1 | 2 | 3 | 4;
  label: 'Too short' | 'Weak' | 'Fair' | 'Good' | 'Strong';
};

/** Count user-perceived characters rather than UTF-16 code units. */
export function passwordLength(password: string): number {
  return Array.from(password).length;
}

export function passwordLengthError(password: string): string | null {
  const length = passwordLength(password);
  if (length < MIN_PASSWORD_LENGTH) {
    return `Use at least ${MIN_PASSWORD_LENGTH} characters for your password.`;
  }
  if (length > MAX_PASSWORD_LENGTH) {
    return `Use ${MAX_PASSWORD_LENGTH} characters or fewer.`;
  }
  return null;
}

export function passwordMatchError(password: string, confirmation: string): string | null {
  if (!confirmation) return 'Confirm your new password.';
  if (password !== confirmation) return 'The two passwords do not match.';
  return null;
}

export function getPasswordStrength(password: string): PasswordStrength {
  if (passwordLength(password) < MIN_PASSWORD_LENGTH) return { score: 0, label: 'Too short' };

  const characterTypes = [
    /[a-z]/.test(password),
    /[A-Z]/.test(password),
    /\d/.test(password),
    /[^a-zA-Z0-9]/.test(password),
  ].filter(Boolean).length;

  let score: PasswordStrength['score'] = 1;
  if (password.length >= 12) score = 2;
  if (password.length >= 12 && characterTypes >= 3) score = 3;
  if (password.length >= 16 && characterTypes >= 3) score = 4;

  const labels: PasswordStrength['label'][] = ['Too short', 'Weak', 'Fair', 'Good', 'Strong'];
  return { score, label: labels[score] };
}

export function dateToInputValue(date: Date): string {
  const year = String(date.getFullYear()).padStart(4, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function dateFromInputValue(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00`);
  return dateToInputValue(date) === value ? date : null;
}

export function isValidDateOfBirth(value: string, today = new Date()): boolean {
  const date = dateFromInputValue(value);
  return date !== null && dateToInputValue(date) <= dateToInputValue(today);
}

/** A Clerk password failure with its machine-readable code preserved. */
export class PasswordUpdateError extends Error {
  code: string | null;

  constructor(message: string, code: string | null = null) {
    super(message);
    this.name = 'PasswordUpdateError';
    this.code = code;
  }
}

type ClerkLikeError = {
  errors?: { code?: string; longMessage?: string; message?: string }[];
  code?: string;
  longMessage?: string;
  message?: string;
};

function firstClerkError(error: unknown): { code: string | null; message: string | null } {
  if (!error || typeof error !== 'object') return { code: null, message: null };
  const candidate = error as ClerkLikeError;
  const first = candidate.errors?.[0] ?? candidate;
  const message = first.longMessage ?? first.message ?? null;
  return { code: first.code ?? null, message };
}

/**
 * Friendly copy for the Clerk password codes the app can actually receive.
 * Unknown codes keep Clerk's own long message so no detail is lost.
 */
export function mapClerkPasswordError(error: unknown, fallback = 'Could not update your password.'): string {
  const { code, message } = firstClerkError(error);
  switch (code) {
    case 'form_password_length_too_short':
      return `Use at least ${MIN_PASSWORD_LENGTH} characters for your new password.`;
    case 'form_password_too_long':
      return `Use ${MAX_PASSWORD_LENGTH} characters or fewer.`;
    case 'form_password_pwned':
      return 'That password has appeared in a data breach. Choose a different password.';
    case 'form_new_password_matches_current':
      return 'Choose a password different from your current one.';
    case 'form_password_incorrect':
      return 'Your current password is incorrect.';
    case 'form_password_validation_failed':
      return 'That password could not be accepted. Try a longer, less common password.';
    default:
      return message || fallback;
  }
}

export function clerkPasswordErrorCode(error: unknown): string | null {
  return firstClerkError(error).code;
}
