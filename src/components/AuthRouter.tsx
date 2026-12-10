import { useEffect, type PropsWithChildren } from 'react';
import { usePathname, useRouter, type Href } from 'expo-router';
import { useAuth } from '@clerk/expo';
import { useSession } from '../lib/session';

/**
 * Central route protection.
 *
 * - Guests may only see the landing page, auth, password reset, guardian
 *   consent links and the admin area (which has its own gate).
 * - Signed-in users are pushed away from guest-only auth screens.
 * - Accounts that still need guardian approval are kept on that flow.
 *
 * Screens keep their own loading states; this router only redirects once the
 * Clerk session and Convex profile have resolved, so no flash of a protected
 * page happens while a stored session is restoring.
 */
export function AuthRouter({ children }: PropsWithChildren) {
  const { isSignedIn, isLoaded } = useAuth();
  const { loading, profile } = useSession();
  const pathname = usePathname();
  const router = useRouter();

  useEffect(() => {
    if (!isLoaded || loading) return;
    if (pathname.startsWith('/admin')) return;

    const isPublic =
      pathname === '/' ||
      pathname === '/auth' ||
      pathname === '/reset-password' ||
      pathname.startsWith('/guardian-consent') ||
      pathname.startsWith('/support/articles');

    if (!isSignedIn) {
      if (!isPublic) {
        router.replace({ pathname: '/auth', params: { next: pathname } } as Href);
      }
      return;
    }

    if (!profile) {
      // Half-finished registration: the auth screen owns the recovery form.
      if (pathname !== '/auth') router.replace('/auth');
      return;
    }

    if (profile.account_status === 'pending_guardian') {
      if (pathname !== '/guardian-pending' && !pathname.startsWith('/guardian-consent')) {
        router.replace('/guardian-pending');
      }
      return;
    }

    if (pathname === '/auth' || pathname === '/reset-password' || pathname === '/guardian-pending') {
      if (profile.account_status === 'active') router.replace('/(tabs)/home');
      else if (
        profile.account_status === 'deactivated' ||
        profile.account_status === 'banned' ||
        profile.account_status === 'suspended'
      ) {
        router.replace('/(tabs)/settings');
      }
    }
  }, [isLoaded, isSignedIn, loading, profile, pathname, router]);

  return children;
}
