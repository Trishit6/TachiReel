/**
 * Username rules shared by the sign-up form and suggestion UI.
 *
 * The server (`convex/lib/usernames.ts`) repeats the format and reserved list
 * because Convex functions are bundled separately; keep the two in sync.
 */

/** Lowercase, 3-30 chars, letters/numbers/dots/underscores, no edge separators. */
export const USERNAME_PATTERN = /^[a-z0-9](?:[a-z0-9._]{1,28}[a-z0-9])$/;

export const RESERVED_USERNAMES = new Set([
  'admin',
  'administrator',
  'api',
  'auth',
  'create',
  'discover',
  'guardian',
  'help',
  'home',
  'inbox',
  'login',
  'me',
  'moderator',
  'official',
  'profile',
  'reelyx',
  'root',
  'settings',
  'signup',
  'staff',
  'support',
  'system',
  'tachireel',
  'you',
]);

/** Display/canonical form: trimmed and lowercased. */
export function normalizeUsername(value: string): string {
  return value.trim().toLowerCase();
}

export function isValidUsername(value: string): boolean {
  return USERNAME_PATTERN.test(normalizeUsername(value));
}

export function isReservedUsername(value: string): boolean {
  return RESERVED_USERNAMES.has(normalizeUsername(value));
}

/** Human-readable problem for a username, or null when it is usable. */
export function usernameProblem(value: string): string | null {
  const normalized = normalizeUsername(value);
  if (!normalized) return 'Choose a username so people can find you.';
  if (!USERNAME_PATTERN.test(normalized)) {
    return 'Usernames are 3–30 characters using letters, numbers, dots or underscores.';
  }
  if (RESERVED_USERNAMES.has(normalized)) {
    return 'That username is reserved. Try another one.';
  }
  return null;
}

function cleanNamePart(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

/**
 * Builds 4-6 username candidates from a real name. `seed` changes the variants
 * so the refresh button produces a different set without losing the user's name.
 */
export function generateUsernameSuggestions(fullName: string, seed = 0): string[] {
  const words = fullName
    .trim()
    .split(/\s+/)
    .map(cleanNamePart)
    .filter(Boolean);
  if (words.length === 0) return [];

  const first = words[0];
  const last = words.length > 1 ? words[words.length - 1] : '';
  const base = `${first}${last}`.slice(0, 28) || first.slice(0, 28);
  const lastInitial = last ? last[0] : (first[1] ?? 'x');
  const separators = ['.', '_', ''];
  const separator = separators[seed % separators.length];
  const suffix = String(10 + (seed % 90)).slice(0, 2);

  const candidates = [
    `${first}${last}`,
    last ? `${first}${separator}${lastInitial}` : `${first}${suffix}`,
    last ? `${first}_${last}` : `${first}.${suffix}`,
    `its.${first}`,
    `${first}.dev`,
    `${base}${suffix}`,
    `${first}.${last}`,
    `${first}${last}${suffix}`,
  ];

  const seen = new Set<string>();
  const suggestions: string[] = [];
  for (const candidate of candidates) {
    const normalized = normalizeUsername(candidate);
    if (normalized.length < 3 || normalized.length > 30) continue;
    if (!USERNAME_PATTERN.test(normalized)) continue;
    if (RESERVED_USERNAMES.has(normalized)) continue;
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    suggestions.push(normalized);
    if (suggestions.length === 6) break;
  }

  // A single very short name can leave fewer than four candidates; pad it.
  for (let index = 1; suggestions.length < 4 && index <= 20; index += 1) {
    const candidate = `${first}${String(seed + index).padStart(2, '0')}`.slice(0, 30);
    if (candidate.length >= 3 && USERNAME_PATTERN.test(candidate) && !RESERVED_USERNAMES.has(candidate) && !seen.has(candidate)) {
      seen.add(candidate);
      suggestions.push(candidate);
    }
  }

  return suggestions;
}
