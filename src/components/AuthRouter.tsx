import { useEffect, useRef, type PropsWithChildren } from 'react';
import { usePathname, useRouter, type Href } from 'expo-router';
import { useAuth } from '@clerk/expo';
import { useConvexAuth } from 'convex/react';
import { ActivityIndicator, Text, View } from 'react-native';
import { ClayButton } from './ui';
import { useSession } from '../lib/session';
import { resolveAuthRoute } from '../lib/auth-routing';
import { useTheme } from '../theme/theme';
import { useHydrated } from '../hooks/useHydrated';

export function AuthRouter({ children }: PropsWithChildren) {
  const { isSignedIn, isLoaded } = useAuth();
  const { isLoading: convexLoading, isAuthenticated: convexAuthenticated } = useConvexAuth();
  const { loading: profileLoading, profile, signOut } = useSession();
  const pathname = usePathname();
  const router = useRouter();
  const { colors, type } = useTheme();
  const hydrated = useHydrated();
  const invalidSessionSignOut = useRef(false);

  const decision = resolveAuthRoute({
    pathname,
    clerkLoaded: isLoaded,
    clerkSignedIn: isSignedIn === true,
    convexLoading,
    convexAuthenticated,
    profileLoading,
    accountStatus: profile?.account_status ?? null,
  });
  const invalidConvexSession =
    isLoaded && isSignedIn === true && !convexLoading && !convexAuthenticated;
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

  useEffect(() => {
    if (!invalidConvexSession) {
      invalidSessionSignOut.current = false;
      return;
    }
    if (invalidSessionSignOut.current) return;
    invalidSessionSignOut.current = true;
    void signOut().catch(() => undefined);
  }, [invalidConvexSession, signOut]);

  // The static export always renders this spinner for auth-dependent routes
  // (Clerk is unavailable while the HTML is generated). Keep the first client
  // render identical, then let hydration resolve the real route, otherwise
  // React reports #418. Public article pages render on both sides, so they
  // keep their static HTML.
  if (
    (!hydrated && decision.kind !== 'render') ||
    decision.kind === 'loading' ||
    decision.kind === 'redirect'
  ) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.background }}>
        <ActivityIndicator color={colors.accent} />
      </View>
    );
  }

  if (decision.kind === 'invalid-session') {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, backgroundColor: colors.background }}>
        <Text style={[type.h3, { color: colors.ink, textAlign: 'center' }]}>Your session could not be verified</Text>
        <Text style={[type.body, { color: colors.muted, textAlign: 'center', marginTop: 8, maxWidth: 420 }]}>
          Protected data is unavailable until your Clerk session is accepted by Convex. Sign out, then sign in again.
        </Text>
        <ClayButton
          label="Sign out"
          variant="secondary"
          style={{ marginTop: 16 }}
          onPress={() => void signOut().catch(() => undefined)}
        />
      </View>
    );
  }
  return children;
}
