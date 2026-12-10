# TachiReel

TachiReel is a React Native social app built with Expo SDK 58 and Expo Router.
**Reelyx** is its immersive short-video feed.

## Stack

- **Client:** React Native, Expo Router, TypeScript, Clerk Expo authentication.
- **Backend and database:** Convex, with Clerk identity verified in Convex
  functions.
- **Media:** Convex native file storage. New uploads use authenticated,
  owner-bound storage IDs; private posts and support attachments are delivered
  through the authenticated Convex `/media` HTTP action.
- **Email:** Resend from trusted Convex server functions. Its API key belongs in
  Convex environment variables, never in the app.
- **Web deployment:** static Expo export served by Vercel.

## Development

```bash
npm install
npm start
npm run web
npm run android
npm run lint
npm run typecheck
npm test
npx expo-doctor
npx expo export --platform web
```

Use `npx expo install <package>` to add app dependencies. Run `npx convex dev`
to select a development deployment and publish Convex function/schema changes.

## Configuration

Copy `.env.example` to `.env.local` and set:

- `EXPO_PUBLIC_CONVEX_URL`
- `EXPO_PUBLIC_CONVEX_SITE_URL` (required for authenticated private-media delivery)
- `EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY`
- `EXPO_PUBLIC_APP_URL`

Configure Clerk's JWT template named `convex` and set its issuer on the Convex
deployment. Keep `RESEND_API_KEY` and other server secrets in Convex environment
variables. Without the public Convex and Clerk settings, the app uses Preview
mode and cannot save real account data.

## Media and privacy

The client requests a short-lived URL using Convex's native storage API, uploads
the file, and registers the returned storage ID through an authenticated
mutation. Profile pictures are limited to 5 MiB; post and Reelyx media are
limited to 50 MiB. Convex upload requests have a two-minute timeout, and the
application intentionally caps large media rather than claiming unlimited video
support.

Convex storage URLs are bearer-accessible. The app only returns them directly
for public profile pictures. Private posts and support files are delivered by
the authenticated `/media` action, which rechecks the caller's Clerk identity,
visibility, ownership, staff permission, and block state.

Posts remain hidden until moderation marks them safe. Teen account privacy is
enforced by Convex, not only by the client. Never loosen backend authorization
to work around a missing configuration.

## Vercel

Build the static site with `npx expo export --platform web`; Vercel should serve
the generated `dist/` directory and preserve Expo assets. Configure the public
environment values above in the Vercel project. Do not edit or commit `dist/`.

Android build and installation guidance is in `docs/ANDROID.md`. The project
uses `node:test` tests under `tests/`.
