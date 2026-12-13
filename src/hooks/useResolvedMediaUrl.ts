import { useEffect, useState } from 'react';
import { useAuth } from '../lib/backend';
import { isPrivateMediaUrl, resolveMediaReference } from '../lib/media';

/**
 * A displayable source for a stored media value.
 *
 * `null` means "not ready yet" (or not allowed): render a placeholder instead
 * of the raw value. The raw `tachireel-private-media:` scheme is always
 * exchanged for the `/media?storageId=...` proxy URL first, so a leaked
 * reference can never reach the browser.
 */
export type ResolvedMediaSource = {
  uri: string;
  headers?: Record<string, string>;
} | null;

export function useResolvedMediaUrl(uri: string | null | undefined): ResolvedMediaSource {
  const { getToken, isLoaded, isSignedIn, sessionId } = useAuth();
  const normalized = uri ? resolveMediaReference(uri) : null;
  const [authorized, setAuthorized] = useState<{
    uri: string;
    sessionId: string;
    token: string;
  } | null>(null);

  useEffect(() => {
    let active = true;
    if (!normalized || !isPrivateMediaUrl(normalized) || !isLoaded || !isSignedIn || !sessionId) return;

    void getToken({ template: 'convex' })
      .then((token) => {
        if (active && token) setAuthorized({ uri: normalized, sessionId, token });
      })
      .catch((error: unknown) => {
        console.error('Could not authorize private media image.', error);
      });

    return () => {
      active = false;
    };
  }, [getToken, isLoaded, isSignedIn, normalized, sessionId]);

  if (!normalized) return null;
  if (!isPrivateMediaUrl(normalized)) return { uri: normalized };
  if (!isLoaded || !isSignedIn || !sessionId) return null;
  if (authorized?.uri !== normalized || authorized.sessionId !== sessionId) return null;
  return { uri: normalized, headers: { Authorization: `Bearer ${authorized.token}` } };
}
