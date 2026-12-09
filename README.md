# TachiReel

TachiReel is a gentle photo and short-video social app built with Expo SDK 58,
React Native 0.88, Expo Router, Neon, and Neon Object Storage. **Reelyx** is the
immersive short-video feed.

## Stack

- Expo Router routes in `src/app/`
- Shared UI in `src/components/`
- Warm Editorial theme in `src/theme/`
- Neon Data API + Neon Auth helpers in `src/lib/` (`neon.ts`, `media.ts`), with an
  in-memory Preview mode when no backend is configured
- Media presigning Worker (Neon Object Storage) in `workers/media/`
- Server-side support assistant in `functions/tachireel-support-chat/`

## Commands

```bash
npm start          # Expo dev server
npm run web        # browser
npm run ios        # iOS simulator
npm run android    # Android emulator
npm run lint         # expo lint
npm run typecheck    # tsc --noEmit
npm test             # node:test unit tests in tests/
npm run verify:rbac  # local PostgreSQL RBAC assertions
npm run verify:demo   # local PostgreSQL demo seed/RLS/cleanup assertions
npm run seed:demo     # seed the labelled demo dataset (DATABASE_URL)
npm run seed:demo:status  # registry counts for the demo dataset
npm run seed:demo:verify  # integrity checks for the demo dataset
npm run media:demo:upload # generate/upload demo media through the media Worker
npm run apk:sign          # re-sign a built APK with the release key
npm run build:android     # env-check + release build + sign one command
npm run build:android:preview  # same build without a backend (Preview mode, no check)
npm run check:env         # validate the four public URLs before a release build
npm run seed:super-admin  # grant the existing admin@admin.com account its role
npm run deletions:run     # process due account deletion requests (DATABASE_URL)
npm run media:dev         # media signer Worker locally
npm run media:deploy      # deploy the media signer Worker
npx expo export --platform web
```

Use `npx expo install <package>` to add app dependencies.

## Local configuration

Copy `.env.example` to `.env` and set:

- `EXPO_PUBLIC_NEON_URL` — Neon branch URL served over HTTPS, without credentials
- `EXPO_PUBLIC_MEDIA_SIGN_URL` — deployed media signer Worker URL
- `EXPO_PUBLIC_SUPPORT_CHAT_URL` — deployed support function URL
- `EXPO_PUBLIC_APP_URL` for share and guardian links

Without Neon, TachiReel runs in Preview mode. Demo login is
`admin@admin.com` / `password`; the session is in memory and resets on reload.

## Neon

1. Enable the **Data API** for the branch and turn on **Neon Auth** (Managed
   Better Auth).
2. Apply the migrations in order: `neon/schema.sql` → `neon/admin_schema.sql` →
   `neon/admin_rbac_v2.sql` → `neon/features_v3.sql` → `neon/privacy_v4.sql` →
   `neon/privacy_v5.sql` → `neon/perf_v6.sql` → `neon/creator_v7.sql` →
   `neon/follows_v8.sql` → `neon/lifecycle_v9.sql` → `neon/oversight_v10.sql`,
   then optionally `neon/demo_v11.sql` for the demo dataset. Only the "Redesign
   additions" appendix in `schema.sql` is safe to re-apply; the rest is
   fresh-setup only. `features_v3.sql` adds comment replies, hashtag search,
   Reelyx view/share counters, notification read receipts and the community
   overview. `privacy_v4.sql` adds secure public/private follows, follow
   requests, follower removal, private-post RLS protection, and follow
   notifications. `privacy_v5.sql` adds server-enforced blocking, user reports,
   and self-service account deletion with bootstrap/last-Super-Admin guards.
   `lifecycle_v9.sql` adds deactivated/banned account states, temporary
   suspension, posting/commenting/messaging restrictions enforced in RLS,
   deletion requests with a grace period, admin notes, append-only activity
   events, moderation notices, and audit export.
3. Sign up the official `admin@admin.com` account, then run
   `npm run seed:super-admin` with a server-only `DATABASE_URL` to grant its
   Super Admin role. There is no client-side "make admin" path.

See `docs/NEON.md` for the full setup guide: Data API and auth configuration,
migration order, RLS, object storage, support function secrets, and the secure
Super Admin bootstrap.

## Media

`avatars`, `post-media`, and `support-attachments` are three private **Neon
Object Storage** buckets on the database branch. Objects are uploaded through
short-lived presigned PUT URLs and read through presigned GET URLs. Deploy
`workers/media/` (the signer) first; see `docs/NEON.md` for bucket creation and
`neon env pull --service object-storage`.
Native uploads need an ArrayBuffer (`expo-file-system`), never `File`/`Blob`/
`FormData`.

## Support assistant

Deploy `functions/tachireel-support-chat/` with server-only secrets, then set
`EXPO_PUBLIC_SUPPORT_CHAT_URL`. When the assistant is not configured, the app
shows setup guidance and falls back to help articles and FAQs; it never simulates
AI replies.

## Notes

- New posts start in moderation review and only appear in feeds once marked safe.
- Minor safety and guardian consent are enforced in Postgres, not the client.
- Native folders are generated by Expo and should not be edited directly.
- `npm test` runs the `node:test` unit tests in `tests/`. `npm run verify:rbac`
  runs local database/authorization assertions against a throwaway PostgreSQL
  cluster; it never touches a live Neon project.
- Android APK/AAB builds, required env, and install steps are in
  `docs/ANDROID.md` (`eas.json` profiles `production-apk` / `production-aab`).
- The friends-testing demo dataset (seed, verify, cleanup, media) is documented
  in `docs/DEMO-DATA.md`; tester instructions are in `docs/FRIENDS-TESTING.md`.
