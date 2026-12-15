import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type PropsWithChildren } from 'react';
import { useRouter } from 'expo-router';
import { useToast } from '../components/ui';
import { backend, clearSession, hydrateSession, useAuthState } from './backend';
import { getActiveLocalAccount, localProfile } from './local-accounts';
import { signOutAccount } from './auth';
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
  /** Set when the account could not be loaded, so screens never spin forever. */
  profileError: string | null;
  isDemo: boolean;
  refresh: () => Promise<void>;
  signOut: () => Promise<void>;
};

const SessionContext = createContext<SessionValue | null>(null);

/**
 * Session state is the JWT stored on the device plus the profile the backend
 * returns for it. Signing in or out updates every consumer reactively.
 */
export function SessionProvider({ children }: PropsWithChildren) {
  const router = useRouter();
  const toast = useToast();
  const { token, userId, ready } = useAuthState();
  const [loaded, setLoaded] = useState<{ token: string | null; profile: Profile | null; error: string | null }>({
    token: null,
    profile: null,
    error: null,
  });
  const [signingOut, setSigningOut] = useState(false);

  // A profile belongs to the token it was fetched with. Reading a stale value
  // for a new token would leak the previous account's data into the UI.
  const profile = loaded.token === token ? loaded.profile : null;
  const profileError = loaded.token === token ? loaded.error : null;
  const profileLoading = Boolean(token) && loaded.token !== token;
  const setProfile = useCallback(
    (next: Profile | null, error: string | null = null) => setLoaded({ token, profile: next, error }),
    [token],
  );

  useEffect(() => {
    void hydrateSession();
  }, []);

  const loadProfile = useCallback(async () => {
    if (!token) return;
    if (!backend) {
      // A device account has no backend to ask, so read it from storage.
      return getActiveLocalAccount().then((account) => {
        setProfile(account ? (localProfile(account) as unknown as Profile) : null);
      });
    }
    const client = backend;
    return client
      .query({ __name: 'users.me' }, {})
      .then((me) => {
        if (!me) {
          setProfile(null, 'This account could not be found on the server.');
          return;
        }
        setProfile(me as Profile);
      })
      .catch((error: unknown) => {
        const message = error instanceof Error && error.message
          ? error.message
          : 'Could not load your account from the server.';
        setProfile(null, message);
      });
  }, [token, setProfile]);

  useEffect(() => {
    void loadProfile();
    // `loadProfile` is rebuilt when the token changes, which is the trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  useEffect(() => {
    clearLikeStates();
  }, [userId, signingOut]);

  // The API client clears the token when the server rejects it (expired or
  // signed with an old secret). Tell the user why they are back at sign-in.
  const previousToken = useRef<string | null>(token);
  useEffect(() => {
    const had = previousToken.current;
    previousToken.current = token;
    if (!had || token || signingOut) return;
    setLoaded({ token: null, profile: null, error: null });
    toast.show('Your session has ended. Please sign in again.', 'error');
  }, [token, signingOut, toast]);

  const signOut = useCallback(async () => {
    setSigningOut(true);
    try {
      await unregisterCurrentPushToken();
    } catch {
      // Removing the device token is best effort.
    }
    clearSignedUrlCache();
    await clearSession();
    await signOutAccount().catch(() => undefined);
    setLoaded({ token: null, profile: null, error: null });
    setSigningOut(false);
    toast.show('You have been signed out.', 'success');
    router.replace('/');
  }, [router, toast]);

  const value = useMemo<SessionValue>(
    () => ({
      loading: signingOut || !ready || (Boolean(token) && !profile && profileLoading),
      userId: profile?.id ?? userId ?? null,
      email: profile?.email ?? null,
      profile,
      profileError,
      isDemo: false,
      refresh: loadProfile,
      signOut,
    }),
    [signingOut, ready, token, profile, profileError, userId, profileLoading, loadProfile, signOut],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionValue {
  const context = useContext(SessionContext);
  if (!context) {
    // During SSR or if SessionProvider hasn't rendered yet, return a safe default
    // instead of throwing. The component will re-render when context becomes available.
    return {
      loading: true,
      userId: null,
      email: null,
      profile: null,
      profileError: null,
      isDemo: false,
      refresh: async () => {},
      signOut: async () => {},
    };
  }
  return context;
}
