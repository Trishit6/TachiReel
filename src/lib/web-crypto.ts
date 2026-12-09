/**
 * React Native's Hermes runtime has no global `crypto` object, but the auth
 * libraries this app bundles assume one:
 *
 * - `@neon/auth` runs `crypto.randomUUID()` while it is being imported, so a
 *   missing global crashes the app at launch with
 *   `ReferenceError: Property 'crypto' doesn't exist`.
 * - `better-auth` calls `crypto.getRandomValues()` while signing in.
 *
 * This module installs exactly those two members. It is deliberately pure (the
 * random source is injected) so it can be unit tested without a native runtime.
 *
 * `crypto.subtle` is intentionally not polyfilled: the email/password flow does
 * not use it, the library checks for its presence before using it, and there is
 * no JS crypto implementation in this project to back it.
 */

export type RandomBytes = (byteCount: number) => Uint8Array;

type CryptoLike = {
  getRandomValues?: <T extends ArrayBufferView>(array: T) => T;
  randomUUID?: () => string;
};

/** `crypto` is typed `unknown` so a DOM `Crypto` instance can be passed in. */
type CryptoHost = { crypto?: unknown };

/** Web Crypto rejects requests larger than 65536 bytes. */
export const MAX_RANDOM_BYTES = 65_536;

/** RFC 4122 version 4 UUID from a 16-byte random source. */
export function randomUUIDFrom(randomBytes: RandomBytes): string {
  const bytes = randomBytes(16);
  if (!(bytes instanceof Uint8Array) || bytes.length !== 16) {
    throw new TypeError('random source must return 16 bytes');
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40; // version 4
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // variant 10xx
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20, 32),
  ].join('-');
}

function getRandomValuesWith(randomBytes: RandomBytes) {
  return <T extends ArrayBufferView>(array: T): T => {
    if (!ArrayBuffer.isView(array) || array instanceof DataView) {
      throw new TypeError('crypto.getRandomValues expects an integer typed array');
    }
    const view = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
    if (view.length > MAX_RANDOM_BYTES) {
      throw new RangeError(`crypto.getRandomValues cannot request more than ${MAX_RANDOM_BYTES} bytes`);
    }
    const source = randomBytes(view.length);
    if (!(source instanceof Uint8Array) || source.length !== view.length) {
      throw new TypeError('random source returned the wrong number of bytes');
    }
    view.set(source);
    return array;
  };
}

function defineIfMissing(target: object, name: string, value: unknown): boolean {
  const record = target as Record<string, unknown>;
  if (typeof record[name] !== 'undefined') return true;
  try {
    Object.defineProperty(target, name, { value, configurable: true, writable: true, enumerable: false });
    return true;
  } catch {
    return false;
  }
}

/**
 * Ensures `target.crypto.getRandomValues` and `target.crypto.randomUUID` exist.
 *
 * An existing host `Crypto` object (browsers, Node) is extended instead of
 * replaced so members we do not implement — notably `subtle` — keep working.
 */
export function installWebCrypto(target: CryptoHost, randomBytes: RandomBytes): void {
  const getRandomValues = getRandomValuesWith(randomBytes);
  const randomUUID = () => randomUUIDFrom(randomBytes);
  const existing = target.crypto as CryptoLike | undefined;

  if (existing && typeof existing === 'object') {
    const filledRandom =
      typeof existing.getRandomValues === 'function' || defineIfMissing(existing, 'getRandomValues', getRandomValues);
    const filledUUID = typeof existing.randomUUID === 'function' || defineIfMissing(existing, 'randomUUID', randomUUID);
    if (filledRandom && filledUUID) return;
  }

  Object.defineProperty(target, 'crypto', {
    value: { getRandomValues, randomUUID },
    configurable: true,
    writable: true,
    enumerable: false,
  });
}
