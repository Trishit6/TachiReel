/**
 * Installs the global `crypto` subset the auth stack needs on Hermes.
 *
 * Import this module for its side effect before anything that imports
 * `@neon/neon-js` (see `src/lib/neon.ts`), and as the first import of the root
 * layout. On web `window.crypto` already exists, so this is a no-op there.
 */

import * as Crypto from 'expo-crypto';
import { installWebCrypto } from './web-crypto';

// expo-crypto caps a single request at 1024 bytes, while Web Crypto allows
// 65536, so chip larger requests into chunks.
function getRandomBytes(byteCount: number): Uint8Array {
  const bytes = new Uint8Array(byteCount);
  for (let offset = 0; offset < byteCount; offset += 1024) {
    const chunk = Crypto.getRandomBytes(Math.min(1024, byteCount - offset));
    bytes.set(chunk, offset);
  }
  return bytes;
}

installWebCrypto(globalThis, getRandomBytes);
