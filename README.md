# TachiReel

TachiReel is a React Native social app built with Expo SDK 58 and Expo Router.
**Reelyx** is its immersive short-video feed.

## Stack

- **Client:** React Native, Expo Router, TypeScript, Clerk Expo authentication.
- **Backend and database:** Convex, with Clerk identity verified in Convex
  functions.
- **Media:** Backblaze B2 object storage for avatars, posts, Reelyx video,
  thumbnails and support attachments. Convex stores metadata and ownership;
  private objects are delivered through the authenticated Convex `/media`
  action, which proxies short-lived signed B2 URLs.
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

The client asks a Convex action for a short-lived presigned PUT, uploads directly
to a private Backblaze B2 bucket, then asks the action to verify the object with
a HEAD request before a post or profile can reference it. Convex keeps an
owner-bound `media_uploads` row for every file. The B2 application key never
reaches the client. Profile pictures are limited to 5 MiB; support attachments
to 10 MiB; post and Reelyx media to 50 MiB. Uploads use a two-minute timeout, and
the application intentionally caps large media rather than claiming unlimited
video support.

Objects are never exposed by their key. Reads go through the `/media` action,
which rechecks the caller's Clerk identity, visibility, ownership, staff
permission, and block state, then proxies a one-minute signed B2 GET. Public
profile pictures are the only unauthenticated media.

The bucket must stay private and allow browser CORS for `PUT` from the web app
origin so presigned uploads work; native uploads do not need CORS. Set
`B2_KEY_ID`, `B2_APPLICATION_KEY`, `B2_BUCKET_NAME`, `B2_REGION` (and optionally
`B2_ENDPOINT`) only on the Convex deployment.

A post becomes visible to its chosen audience as soon as its media upload is
verified; staff can flag it later. Teen account privacy is enforced by Convex,
not only by the client. Never loosen backend authorization to work around a
missing configuration.

## Vercel

Build the static site with `npx expo export --platform web`; Vercel should serve
the generated `dist/` directory and preserve Expo assets. Configure the public
environment values above in the Vercel project. Do not edit or commit `dist/`.

Android build and installation guidance is in `docs/ANDROID.md`. The project
uses `node:test` tests under `tests/`.
