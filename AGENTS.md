# AGENTS.md

## Project

`TachiReel` (package `tachireel`) is an Expo SDK 58 / React Native 0.88 social
app with a minor-safety onboarding flow and a staff admin workspace. The
entrypoint is `expo-router/entry`; all routes live in `src/app/` (root layout:
`src/app/_layout.tsx`, which wires Theme/Session/Toast providers and a headerless
`Stack`). `App.tsx` and `index.ts` are unused template leftovers — do not add
code there.

**Current backend: Convex** (`dev:colorful-bear-5`) with `@convex-dev/auth`
username-password sign-in and Convex file storage. Neon/PostgREST/Supabase are
removed from `src/`; the Neon-era sections below are historical. Migration
status and remaining gaps: `docs/CONVEX-MIGRATION.md`.

## Commands

Package manager is npm (`package-lock.json`; no bun.lock). Run `npm install`
first on a fresh clone.

```bash
npm start                        # Expo dev server (frees stale Metro port 8081 first)
npm run web                      # dev server, browser
npm run ios                      # iOS simulator
npm run android                  # Android emulator
npm run lint                     # expo lint
npm run typecheck                # tsc --noEmit (covers app + server/)
npm test                         # node:test unit tests in tests/
npm run verify:rbac              # throwaway local PostgreSQL RBAC + feature assertions
npm run verify:demo              # throwaway local PostgreSQL demo seed/RLS/cleanup assertions
npm run seed:super-admin         # server-side admin@admin.com role bootstrap
npm run seed:demo                # seed the labelled demo dataset (DATABASE_URL)
npm run seed:demo:status         # registry counts for the demo dataset
npm run seed:demo:verify         # demo dataset integrity checks
npm run media:demo:upload        # generate/upload demo media through the media Worker
npm run apk:sign                 # re-sign a built APK with the release key
npm run build:android            # env-check + release build + sign one command
npm run build:android:preview    # same build without a backend (Preview mode, no check)
npm run check:env                # validate the four public URLs before a release build
npm run deletions:run            # process due account deletion requests (DATABASE_URL)
npm run media:dev                # media signer Worker locally
npm run media:deploy             # deploy the media signer Worker
npm run media:verify-jwt         # local Worker JWT verification against the branch JWKS
npm run support:verify-jwt       # local support-function JWT verification (also probes deployed)
npx expo install <package>       # add deps; never npm install directly
npx expo-doctor                  # dependency/config health check
npx expo export --platform web   # static web export into dist/
npx eas-cli build -p android --profile production-apk   # APK (see docs/ANDROID.md)
```

Run `npm run lint`, `npm run typecheck`, and `npm test` before declaring work
done. `npm test` is `node --experimental-strip-types --test tests/*.test.ts`
(`tests/env.test.ts`, `playback.test.ts`, `routes.test.ts`); the tests import
pure `.ts` modules with explicit extensions and need no bundler. `jest` is in
`package.json` but unused — do not add a jest config. `tests/` is excluded from
`tsconfig.json`, so `typecheck` does not cover it.

`start`/`web`/`ios`/`android` run `scripts/free-dev-port.mjs` first; it stops
only a stale Expo/Metro process from this repo on port 8081 (override with
`EXPO_DEV_PORT`). Restart with `npx expo start --clear` if Metro cannot resolve
a newly installed module.

`tsconfig.json` excludes `tests/`, `functions/`, `workers/`, and `neon/`. The
Deno support function is checked against Deno APIs (`Deno.serve`, `Deno.env`,
`https://esm.sh/...`), not Node. The media Worker is a Cloudflare Worker
(`export default { fetch }`). SQL in `neon/` and `drizzle/` is not typechecked.

Expo SDK APIs change between releases. Before using an Expo/React Native API,
check the SDK 58 docs at `https://docs.expo.dev/versions/v58.0.0/` or the index at
`https://docs.expo.dev/llms.txt`; don't answer from memory. EAS build profiles
live in `eas.json` (see `docs/ANDROID.md`); the toolchain is not a local
dependency — use `npx eas-cli`.

## Architecture

- `src/app/` — Expo Router routes. `(tabs)/_layout.tsx` wraps a `Slot` in the
  custom `AppShell`, not a Tabs navigator. `reels.tsx` is only a legacy redirect
  to `reelyx.tsx`; the short-video feed is **Reelyx** (use "Reelyx", not "reel/reels").
- `src/app/admin/` — staff workspace gated by `AdminProvider` → `AdminGate` →
  `AdminShell`; admin UI lives in `src/components/admin/`. Modules include the
  dashboard, users, posts, Reelyx, comments, reports, tickets, notifications,
  community management, analytics, administrators, roles, security center, audit,
  settings and profile. Admin data is never available in Preview mode.
- `+html.tsx` and `+not-found.tsx` are **reserved Expo Router web filenames**.
  Keep the `+` prefix.
- `src/components/` — shared UI (`ui.tsx` primitives incl. `PressableScale`,
  `AppShell`, `PostCard`, `ProfileView`, `ChatWindow`, `ReelyxCommentsSheet`).
- `src/theme/theme.tsx` — `ThemeProvider` and `useTheme()` tokens; palette values
  are in `src/theme/colors.ts`. Body type is **Plus Jakarta Sans**; display type
  is **Bricolage Grotesque**. Web fonts are declared as preloaded WOFF2
  `@font-face` rules in `src/app/+html.tsx`; native loads TTFs via `useFonts` in
  the root layout. Do not add runtime `useFonts` on web (duplicate `@font-face`
  rules trigger Chrome font fallback).
- `src/lib/` — data/logic helpers: `neon`, `env` (`getPublicEnv` validates the
  `EXPO_PUBLIC_*` URLs), `media`, `posts`, `reelyx`, `messages`, `admin`,
  `creator`, `moderation`, `lifecycle`, `support`, `support-content`, `upload`,
  `search`, `share`, `site`/`seo`, `speech`, `format`, `storage`, `auth`,
  `session.tsx`, `routes` (`ROUTES`/`reelyxHref`/`profileHref`), `likes` +
  `like-store` + `use-like-action`, `playback` + `playback-prefs`, `like-sound`
  (`expo-audio`), `a11y`, `demo-data`, `demo-session`.
- Responsive web is a first-class target: sidebar at >=820px, mobile bottom nav
  below, and Reelyx becomes immersive on mobile. Verify both narrow and desktop
  layouts for UI changes. All browser-global code (`window`, `document`,
  `navigator`, `URL`, `Blob`) in shared files is guarded by
  `Platform.OS === 'web'`/`typeof` checks — keep that pattern for Android.
- Web output is `static` (`app.json`). Routes export `generateMetadata`; dynamic
  routes also export `generateStaticParams` (list real params for static pages,
  return `[]` for client-only routes). `src/lib/site.ts` is the single source for
  `SITE_ORIGIN` (from `EXPO_PUBLIC_APP_URL`, default `http://localhost:8081`).
  `public/sitemap.xml`, `robots.txt`, and `llms.txt` are hand-maintained and use
  the local origin.
- Typed routes are enabled (`experiments.typedRoutes`); `.expo/types` is generated
  by `expo start`.
- `neon/` — migrations for the shipped client backend, in apply order:
  `schema.sql` (fresh setup only), `admin_schema.sql` (additive),
  `admin_rbac_v2.sql`, `features_v3.sql`, `privacy_v4.sql`, `privacy_v5.sql`,
  `perf_v6.sql` (playback settings + indexes), `creator_v7.sql` (drafts,
  scheduling, collections, playlists, pins), `follows_v8.sql` (privacy-aware
  follower lists), `lifecycle_v9.sql` (deactivated/banned/suspended, deletion
  requests, admin notes, notices, audit export), `oversight_v10.sql`
  (follow-request queue, media-audit permission), `demo_v11.sql` (optional demo
  dataset registry for `scripts/seed-demo.mjs`). `neon/tests/*_local.sql` back
  `npm run verify:rbac`, which applies only through `v5` then `v9`/`v10`, not
  `v6`/`v7`/`v8`. `scripts/verify-demo-local.mjs` applies every migration
  including `demo_v11.sql`.
- `server/` — a separate Hono API (Drizzle ORM, self-hosted Better Auth, zod,
  Postgres `background_jobs`, SSE at `/api/stream`). **The Expo client does not
  call it** — there is no `EXPO_PUBLIC_API_URL` consumer in `src/`; the app still
  uses the Neon Data API. Treat `server/` and `drizzle/0000_init.sql` as a new
  backend in progress, not the shipped path.
- `drizzle/` + `drizzle.config.ts` — Drizzle schema/migration tooling for
  `server/db/schema.ts` (typechecked); `neon/` remains the app's SQL.
- `workers/media/` — Cloudflare Worker that presigns Neon Object Storage
  uploads/downloads and deletes, verifying Neon Auth JWTs.
- `functions/tachireel-support-chat/` — Deno support assistant; verifies the
  caller's Neon Auth JWT, owns chat storage, and needs server-only secrets.
- `scripts/` — Node migration/ops scripts (`seed-super-admin.mjs`,
  `process-due-deletions.mjs`, `verify-rbac-local.mjs`, `verify-demo-local.mjs`,
  `seed-demo.mjs`, `upload-demo-media.mjs`, `sign-apk.mjs`,
  `build-android-apk.mjs`, `check-public-env.mjs`, `free-dev-port.mjs`) plus
  `tsx` scripts (`bootstrap-super-admin.ts`, `migrate-supabase-to-neon.ts`,
  `verify-neon-schema.ts`). `nginx/tachireel.conf` is a reference reverse proxy.
- Android/APK builds use CNG + EAS profiles in `eas.json`; identity is
  `android.package` `com.tachireel.app` in `app.json`. See `docs/ANDROID.md`.

## Backend and auth

- Authentication is Clerk (`@clerk/expo` + `ConvexProviderWithClerk`); Convex
  functions read the Clerk JWT via `ctx.auth.getUserIdentity()`. Media storage is
  Cloudflare R2, presigned server-side in Convex (`convex/lib/r2.ts`); mail is
  Resend (`convex/email.ts`). The Convex deployment URL is required at runtime
  (`EXPO_PUBLIC_CONVEX_URL`); when it is unset the app boots in Preview mode.
- Better Auth keeps its session in cookies; React Native has no cookie jar, so
  `src/lib/neon.ts` persists cookies in SecureStore via a custom fetch.
- Without Neon, demo login is `admin@admin.com` / `password`. The demo session is
  in-memory (reload returns to login), gated on `isDemoMode = !isNeonConfigured`,
  and never activates when Neon is configured. Demo mode never grants admin access.
- Local preferences use SecureStore on native and `localStorage` on web via
  `src/lib/storage.ts`; Neon Auth cookie persistence also uses SecureStore. Do
  not import `expo-secure-store` directly in screens/components — it breaks web.
- `neon/schema.sql` is the full fresh-setup schema (`create table`,
  `create policy`), not idempotent; only the "Redesign additions" appendix is
  safe to re-apply to an existing database.
- Public accounts are followed immediately; private accounts create a pending
  `follows` row. Use `follow_user`, `unfollow_user`, `cancel_follow_request`,
  `get_follow_state`, `get_my_follow_requests`, `get_my_followers`,
  `respond_to_follow_request`, `remove_follower`, and `set_my_privacy`. Do not
  write `follows` or `profiles.profile_visibility` directly from the client.
  Private posts, Reelyx and media are protected by RLS, not just conditional UI.
- `neon/admin_schema.sql` is a separate **additive, idempotent** migration;
  apply it after `schema.sql`. Re-applying it after v2 intentionally fails;
  re-apply `admin_rbac_v2.sql` instead. Then apply the idempotent
  `neon/features_v3.sql` for comment replies, hashtag search, Reelyx
  views/shares, notification read receipts and the community overview, followed
  by `neon/privacy_v4.sql` for secure public/private follows and follow requests.
- Profiles reference `neon_auth.user(id)`. Signup calls the
  `public.create_profile(...)` RPC (security definer) after Neon Auth creates the
  account; it validates DOB/username and derives `is_minor`, consent, and
  visibility. There is no client-side insert into `profiles`.
- Bootstrap the first `super_admin` only with `npm run seed:super-admin` after
  signing up `admin@admin.com`. It needs a server-only `DATABASE_URL`, creates no
  users, sets no passwords, and is deliberately not a client-side path. The UI
  permission matrix in `src/lib/admin.ts` must stay in sync with
  `private.admin_permissions_for_role()`; every admin RPC rechecks permissions in
  Postgres.
- Password changes run through Clerk (`user.updatePassword`); resets use Clerk's
  emailed code flow on the sign-in screen. `src/lib/auth.ts` keeps
  `changePassword`/`revokeAllSessions` for settings.
- `functions/tachireel-support-chat/` is a Deno function, deployed separately,
  and requires `DATABASE_URL`, `NEON_AUTH_JWKS_URL`, and server-only
  `SUPPORT_AI_API_KEY` (optional `SUPPORT_AI_MODEL`); never use `EXPO_PUBLIC_*`
  for them. Missing config shows setup guidance plus article/FAQ fallback, never
  simulated AI replies.
- Env: `.env.example` defines the client vars `EXPO_PUBLIC_NEON_URL`,
  `EXPO_PUBLIC_MEDIA_SIGN_URL`, `EXPO_PUBLIC_SUPPORT_CHAT_URL`,
  `EXPO_PUBLIC_APP_URL`, the unused `EXPO_PUBLIC_MUX_PLAYBACK_DOMAIN`, and
  `EXPO_PUBLIC_API_URL` (for the not-yet-wired `server/`; no consumer in `src/`).
  Server-only: `DATABASE_URL`, `DIRECT_URL`, `APP_URL`, `BETTER_AUTH_SECRET`,
  `BETTER_AUTH_URL`, `SMTP_*`, `S3_*`, `SUPPORT_AI_*`, `SUPER_ADMIN_*`, `PORT`,
  `ALLOWED_ORIGINS`, `JOB_POLL_MS`, `SSE_HEARTBEAT_MS`. Never put secrets in
  `EXPO_PUBLIC_*`; Expo embeds them in web bundles and native binaries.

## Gotchas

- **Posts are invisible until reviewed.** New posts default to
  `sensitive_review_status = 'pending'`, but RLS only exposes `'safe'` posts. A
  newly created post will not appear in feeds until a moderation/service-role step
  flips it. Don't "fix" this by loosening RLS.
- **Private media needs signed URLs.** `avatars`, `post-media`, and
  `support-attachments` are three private Neon Object Storage buckets. Use
  `createSignedUrl(s)`, never public URLs. `post-media` reads are allowed only
  for posts marked `'safe'`.
- **Native uploads need ArrayBuffer.** S3 rejects `File`/`Blob`/`FormData` on
  native: `src/lib/media.ts` uses `new File(uri).arrayBuffer()` from
  `expo-file-system` (lazy import so web is unaffected), always passes
  `contentType`, and callers delete the uploaded object if the `posts` insert
  fails.
- **Minor safety is enforced in Postgres.** `create_profile` derives `is_minor`
  from the verified signup DOB (missing/invalid DOB rejects signup), and
  `protect_profile_safety_fields` blocks client updates to DOB, `is_minor`,
  consent, or account status. Change those only through the RPCs.
- **Guardian consent is possession-based.** `request_guardian_consent` (minor),
  `get_guardian_consent` (anonymous), and `respond_to_guardian_consent`
  (anonymous/authenticated) issue a 7-day bearer link. The minor can see the
  token, so it is not identity-verified.
- **RLS recursion:** never subquery `conversation_members` in its own policy
  (Postgres `42P17`). Use `private.is_conversation_member(...)`.
- **Inbox depends on RPCs.** `get_my_conversations` must exist or Inbox errors.
  New threads use `start_conversation` with the `peer_profile_id` parameter;
  `src/lib/messages.ts` is aligned with the SQL signature.
- **Admin roles are server-side.** Never trust a client flag or
  `ROLE_PERMISSIONS` alone; RPCs enforce access. Preview/demo mode must stay
  locked out of `/admin`.
- **Web style arrays:** when composing style arrays for
  `PressableScale`/`ClayCard`, flatten with `.filter(Boolean)`. Hermes Web throws
  `TypeError: Failed to set an indexed property [0] on 'CSSStyleDeclaration'`
  when a style array contains `null`/`undefined` entries.
- **Hermes has no `crypto` global.** `@neon/auth` calls `crypto.randomUUID()`
  while its module is being imported and `better-auth` calls
  `crypto.getRandomValues()` during sign-in, so without a polyfill every
  Android/iOS launch dies with `ReferenceError: Property 'crypto' doesn't
  exist`. `src/lib/web-crypto-polyfill.ts` installs both with expo-crypto's
  native CSPRNG; keep it imported first in `src/lib/neon.ts` and
  `src/app/_layout.tsx`. `crypto.subtle` is deliberately not polyfilled (the
  credential flow does not use it, and libraries check for it first).
- **Native folders are generated.** `ios/` and `android/` are gitignored (CNG);
  configure via `app.json`/config plugins, never by editing them. Expo Go only has
  bundled native modules, so native-code deps need a development build.
- **Web Metro cache:** after installing packages, an HTTP 500 "Unable to resolve
  module" usually means restart with `npx expo start --clear`; Metro does not pick
  up packages installed while it is running.
- `app.json` scheme is `looply`, while the in-app brand is `TachiReel` — relevant
  for deep links and Neon Auth trusted origins.
- `dist/` is generated web output and is gitignored. Do not edit `dist/`.

## Reference

- `README.md` and `docs/NEON.md` cover setup/deploy commands.
- `docs/ANDROID.md` covers Android/APK/AAB builds, required env, and install.
- `docs/DEMO-DATA.md` covers the demo dataset (seed/verify/cleanup/media);
  `docs/FRIENDS-TESTING.md` is the tester-facing install and checklist guide.
- `workers/media/README.md` covers media presigning.
- `functions/tachireel-support-chat/README.md` covers the support assistant.
- `knowledge.md` has the full route-by-route and schema notes; this file
  condenses them. Trust the code and config over either file.

<!-- BEGIN:convex-agent-rules -->

## This is NOT the Convex you know

<!-- prettier-ignore -->
This version of Convex may differ from your training data: APIs, conventions and
recommended components may all have changed. Before writing any Convex code,
read `node_modules/convex/docs/what-to-use-when.md` first, then the relevant
guide in `node_modules/convex/docs/`. They match the installed version.

`node_modules/convex/docs/index.md` lists every page.

`npx convex dev` adds this block back if it's removed, so commit it with your
work.

<!-- To turn this off, run npx convex ai-files disable. -->
<!-- END:convex-agent-rules -->
