import { ConvexReactClient } from 'convex/react';
import { api } from '../../convex/_generated/api';

const convexUrl = process.env.EXPO_PUBLIC_CONVEX_URL?.trim();

/** Convex replaces the old Convex backend; absent URL = demo/preview mode. */
export const isConvexConfigured = Boolean(convexUrl);
export const isDemoMode = !isConvexConfigured;

/** The single Convex client. The root layout wires its auth provider. */
export const backend: ConvexReactClient | null = convexUrl
  ? new ConvexReactClient(convexUrl)
  : null;

export type BackendClient = NonNullable<typeof backend>;

export { api };

export function requireBackend(client: BackendClient | null): BackendClient {
  if (!client) throw new Error('Connect a Convex project in .env to use this feature.');
  return client;
}

export function isTeen(dateOfBirth: string, now = new Date()): boolean {
  const birthDate = new Date(`${dateOfBirth}T00:00:00`);
  if (Number.isNaN(birthDate.getTime()) || birthDate > now) return true;

  let age = now.getFullYear() - birthDate.getFullYear();
  const monthDifference = now.getMonth() - birthDate.getMonth();
  if (monthDifference < 0 || (monthDifference === 0 && now.getDate() < birthDate.getDate())) age -= 1;
  return age < 18;
}

export function canViewSensitiveContent(dateOfBirth: string, sensitiveContentReviewed: boolean): boolean {
  return !isTeen(dateOfBirth) && sensitiveContentReviewed;
}
