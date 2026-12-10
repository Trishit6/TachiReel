export type PublicEnv = {
  /** Convex deployment the React client connects to. */
  convexUrl: string | null;
  /** Convex HTTP Actions origin (webhooks, custom HTTP routes). */
  convexSiteUrl: string | null;
  /** Deployed web origin used for share links, deep links and SEO. */
  appUrl: string;
  muxPlaybackDomain: string | null;
  /** Clerk publishable key for authentication. */
  clerkPublishableKey: string | null;
};

function read(name: string): string | null {
  const value = process.env[name]?.trim();
  return value ? value : null;
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
}

export function getPublicEnv(): PublicEnv {
  const convexUrl = read('EXPO_PUBLIC_CONVEX_URL');
  const convexSiteUrl = read('EXPO_PUBLIC_CONVEX_SITE_URL');
  const appUrl = read('EXPO_PUBLIC_APP_URL') ?? 'http://localhost:8081';
  const muxPlaybackDomain = read('EXPO_PUBLIC_MUX_PLAYBACK_DOMAIN');
  const clerkPublishableKey = read('EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY');

  // Never throw for missing optional integrations; the app has explicit fallback modes.
  // But fail loudly for malformed values to avoid confusing runtime failures.
  for (const [name, value] of [
    ['EXPO_PUBLIC_CONVEX_URL', convexUrl],
    ['EXPO_PUBLIC_CONVEX_SITE_URL', convexSiteUrl],
    ['EXPO_PUBLIC_APP_URL', read('EXPO_PUBLIC_APP_URL')],
  ] as const) {
    if (value && !isHttpUrl(value)) {
      throw new Error(`${name} must be a valid http(s) URL.`);
    }
  }

  return { convexUrl, convexSiteUrl, appUrl: appUrl.replace(/\/+$/, ''), muxPlaybackDomain, clerkPublishableKey };
}

export function getMissingProductionEnv(): string[] {
  const env = getPublicEnv();
  const missing: string[] = [];
  if (!env.convexUrl) missing.push('EXPO_PUBLIC_CONVEX_URL');
  if (!env.convexSiteUrl) missing.push('EXPO_PUBLIC_CONVEX_SITE_URL');
  if (!read('EXPO_PUBLIC_APP_URL')) missing.push('EXPO_PUBLIC_APP_URL');
  return missing;
}
