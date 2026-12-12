/**
 * Private-media reference helpers.
 *
 * Convex returns authorized non-avatar files as `tachireel-private-media:<key>`
 * so the client must exchange the key for the authenticated `/media` proxy URL.
 * Passing the raw scheme to an `<img>`/`<video>` is never valid: browsers throw
 * `net::ERR_UNKNOWN_URL_SCHEME`. Everything here is pure so it can be unit
 * tested and shared by web and native code.
 */

export const PRIVATE_MEDIA_SCHEME = 'tachireel-private-media:';

export const isPrivateMediaRef = (value: unknown): value is string =>
  typeof value === 'string' && value.startsWith(PRIVATE_MEDIA_SCHEME);

export function isPrivateMediaReference(value: string | null | undefined): boolean {
  return isPrivateMediaRef(value);
}

export function containsPrivateMediaRef(value: unknown): boolean {
  if (isPrivateMediaRef(value)) return true;
  if (Array.isArray(value)) return value.some(containsPrivateMediaRef);
  return (
    typeof value === 'object' &&
    value !== null &&
    'uri' in value &&
    isPrivateMediaRef(value.uri)
  );
}

export function isDisplayableMediaUri(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && !isPrivateMediaRef(value);
}

/** The B2 object key (or legacy storage id) inside a private-media reference. */
export function privateMediaReferenceKey(value: string): string | null {
  if (!isPrivateMediaReference(value)) return null;
  const key = value.slice(PRIVATE_MEDIA_SCHEME.length).trim();
  return key.length > 0 ? key : null;
}

/**
 * Convert an internal private-media reference into a displayable URL.
 *
 * Returns `null` when the site URL or key is missing so callers can render a
 * placeholder instead of a browser-rejected raw scheme. Non-reference values
 * pass through unchanged.
 */
export function resolvePrivateMediaReference(
  value: string | null | undefined,
  siteUrl: string | null | undefined,
): string | null {
  if (!value) return null;
  if (!isPrivateMediaReference(value)) return value;
  const key = privateMediaReferenceKey(value);
  const site = siteUrl?.trim().replace(/\/+$/, '');
  if (!key || !site) return null;
  return `${site}/media?storageId=${encodeURIComponent(key)}`;
}
