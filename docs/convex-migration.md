# Convex integration and current verification

## Architecture

- The Expo app uses Clerk for identity, Convex for application data, and
  Backblaze B2 for object storage. `src/app/_layout.tsx` provides `ClerkProvider` and
  `ConvexProviderWithClerk`; `convex/auth.config.ts` validates Clerk JWTs using
  the `convex` application ID.
- The root auth gate waits for Clerk restoration, Convex token verification and
  the current user's profile before selecting guest or signed-in routes.
  Changing Clerk identities remounts the auth-bound subtree and clears
  user-scoped client state.
- Resend is used only from Convex server-side code. Configure `RESEND_API_KEY`
  and `EMAIL_FROM` as Convex environment variables when email delivery is
  needed.
- Uploads use Backblaze B2. `convex/b2.ts` issues a presigned PUT, the client
  sends bytes directly to the private bucket, and `confirmUpload` verifies the
  object with HEAD. Convex stores an owner-bound `media_uploads` row with the
  object key, bucket, content type and size.
- Reads are proxied by the `/media` HTTP route. It repeats authorization and
  returns a short-lived signed B2 GET. Profile pictures are the only public
  objects; posts, videos and support attachments require a signed-in viewer.
  The app needs `EXPO_PUBLIC_CONVEX_SITE_URL` for this path.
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

- New uploads and writes use Backblaze B2 object keys
  (`<bucket>/<user>/<id>.<ext>`). Rows written before the migration may still
  hold a Convex storage id; the read paths resolve those legacy values, but no
  new Convex storage objects are created. Re-upload legacy media before
  removing the compatibility branches.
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
| `npm run lint` | Pass (one pre-existing warning in `src/components/ui.tsx`) |
| `npm test` | Pass (37 tests) |
| `npx expo export --platform web` | Pass |
| `npx convex dev --once` | Pass (dev deployment accepted the schema and functions) |
| `npx expo-doctor` | One check fails: Expo SDK package versions are behind the SDK 58 recommendations |

`npx convex codegen` regenerates API types; it is not a substitute for an
intentional deployment or a live upload test.
