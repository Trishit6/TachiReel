# Production readiness

## Deployment model

- **Web:** Expo Router static export (`npx expo export --platform web`) served
  from Vercel's `dist/` output.
- **Mobile:** Expo CNG builds; use the EAS profiles in `eas.json`.
- **Authentication:** Clerk Expo. Configure the Clerk JWT template named
  `convex` and set `CLERK_JWT_ISSUER_DOMAIN` on the Convex deployment.
- **Backend and database:** Convex functions and schema.
- **Media:** Backblaze B2 object storage (private bucket). Every read goes
  through the `/media` HTTP action, which proxies a short-lived signed GET.
- **Email:** Resend from trusted Convex server functions.

## Public app configuration

Set these public values in local builds, Vercel, and EAS as appropriate:

- `EXPO_PUBLIC_CONVEX_URL`
- `EXPO_PUBLIC_CONVEX_SITE_URL`
- `EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY`
- `EXPO_PUBLIC_APP_URL`

These are embedded in web/native bundles and must never contain secrets.
Configure `RESEND_API_KEY`, Clerk's issuer domain, and the B2 settings
(`B2_KEY_ID`, `B2_APPLICATION_KEY`, `B2_BUCKET_NAME`, `B2_REGION`, optional
`B2_ENDPOINT`) as Convex environment variables. The B2 bucket must stay private.

Without the Convex and Clerk public values the app uses Preview mode and cannot
persist account data. Check a release configuration with `npm run check:env`.

## Media constraints

Profile pictures are limited to 5 MiB, support attachments to 10 MiB, and post
and Reelyx uploads to 50 MiB. Upload requests have a two-minute timeout. Object
keys are never used as authorization and direct bucket URLs are never returned:
avatars are public through `/media`, and private content requires the
authenticated HTTP action. Legacy rows may still hold a Convex storage id; the
read path resolves them, but new uploads are B2 only.

## Verification

Before release, run:

```bash
npm run typecheck
npm run lint
npm test
npx expo-doctor
npx expo export --platform web
npx eas-cli build -p android --profile production-apk
```

Do not claim a live profile upload or device keyboard verification unless that
workflow was exercised against the configured Convex deployment and device.
