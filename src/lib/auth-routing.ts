export type AccountStatus =
  | 'pending_guardian'
  | 'active'
  | 'suspended'
  | 'deactivated'
  | 'banned';

export type AuthRouteInput = {
  pathname: string;
  clerkLoaded: boolean;
  clerkSignedIn: boolean;
  convexLoading: boolean;
  convexAuthenticated: boolean;
  profileLoading: boolean;
  accountStatus: AccountStatus | null;
};

export type AuthRouteDecision =
  | { kind: 'render' }
  | { kind: 'loading' }
  | { kind: 'invalid-session' }
  | { kind: 'redirect'; pathname: '/auth' | '/admin/login' | '/guardian-pending' | '/(tabs)/home' | '/(tabs)/settings'; preserveNext?: boolean };

export function clerkIdentityKey(isLoaded: boolean, userId: string | null): string {
  if (!isLoaded) return 'clerk-loading';
  return userId ? `clerk-user:${userId}` : 'clerk-signed-out';
}

export function resolveAuthRoute(input: AuthRouteInput): AuthRouteDecision {
  const { pathname, clerkLoaded, clerkSignedIn, convexLoading, convexAuthenticated, profileLoading, accountStatus } = input;

  if (pathname.startsWith('/support/articles')) return { kind: 'render' };
  const adminRoute = pathname.startsWith('/admin');
  const adminLogin = pathname === '/admin/login';

  if (!clerkLoaded) return { kind: 'loading' };

  if (!clerkSignedIn) {
    if (convexLoading || convexAuthenticated) return { kind: 'loading' };
    if (adminRoute) {
      return adminLogin ? { kind: 'render' } : { kind: 'redirect', pathname: '/admin/login' };
    }
    const guestRoute =
      pathname === '/' ||
      pathname === '/auth' ||
      pathname === '/reset-password' ||
      pathname.startsWith('/guardian-consent');
    return guestRoute ? { kind: 'render' } : { kind: 'redirect', pathname: '/auth', preserveNext: true };
  }

  if (convexLoading) return { kind: 'loading' };
  if (!convexAuthenticated) return { kind: 'invalid-session' };
  if (profileLoading) return { kind: 'loading' };

  if (!accountStatus) {
    return pathname === '/auth'
      ? { kind: 'render' }
      : { kind: 'redirect', pathname: '/auth' };
  }

  if (accountStatus === 'pending_guardian') {
    return pathname === '/guardian-pending' || pathname.startsWith('/guardian-consent')
      ? { kind: 'render' }
      : { kind: 'redirect', pathname: '/guardian-pending' };
  }

  if (adminRoute) return { kind: 'render' };

  if (
    pathname === '/' ||
    pathname === '/auth' ||
    pathname === '/reset-password' ||
    pathname === '/guardian-pending'
  ) {
    return accountStatus === 'active'
      ? { kind: 'redirect', pathname: '/(tabs)/home' }
      : { kind: 'redirect', pathname: '/(tabs)/settings' };
  }

  return { kind: 'render' };
}
