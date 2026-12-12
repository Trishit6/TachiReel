export type LandingAuthView = 'guest' | 'member';

/**
 * The landing page's auth-dependent copy.
 *
 * Until hydration finishes (and while Clerk is still loading) the view must be
 * the guest markup the static export produced. Only a settled, signed-in
 * session may switch it to the member copy.
 */
export function landingAuthView(
  hydrated: boolean,
  authLoading: boolean,
  isAuthenticated: boolean,
): LandingAuthView {
  return hydrated && !authLoading && isAuthenticated ? 'member' : 'guest';
}
