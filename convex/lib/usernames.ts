/**
 * Canonical backend username rules. The client mirrors these in
 * `src/lib/username.ts`; keep both copies in sync.
 */

/** Lowercase, 3-30 chars, letters/numbers/dots/underscores, no edge separators. */
export const USERNAME_PATTERN = /^[a-z0-9](?:[a-z0-9._]{1,28}[a-z0-9])$/;

export const RESERVED_USERNAMES = new Set([
  "admin",
  "administrator",
  "api",
  "auth",
  "create",
  "discover",
  "guardian",
  "help",
  "home",
  "inbox",
  "login",
  "me",
  "moderator",
  "official",
  "profile",
  "reelyx",
  "root",
  "settings",
  "signup",
  "staff",
  "support",
  "system",
  "tachireel",
  "you",
]);

export function normalizeUsername(value: string): string {
  return value.trim().toLowerCase();
}
