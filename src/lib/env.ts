export type PublicEnv = {
  neonUrl: string | null;
  mediaSignUrl: string | null;
  supportChatUrl: string | null;
  appUrl: string;
  muxPlaybackDomain: string | null;
};

function read(name: string): string | null {
  const value = process.env[name]?.trim();
  return value ? value : null;
}

function isHttpsUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
}

export function getPublicEnv(): PublicEnv {
  const neonUrl = read('EXPO_PUBLIC_NEON_URL');
  const mediaSignUrl = read('EXPO_PUBLIC_MEDIA_SIGN_URL');
  const supportChatUrl = read('EXPO_PUBLIC_SUPPORT_CHAT_URL');
  const appUrl = read('EXPO_PUBLIC_APP_URL') ?? 'http://localhost:8081';
  const muxPlaybackDomain = read('EXPO_PUBLIC_MUX_PLAYBACK_DOMAIN');

  // Never throw for missing optional integrations; the app has explicit fallback modes.
  // But fail loudly for malformed values to avoid confusing runtime failures.
  for (const [name, value] of [
    ['EXPO_PUBLIC_NEON_URL', neonUrl],
    ['EXPO_PUBLIC_MEDIA_SIGN_URL', mediaSignUrl],
    ['EXPO_PUBLIC_SUPPORT_CHAT_URL', supportChatUrl],
    ['EXPO_PUBLIC_APP_URL', read('EXPO_PUBLIC_APP_URL')],
  ] as const) {
    if (value && !isHttpsUrl(value)) {
      throw new Error(`${name} must be a valid http(s) URL.`);
    }
  }

  return { neonUrl, mediaSignUrl, supportChatUrl, appUrl: appUrl.replace(/\/+$/, ''), muxPlaybackDomain };
}

export function getMissingProductionEnv(): string[] {
  const env = getPublicEnv();
  const missing: string[] = [];
  if (!env.neonUrl) missing.push('EXPO_PUBLIC_NEON_URL');
  if (!env.mediaSignUrl) missing.push('EXPO_PUBLIC_MEDIA_SIGN_URL');
  if (!env.supportChatUrl) missing.push('EXPO_PUBLIC_SUPPORT_CHAT_URL');
  if (!read('EXPO_PUBLIC_APP_URL')) missing.push('EXPO_PUBLIC_APP_URL');
  return missing;
}
