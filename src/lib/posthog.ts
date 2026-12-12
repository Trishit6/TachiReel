import PostHog from 'posthog-react-native';

// Expo inlines EXPO_PUBLIC_* values at build time, so each must be read as a literal
// `process.env.NAME` access. A missing token never breaks the app: PostHog is simply
// not constructed (never built with a placeholder token).
const projectToken = process.env.EXPO_PUBLIC_POSTHOG_PROJECT_TOKEN?.trim() || undefined;
const host = process.env.EXPO_PUBLIC_POSTHOG_HOST?.trim() || undefined;

if (!projectToken && __DEV__) {
  console.error(
    'EXPO_PUBLIC_POSTHOG_PROJECT_TOKEN variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once EXPO_PUBLIC_POSTHOG_PROJECT_TOKEN is configured',
  );
}

/**
 * The single PostHog client, or null when EXPO_PUBLIC_POSTHOG_PROJECT_TOKEN is unset.
 * Inside components use `usePostHog()`; outside React import `posthog` from here.
 * Always call it optionally (`posthog?.capture(...)`).
 */
export const posthog: PostHog | null = projectToken
  ? new PostHog(projectToken, {
      host,
      captureAppLifecycleEvents: true,
    })
  : null;

if (posthog && __DEV__) {
  posthog.debug(true);
}
