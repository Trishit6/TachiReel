import test from 'node:test';
import assert from 'node:assert/strict';
import { clerkIdentityKey, resolveAuthRoute, type AuthRouteInput } from '../src/lib/auth-routing.ts';

function route(overrides: Partial<AuthRouteInput> = {}): AuthRouteInput {
  return {
    pathname: '/',
    clerkLoaded: true,
    clerkSignedIn: false,
    convexLoading: false,
    convexAuthenticated: false,
    profileLoading: false,
    accountStatus: null,
    ...overrides,
  };
}

test('waits for Clerk session restoration before selecting a layout', () => {
  assert.deepEqual(
    resolveAuthRoute(route({ clerkLoaded: false, clerkSignedIn: true, accountStatus: 'active' })),
    { kind: 'loading' },
  );
  assert.deepEqual(resolveAuthRoute(route()), { kind: 'render' });
});

test('guests can use guest routes but protected links are redirected', () => {
  assert.deepEqual(resolveAuthRoute(route({ pathname: '/(tabs)/inbox' })), {
    kind: 'redirect',
    pathname: '/auth',
    preserveNext: true,
  });
  assert.deepEqual(resolveAuthRoute(route({ pathname: '/support/articles/privacy' })), { kind: 'render' });
  assert.deepEqual(resolveAuthRoute(route({ pathname: '/admin/login' })), { kind: 'render' });
  assert.deepEqual(resolveAuthRoute(route({ pathname: '/admin/users' })), {
    kind: 'redirect',
    pathname: '/admin/login',
  });
});

test('signed-in users wait for Convex identity and profile restoration', () => {
  const signedIn = {
    clerkSignedIn: true,
    convexAuthenticated: true,
    accountStatus: 'active' as const,
  };
  assert.deepEqual(resolveAuthRoute(route({ pathname: '/(tabs)/inbox', ...signedIn, convexLoading: true })), {
    kind: 'loading',
  });
  assert.deepEqual(resolveAuthRoute(route({ pathname: '/(tabs)/inbox', ...signedIn, profileLoading: true })), {
    kind: 'loading',
  });
  assert.deepEqual(resolveAuthRoute(route({ pathname: '/(tabs)/inbox', ...signedIn })), { kind: 'render' });
  assert.deepEqual(resolveAuthRoute(route({ pathname: '/auth', ...signedIn })), {
    kind: 'redirect',
    pathname: '/(tabs)/home',
  });
  assert.deepEqual(resolveAuthRoute(route({ pathname: '/admin/users', ...signedIn })), { kind: 'render' });
});

test('logout and expired sessions cannot render protected routes even with stale Convex auth', () => {
  assert.deepEqual(
    resolveAuthRoute(route({ pathname: '/(tabs)/inbox', clerkSignedIn: false, convexAuthenticated: true })),
    { kind: 'loading' },
  );
  assert.deepEqual(
    resolveAuthRoute(route({ pathname: '/(tabs)/inbox', clerkSignedIn: false, convexAuthenticated: false })),
    { kind: 'redirect', pathname: '/auth', preserveNext: true },
  );
  assert.deepEqual(
    resolveAuthRoute(route({ pathname: '/(tabs)/inbox', clerkSignedIn: true, convexAuthenticated: false })),
    { kind: 'invalid-session' },
  );
});

test('account switches remount Convex state and block stale profile data during revalidation', () => {
  assert.notEqual(clerkIdentityKey(true, 'clerk-user-a'), clerkIdentityKey(true, 'clerk-user-b'));
  assert.notEqual(clerkIdentityKey(true, 'clerk-user-a'), clerkIdentityKey(true, null));
  assert.deepEqual(
    resolveAuthRoute(
      route({
        pathname: '/(tabs)/inbox',
        clerkSignedIn: true,
        convexLoading: true,
        convexAuthenticated: false,
        profileLoading: true,
        accountStatus: 'active',
      }),
    ),
    { kind: 'loading' },
  );
});

test('supports profile recovery and guardian routing without leaking the app layout', () => {
  const authOnly = {
    clerkSignedIn: true,
    convexAuthenticated: true,
    accountStatus: null,
  };
  assert.deepEqual(resolveAuthRoute(route({ pathname: '/auth', ...authOnly })), { kind: 'render' });
  assert.deepEqual(resolveAuthRoute(route({ pathname: '/(tabs)/home', ...authOnly })), {
    kind: 'redirect',
    pathname: '/auth',
  });
  assert.deepEqual(
    resolveAuthRoute(
      route({
        pathname: '/(tabs)/home',
        clerkSignedIn: true,
        convexAuthenticated: true,
        accountStatus: 'pending_guardian',
      }),
    ),
    { kind: 'redirect', pathname: '/guardian-pending' },
  );
});
