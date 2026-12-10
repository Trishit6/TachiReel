# Convex integration and current verification

## Architecture

- The Expo app uses Clerk for identity and Convex for application data and file
  storage. `src/app/_layout.tsx` provides `ClerkProvider` and
  `ConvexProviderWithClerk`; `convex/auth.config.ts` validates Clerk JWTs using
  the `convex` application ID.
- The root auth gate waits for Clerk restoration, Convex token verification and
  the current user's profile before selecting guest or signed-in routes.
  Changing Clerk identities remounts the auth-bound subtree and clears
  user-scoped client state.
- Resend is used only from Convex server-side code. Configure `RESEND_API_KEY`
  and `EMAIL_FROM` as Convex environment variables when email delivery is
  needed.
- Uploads use Convex native storage. `src/lib/media.ts` sends bytes to Convex
  upload URLs and stores storage IDs. Private media is delivered through the
  authenticated Convex `/media` HTTP route; the app needs
  `EXPO_PUBLIC_CONVEX_SITE_URL` for this path.
- Convex storage URLs are bearer-accessible. Profile pictures are public; use
  the authenticated media route for private posts, videos and attachments.
- The Expo web output is static. Vercel must build with
  `npx expo export --platform web` and serve `dist/`.

## Runtime configuration

The connected app requires:

- `EXPO_PUBLIC_CONVEX_URL`
- `EXPO_PUBLIC_CONVEX_SITE_URL`
- `EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY`
- `EXPO_PUBLIC_APP_URL` for production links and release validation

Set `CLERK_JWT_ISSUER_DOMAIN` and any required Resend settings in the Convex
deployment environment. Never expose server secrets through `EXPO_PUBLIC_*`.

## Migration boundaries

- New uploads and writes use Convex storage IDs. Existing external-media
  references are tolerated by parts of the schema for compatibility, but no
  automatic migration or fallback for those old files is provided. Re-upload
  or explicitly migrate legacy media before removing those compatibility
  fields.
- The protected-media endpoint depends on Clerk authorization and the Convex
  HTTP origin; it has not been verified against a deployed production app in
  this work.
- A real profile upload/readback, production Convex deployment, push delivery,
  and physical Android keyboard testing still require external credentials or
  devices and have not been claimed as verified.

## Local checks

The latest local checks completed as follows:

| Command | Result |
| --- | --- |
| `npm run typecheck` | Pass |
| `npm run lint` | Pass |
| `npm test` | Pass (28 tests) |
| `npx expo export --platform web` | Pass |
| `npx expo export --platform android` | Pass |
| `npx expo-doctor` | One check fails: Expo SDK package versions are behind the SDK 58 recommendations |

`npx convex codegen` regenerates API types; it is not a substitute for an
intentional deployment or a live upload test.
