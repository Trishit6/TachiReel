import { createContext, useCallback, useContext, useEffect, useMemo, useState, type PropsWithChildren } from 'react';
import { useRouter } from 'expo-router';
import { useConvexAuth, useQuery } from 'convex/react';
import { useAuth, useClerk, useUser } from '@clerk/expo';
import { useToast } from '../components/ui';
import { api } from './convex';
import { clerkIdentityKey } from './auth-routing';
import { clearLikeStates } from './like-store';
import { clearSignedUrlCache } from './media';
import { unregisterCurrentPushToken } from './push-token';

export type Profile = {
  id: string;
  username: string;
  display_name: string;
  email: string | null;
  avatar_url: string | null;
  bio: string;
  is_minor: boolean;
  account_status: 'pending_guardian' | 'active' | 'suspended' | 'deactivated' | 'banned';
  profile_visibility: 'public' | 'followers' | 'private';
  sensitive_content_opt_in: boolean;
  show_activity_status?: boolean;
  guardian_consent_status: 'required' | 'pending' | 'verified' | 'rejected' | 'not_required';
  created_at?: string;
};

type SessionValue = {
  loading: boolean;
  userId: string | null;
  email: string | null;
  profile: Profile | null;
  /** Kept for UI labels; the Convex build has no preview session. */
  isDemo: boolean;
  refresh: () => Promise<void>;
  signOut: () => Promise<void>;
};

const SessionContext = createContext<SessionValue | null>(null);

/**
 * Session state is Clerk's session plus the TachiReel profile row it resolves
 * to. Both are reactive: signing in or out, or completing the profile updates
 * every consumer without a manual refresh.
 */
export function SessionProvider({ children }: PropsWithChildren) {
  const router = useRouter();
  const { isLoaded, isSignedIn } = useAuth();
  const { isLoading: convexAuthLoading, isAuthenticated: convexAuthenticated } = useConvexAuth();
  const { signOut: clerkSignOut } = useClerk();
  const { user } = useUser();
  const toast = useToast();
  const [signingOut, setSigningOut] = useState(false);
  const identityKey = clerkIdentityKey(isLoaded, user?.id ?? null);
  const me = useQuery(
    api.users.me,
    isSignedIn === true && convexAuthenticated && !signingOut ? {} : 'skip',
  );

  const profile =
    isSignedIn === true && convexAuthenticated && !convexAuthLoading && !signingOut
      ? ((me ?? null) as Profile | null)
      : null;
  const loading =
    signingOut ||
    !isLoaded ||
    (isSignedIn === true &&
      (convexAuthLoading || (convexAuthenticated && me === undefined)));

  useEffect(() => {
    clearLikeStates();
  }, [identityKey, signingOut]);

  const signOut = useCallback(async () => {
    setSigningOut(true);
    try {
      // Remove this device before Clerk clears the session; afterwards the
      // Convex mutation would no longer be authorized.
      await unregisterCurrentPushToken();
      clearSignedUrlCache();
      await clerkSignOut();
    } catch (error) {
      setSigningOut(false);
      // Never report success for a failed sign-out. Convex queries are
      // auth-scoped and stop returning data as soon as Clerk clears the token.
      toast.show('Could not sign out. Please try again.', 'error');
      throw error;
    }
    toast.show('You have been signed out.', 'success');
    router.replace('/');
  }, [clerkSignOut, router, toast]);

  const refresh = useCallback(async () => undefined, []);

  const value = useMemo<SessionValue>(
    () => ({
      loading,
      userId: profile?.id ?? null,
      email: user?.primaryEmailAddress?.emailAddress ?? profile?.email ?? null,
      profile,
      isDemo: false,
      refresh,
      signOut,
    }),
    [loading, profile, user, refresh, signOut],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionValue {
  const context = useContext(SessionContext);
  if (!context) throw new Error('useSession must be inside SessionProvider');
  return context;
}
