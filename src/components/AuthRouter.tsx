import { useEffect, type PropsWithChildren } from 'react';
import { usePathname, useRouter, type Href } from 'expo-router';
import { ActivityIndicator, View } from 'react-native';
import { useSession } from '../lib/session';
import { useAuthState } from '../lib/backend';
import { resolveAuthRoute } from '../lib/auth-routing';
import { useTheme } from '../theme/theme';
import { useHydrated } from '../hooks/useHydrated';

export function AuthRouter({ children }: PropsWithChildren) {
  const { ready, token } = useAuthState();
  const { loading: profileLoading, profile } = useSession();
  const pathname = usePathname();
  const router = useRouter();
  const { colors } = useTheme();
  const hydrated = useHydrated();

  const decision = resolveAuthRoute({
    pathname,
    clerkLoaded: ready,
    clerkSignedIn: Boolean(token),
    convexLoading: false,
    convexAuthenticated: Boolean(token),
    profileLoading,
    accountStatus: profile?.account_status ?? null,
  });
  const redirectPath = decision.kind === 'redirect' ? decision.pathname : null;
  const preserveNext = decision.kind === 'redirect' && decision.preserveNext === true;

  useEffect(() => {
    if (!redirectPath) return;
    if (preserveNext) {
      router.replace({ pathname: redirectPath, params: { next: pathname } } as Href);
      return;
    }
    router.replace(redirectPath);
  }, [pathname, preserveNext, redirectPath, router]);

  // The static export renders this spinner for auth-dependent routes, then the
  // client resolves the real route after hydration.
  if (
    (!hydrated && decision.kind !== 'render') ||
    decision.kind === 'loading' ||
    decision.kind === 'redirect' ||
    decision.kind === 'invalid-session'
  ) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.background }}>
        <ActivityIndicator color={colors.accent} />
      </View>
    );
  }

  return children;
}
