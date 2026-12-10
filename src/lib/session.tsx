import { createContext, useCallback, useContext, useMemo, type PropsWithChildren } from 'react';
import { useRouter } from 'expo-router';
import { useQuery } from 'convex/react';
import { useAuth, useClerk, useUser } from '@clerk/expo';
import { api } from './convex';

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
  const { signOut: clerkSignOut } = useClerk();
  const { user } = useUser();
  const me = useQuery(api.users.me, isSignedIn ? {} : 'skip');

  const profile = (me ?? null) as Profile | null;
  const loading = !isLoaded || (Boolean(isSignedIn) && me === undefined);

  const signOut = useCallback(async () => {
    await clerkSignOut();
    router.replace('/');
  }, [clerkSignOut, router]);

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
