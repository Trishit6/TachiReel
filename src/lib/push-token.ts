import { api, backend } from './backend';

/**
 * The Expo push token registered by the current install. Kept outside React so
 * sign-out can remove the device from the account before Clerk clears the
 * session (after that the Convex mutation is no longer authorized).
 */
let currentToken: string | null = null;

export function setCurrentPushToken(token: string | null): void {
  currentToken = token;
}

export function getCurrentPushToken(): string | null {
  return currentToken;
}

export async function unregisterCurrentPushToken(): Promise<void> {
  const token = currentToken;
  currentToken = null;
  if (!token || !backend) return;
  try {
    await backend.mutation(api.pushTokens.removePushToken, { token });
  } catch {
    // Best-effort: a failed cleanup must never block signing out.
  }
}
