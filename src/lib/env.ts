export type PublicEnv = {
  /** Base URL of the TachiReel Express backend (apps/backend). */
  apiUrl: string | null;
  /** Deployed web origin used for share links, deep links and SEO. */
  appUrl: string;
  muxPlaybackDomain: string | null;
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
  const apiUrl = read('EXPO_PUBLIC_API_URL');
  const appUrl = read('EXPO_PUBLIC_APP_URL') ?? 'http://localhost:8081';
  const muxPlaybackDomain = read('EXPO_PUBLIC_MUX_PLAYBACK_DOMAIN');

  // Never throw for missing optional integrations; the app has explicit fallback modes.
  // But fail loudly for malformed values to avoid confusing runtime failures.
  for (const [name, value] of [
    ['EXPO_PUBLIC_API_URL', apiUrl],
    ['EXPO_PUBLIC_APP_URL', read('EXPO_PUBLIC_APP_URL')],
  ] as const) {
    if (value && !isHttpUrl(value)) {
      throw new Error(`${name} must be a valid http(s) URL.`);
    }
  }

  return { apiUrl, appUrl: appUrl.replace(/\/+$/, ''), muxPlaybackDomain };
}

export function getMissingProductionEnv(): string[] {
  const env = getPublicEnv();
  const missing: string[] = [];
  if (!env.apiUrl) missing.push('EXPO_PUBLIC_API_URL');
  if (!read('EXPO_PUBLIC_APP_URL')) missing.push('EXPO_PUBLIC_APP_URL');
  return missing;
}
