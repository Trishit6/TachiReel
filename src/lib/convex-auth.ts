type ConvexTokenOptions = { template?: string; skipCache?: boolean };
type GetClerkToken = (options: ConvexTokenOptions) => Promise<string | null>;
type VerifyConvexAuth = () => Promise<unknown>;

const delay = () => new Promise((resolve) => setTimeout(resolve, 250));

/** Wait until the active Clerk session token is accepted by the Convex deployment. */
export async function waitForConvexAuth(
  getToken: GetClerkToken,
  verifyAuth: VerifyConvexAuth,
): Promise<void> {
  let lastError: unknown = null;
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      const token = await getToken({ template: 'convex', skipCache: attempt % 5 === 0 });
      if (!token) throw new Error('Clerk did not return a Convex session token yet.');
    } catch (tokenError) {
      lastError = tokenError;
      const message = tokenError instanceof Error ? tokenError.message : '';
      if (/template|not enabled|unauthorized|forbidden/i.test(message) && attempt >= 2) {
        throw new Error(
          "Your sign-in is not connected to the app backend. The Clerk instance needs a JWT template named 'convex' for this app.",
          { cause: tokenError },
        );
      }
      await delay();
      continue;
    }

    try {
      await verifyAuth();
      return;
    } catch (error) {
      lastError = error;
      await delay();
    }
  }

  const detail = lastError instanceof Error ? lastError.message : '';
  throw new Error(
    /UNAUTHENTICATED/i.test(detail)
      ? "We couldn't confirm your sign-in with the app backend. Make sure the Clerk instance has a JWT template named 'convex', then sign in again."
      : `Your session did not finish starting: ${detail || 'please try again.'}`,
    { cause: lastError },
  );
}
