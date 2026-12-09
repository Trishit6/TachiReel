# Project knowledge

## What this is

`TachiReel` (package `tachireel`) is an Expo SDK 58 / React Native 0.88 social
app with a minor-safety onboarding flow, a public marketing landing page, a help
center, creator tools, and a staff admin workspace. The entrypoint is
`expo-router/entry`; all routes live in `src/app/`. The short-video feed is
**Reelyx** (`reels.tsx` is only a legacy redirect). Web is a first-class target:
static export with SEO metadata and a responsive shell (sidebar at >=820px,
mobile bottom nav below).

`App.tsx` and `index.ts` are unused template leftovers — do not add code there.

### Two backends, one wired to the app

- **Shipped client path:** the app in `src/lib/` talks to the **Neon Data API +
  Neon Auth** through `@neon/neon-js/supabase` (`src/lib/neon.ts`, base URL
  `EXPO_PUBLIC_NEON_URL`), with **Neon Object Storage** presigned by `workers/media/`.
  SQL for this path is the `neon/*.sql` migration set, applied with
  `npm run db:migrate`. `docs/NEON.md` and `docs/PRODUCTION_READINESS.md`
  describe it.
- **New self-hosted backend (in progress):** `server/` is a Hono API with
  Drizzle ORM, self-hosted Better Auth, zod validation, SSE (`/api/stream`) and
  Postgres-backed `background_jobs`. Its schema is `server/db/schema.ts` +
  `drizzle/0000_init.sql`. **The Expo client does not call it yet** — there is no
  `EXPO_PUBLIC_API_URL` consumer in `src/`. Treat it as partial work:
  `docs/NEON_MIGRATION.md` is a tooling-and-procedure guide, not a record of a
  completed migration. `db:migrate` applies the `neon/` set, not `drizzle/`.

`tsconfig.json` includes `server/`, so `npm run typecheck` covers the new API.

## Commands

Package manager is npm (`package-lock.json`; no bun.lock). A fresh clone has no
`node_modules`, so run `npm install` first. Android/APK builds use CNG + EAS
profiles in `eas.json`; the EAS toolchain is not a local dependency — use
`npx eas-cli`.

```bash
npm install                        # install deps
npm start                          # Expo dev server (frees port 8081 first)
npm run web                        # dev server, browser
npm run ios                        # iOS simulator
npm run android                    # Android emulator
npm run lint                       # expo lint
npm run typecheck                  # tsc --noEmit (app + server/)
npm test                           # node:test unit tests in tests/
npm run db:migrate                 # apply pending neon/ migrations (DIRECT_URL)
npm run db:migrate:status          # show applied / pending migrations
npm run verify:rbac                # throwaway local PostgreSQL RBAC + feature assertions
npm run verify:demo                # throwaway local PostgreSQL demo seed/RLS/cleanup assertions
npm run seed:super-admin           # server-side admin@admin.com role bootstrap
npm run seed:demo                  # seed the labelled demo dataset (DATABASE_URL)
npm run seed:demo:status           # registry counts for the demo dataset
npm run seed:demo:verify           # demo dataset integrity checks
npm run seed:demo:cleanup          # dry-run cleanup of the demo dataset
npm run media:demo:upload          # generate/upload demo media through the media Worker
npm run media:dev                  # media signer Worker locally (wrangler)
npm run media:deploy               # deploy the media signer Worker
npm run media:verify-jwt           # local Worker JWT verification against the branch JWKS
npm run support:verify-jwt         # local support-function JWT verification (also probes deployed)
npm run deletions:run              # complete due deletion requests (DATABASE_URL)
npm run check:env                  # validate the public URLs before a release build
npm run build:android              # env-check + release build + sign one command
npm run build:android:preview      # same build without a backend (Preview mode)
npm run apk:sign                   # re-sign a built APK with the release key
npx expo install <package>         # add app deps with SDK-compatible versions
npx expo-doctor                    # dependency/config health check
npx expo export --platform web     # static web export into dist/
npx expo start --clear             # restart Metro after module/cache errors
npx eas-cli build -p android --profile production-apk   # APK (see docs/ANDROID.md)
```

- `start`/`web`/`ios`/`android` first run `scripts/free-dev-port.mjs`, which
  stops only a stale Metro `expo start` process from this repo holding port 8081
  (verified via its command line); an unrelated service on 8081 is reported, not
  killed. Set `EXPO_DEV_PORT` to change the port.
- Run `npm run lint`, `npm run typecheck`, and `npm test` before declaring work
  done.
- `npm test` runs `node --experimental-strip-types --test tests/*.test.ts`
  (`tests/env.test.ts`, `playback.test.ts`, `routes.test.ts`,
  `web-crypto.test.ts`). These import pure `.ts` modules from `src/lib/` with
  explicit extensions and need no bundler. `tests/` is excluded from
  `tsconfig.json`, so `typecheck` does not cover them. `jest` is in
  `package.json` but unused — do not add jest config.
- `npm run db:migrate` applies `neon/` in fixed order, once each, tracked in
  `private.neon_migrations` with checksums. It needs the **unpooled**
  `DIRECT_URL` (shell or `.env`; it refuses a `-pooler.` host) and only allows
  `schema.sql` when `public.profiles` does not exist yet. Supports `--status`,
  `--dry-run`, `--force` (after a recorded file changed).
- `npm run verify:rbac` creates a temporary PostgreSQL cluster (`PG_BIN`
  overrides the auto-detected binary directory), stubs local `auth.uid()` and
  `neon_auth.user`, applies `neon/schema.sql` -> `admin_schema.sql` ->
  `admin_rbac_v2.sql` -> `features_v3.sql` -> `privacy_v4.sql` ->
  `privacy_v5.sql` -> `lifecycle_v9.sql` -> `oversight_v10.sql`, re-applies the
  idempotent migrations, then runs `neon/tests/*_local.sql`. It does **not**
  apply `perf_v6.sql`, `creator_v7.sql`, `follows_v8.sql`, or `demo_v11.sql`.
  `npm run verify:demo` applies every migration including `demo_v11.sql` and
  checks the demo seed/RLS/cleanup. Neither touches a live Neon project, Data
  API, Neon Auth, object storage, or the support function. On Windows the embedded-binary
  fallback is Linux-only, so set `PG_BIN` to a directory containing `initdb`,
  `pg_ctl`, and `psql`.
- `npm run seed:super-admin` needs a server-only `DATABASE_URL` and the fixed
  `admin@admin.com` account to exist (sign up first). It grants only that
  account's `super_admin` role, creates no users, and is idempotent.
- `npm run deletions:run` also needs server-only `DATABASE_URL`; it calls
  `public.process_due_account_deletions()` and supports `--limit` / `--dry-run`.
- `tsconfig.json` excludes `tests/`, `functions/`, `workers/`, and `neon/`. The
  Deno support function is reviewed against Deno APIs (`Deno.serve`, `Deno.env`,
  `https://esm.sh/...`), not Node. The Worker uses Cloudflare's
  `export default { fetch }`. SQL in `neon/` and `drizzle/` is not typechecked.
- Expo SDK APIs change between releases. Check the SDK 58 docs
  (`https://docs.expo.dev/versions/v58.0.0/`) before using an Expo/React Native
  API. EAS build profiles are `development`, `preview`, `production-apk`,
  `production-aab` in `eas.json`; `npm run build:android` runs
  `scripts/build-android-apk.mjs` (env check + build + sign) without needing the
  EAS CLI.

## Architecture

- `src/app/` — Expo Router routes (router root is `src/app`)
  - `_layout.tsx` — headerless `Stack` wrapped in SafeArea / Theme / Session /
    Toast providers; native loads TTFs here, web does not
  - `index.tsx` — public marketing landing page + session gate (routes signed-in
    users to home, pending minors to guardian flow)
  - `auth.tsx`, `reset-password.tsx` — sign-up/sign-in (DOB, teen detection) and
    password recovery; the reset screen reads the Better Auth `token` param
  - `guardian-pending.tsx`, `guardian-consent.tsx` — minor waiting screen and
    the public token-based guardian review screen
  - `(tabs)/_layout.tsx` — a custom `AppShell` (desktop sidebar, mobile bottom
    nav, immersive Reelyx on mobile) around a `Slot`, not a Tabs navigator
  - `(tabs)/home.tsx` feed, `discover.tsx` explore, `create.tsx` composer/upload,
    `reelyx.tsx` immersive video feed, `reels.tsx` legacy redirect to Reelyx,
    `creator-studio.tsx` creator stats/drafts
  - `(tabs)/inbox.tsx` + `chat/[id].tsx`, `profile.tsx`, `user/[username].tsx`,
    `user/[username]/followers.tsx`, `user/[username]/following.tsx`,
    `edit-profile.tsx`, `notifications.tsx`, `settings.tsx`,
    `post/[postId].tsx`, `comments/[postId].tsx`, `follow-requests.tsx`
  - `(tabs)/support/` — help center (`support.tsx`, `chat.tsx`, `new.tsx`,
    `articles/[slug].tsx`, `tickets/[id].tsx`)
  - `admin/` — staff workspace routes (`dashboard`, `users`, `posts`,
    `comments`, `reelyx`, `reports`, `tickets`, `roles`, `administrators`,
    `community`, `security`, `audit`, `analytics`, `notifications`, `settings`,
    `profile`, `deletion-requests`, `follow-requests`, `media`, `login`, `index`)
    gated by `AdminProvider` -> `AdminGate` -> `AdminShell`
  - `+html.tsx` / `+not-found.tsx` — reserved Expo Router web filenames; keep
    the `+` prefix. `+html.tsx` is the document shell: preloaded WOFF2
    `@font-face` rules, theme-before-paint script, JSON-LD structured data
- `src/components/` — `AppShell`, `Brand`, `ClayCard`, `ClayIllustration`,
  `PostCard`, `ProfileView`, `ProfileMenu`, `FollowListScreen`, `ChatWindow`,
  `GlobalLikeButton`, `ReelyxCommentsSheet`, `SemanticHeading`, `ui.tsx`
  primitives (`PressableScale`, `ClayButton`, `ClayInput`, `SearchField`, `Tabs`,
  `Dialog`, `ToastProvider`, form controls), plus `admin/` (`AdminProvider`,
  `AdminGate`, `AdminShell`, `AdminUI`, `ContentManager`)
- `src/components/hero/` — animated landing-page hero (`HeroSection` ->
  `HeroScene`, `Smartphone3D`, `FloatingSocialObjects`, `SceneSelector`, scenes
  in `heroScenes.ts`). Uses `react-native-reanimated`; keep web and narrow
  layouts in mind.
- `src/theme/theme.tsx` — `ThemeProvider` / `useTheme()` (mode, resolved palette,
  `type` scale, spacing, radii, shadows, `motion`, `reduceMotion`, `handwritten`
  accents, `surfaceTransition`). Palette values in `src/theme/colors.ts`; logo
  colors in `src/theme/brand.ts`.
- `src/lib/` — data/logic helpers: `neon`, `env` (`getPublicEnv`),
  `media`, `media-quality`, `posts`, `reelyx`, `messages`, `admin`, `creator`,
  `moderation`, `support`, `support-content`, `upload`, `search`, `share`,
  `site`, `seo`, `speech`, `format`, `storage`, `a11y`, `routes` (canonical
  `ROUTES`/`reelyxHref`/`profileHref`), `likes` + `like-store` +
  `use-like-action`, `playback` + `playback-prefs`, `lifecycle`, `like-sound`
  (`expo-audio`), `demo-data`, `demo-session`, `session.tsx`, `auth.ts`,
  `web-crypto.ts` + `web-crypto-polyfill.ts`
- `neon/` — migrations for the shipped client backend in apply order:
  `schema.sql` (fresh setup only), `admin_schema.sql`, `admin_rbac_v2.sql`,
  `features_v3.sql`, `privacy_v4.sql`, `privacy_v5.sql`, `perf_v6.sql` (user
  playback settings + indexes), `creator_v7.sql` (drafts/scheduling,
  collections, playlists, pins), `follows_v8.sql` (profile-scoped follower lists
  respecting privacy/blocks/consent), `lifecycle_v9.sql` (deactivated/banned
  states, suspension, deletion requests, admin notes, notices, audit export),
  `oversight_v10.sql` (follow-request queue, media-audit permission),
  `demo_v11.sql` (optional demo-dataset registry). Tests in
  `neon/tests/*_local.sql`.
- `server/` — new Hono API (not yet consumed by the app): `app.ts` route wiring
  and CORS, `index.ts` HTTP server + graceful shutdown, `auth.ts` Better Auth,
  `rbac.ts` permission matrix, `middleware.ts` (body limit, rate limit, logging,
  errors), `http.ts` envelopes, `routes/` (`auth`, `social`, `support`,
  `reports`, `admin`, `media`, `stream`), `services/` (`env`, `events`, `jobs`,
  `mail`, `storage`), `worker.ts` background-job runner, `db/` Drizzle schema and
  pooled `pg` client. Migrations: `drizzle/0000_init.sql` via `drizzle.config.ts`
  (there is no drizzle-kit migration script; `db:migrate` is the `neon/` set).
- `workers/media/` — Cloudflare Worker that presigns Neon Object Storage
  uploads/downloads and deletes; verifies Neon Auth JWTs
- `functions/tachireel-support-chat/` — Deno support assistant; verifies the
  caller JWT, owns chat storage, talks to Neon directly with server-only secrets
- `functions/tachireel-site/` — tiny Deno/Neon Function public origin for the
  Android app: landing page (`GET /`), `/health`, and `/reset-password` /
  `/verify-email` bridges that redirect into the `looply://` app deep link
  (because Neon Auth rejects untrusted origins and native apps have no web
  origin). Serves no user data and needs no database.
- `scripts/` — Node ops scripts: `apply-neon-migrations.mjs`, `seed-demo.mjs`,
  `verify-demo-local.mjs`, `upload-demo-media.mjs`, `seed-super-admin.mjs`,
  `process-due-deletions.mjs`, `verify-rbac-local.mjs`, `sign-apk.mjs`,
  `build-android-apk.mjs`, `check-public-env.mjs`, `free-dev-port.mjs`, plus
  `tsx` scripts (`bootstrap-super-admin.ts`, `migrate-supabase-to-neon.ts`,
  `verify-neon-schema.ts`).
- `nginx/tachireel.conf` — reference reverse proxy for the Expo dev server on
  8081 (WebSocket upgrades, 50 MB body limit); not installed into `/etc/nginx`.

## Design system

- **Warm Editorial x Modern Social.** Light: `#F5F1E9` background, white
  surfaces, sage accent `#657457`. Dark: olive-charcoal `#20221F`/`#30332E` with
  lighter sage `#A5B294`. Secondary accent is terracotta `#9A5A43` (light) /
  `#D2947D` (dark). `colors.ts` also keeps legacy aliases (`sage`, `mint`,
  `peach`, `butter`, `ink`, `muted`) used by older screens.
- Body type is **Plus Jakarta Sans**; display type is **Bricolage Grotesque**
  (the display face is only bundled at 800).
- Web fonts are preloaded WOFF2 `@font-face` rules in `src/app/+html.tsx` from
  `public/fonts/`; native loads TTFs via `useFonts` in `src/app/_layout.tsx`.
  Never call `useFonts` for the text fonts on web — duplicate `@font-face` rules
  trigger Chrome font fallback (the root layout only registers Feather on web).
- Theme preference lives in `tachireel.theme` (SecureStore on native,
  `localStorage` on web). `ThemeProvider` reads it through
  `useSyncExternalStore` with a `'system'` server snapshot to avoid hydration
  mismatch; `+html.tsx` sets `tachireel-dark`/`tachireel-light` before first paint.
- Icons are `@expo/vector-icons` (Feather / Ionicons).

## Backend and auth (shipped client path)

- Neon is optional at runtime. `src/lib/env.ts` (`getPublicEnv`) reads and
  validates the `EXPO_PUBLIC_*` URLs (throws on malformed values, falls back to
  `http://localhost:8081` for the app origin). `src/lib/neon.ts` exports
  `neon = null` unless `EXPO_PUBLIC_NEON_URL` is set; guard calls (`neon?.…`) and
  check `isNeonConfigured`.
- `createClient` comes from `@neon/neon-js/supabase`, which keeps the
  Supabase-compatible auth methods (`signUp`, `signInWithPassword`, `getUser`,
  `getSession`, `onAuthStateChange`, `resetPasswordForEmail`, `resend`,
  `signOut`) and the PostgREST-style query builder (`from`, `select`, `rpc`). The
  single base URL derives both the Data API and Neon Auth URLs.
- `updateUser({ password })` is **not** supported. Use `src/lib/auth.ts`:
  `changePassword(current, next)` and `resetPassword(token, next)` on
  `/reset-password`. Better Auth reset emails carry a `token` query param.
- Better Auth keeps its session in cookies. Browsers handle them; React Native
  has no cookie jar, so `neon.ts` replays cookies through a custom fetch
  persisted in SecureStore.
- **Hermes has no `crypto` global.** `@neon/auth` calls `crypto.randomUUID()`
  at import time and `better-auth` calls `crypto.getRandomValues()` during
  sign-in. `src/lib/web-crypto.ts` installs both using expo-crypto's native
  CSPRNG and must stay imported first in `src/lib/neon.ts`; `crypto.subtle` is
  deliberately not polyfilled.
- Without Neon the app runs in explicitly labelled **Preview mode** using
  `src/lib/demo-data.ts`. Demo login is `admin@admin.com` / `password`; the demo
  session is in-memory (reload returns to login) and only activates when Neon is
  unconfigured. Demo mode never grants admin access — `/admin` stays locked.
- Local preferences use SecureStore on native and `localStorage` on web via
  `src/lib/storage.ts`. Never import `expo-secure-store` directly in
  screens/components (breaks web).
- Env (`.env.example`): client `EXPO_PUBLIC_NEON_URL`,
  `EXPO_PUBLIC_MEDIA_SIGN_URL`, `EXPO_PUBLIC_SUPPORT_CHAT_URL`,
  `EXPO_PUBLIC_APP_URL`, `EXPO_PUBLIC_MUX_PLAYBACK_DOMAIN` (unused), plus new-API
  `EXPO_PUBLIC_API_URL` (no consumer in `src/`); server-only `DATABASE_URL`,
  `DIRECT_URL`, `APP_URL`, `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, SMTP, `S3_*`,
  `SUPPORT_AI_API_KEY`, `SUPPORT_AI_MODEL`, `NEON_AUTH_JWKS_URL`,
  `SUPER_ADMIN_*`, `PORT`, `ALLOWED_ORIGINS`, `JOB_POLL_MS`, `SSE_HEARTBEAT_MS`.
  Never put secrets in `EXPO_PUBLIC_*`.
- Migration order for `neon/`: `schema.sql` -> `admin_schema.sql` ->
  `admin_rbac_v2.sql` -> `features_v3.sql` -> `privacy_v4.sql` ->
  `privacy_v5.sql` -> `perf_v6.sql` -> `creator_v7.sql` -> `follows_v8.sql` ->
  `lifecycle_v9.sql` -> `oversight_v10.sql` -> `demo_v11.sql` (optional).
  Prefer `npm run db:migrate`, which records each file. Only the "Redesign
  additions" appendix in `schema.sql` is safe to re-apply. Re-applying
  `admin_schema.sql` after v2 deliberately fails (anti-downgrade) — re-apply
  `admin_rbac_v2.sql` onward.
- Profiles reference `neon_auth.user(id)`, and signup calls the security-definer
  `public.create_profile(...)` RPC. It derives `is_minor` from the DOB, rejects
  missing/invalid DOB, and sets consent, status, and visibility server-side.
  There is no `auth.users` trigger.
- Follows and privacy go through RPCs (`follow_user`, `unfollow_user`,
  `cancel_follow_request`, `get_follow_state`, `respond_to_follow_request`,
  `remove_follower`, `set_my_privacy`). Do not write `follows` or
  `profiles.profile_visibility` directly.
- Admin roles/permissions are enforced server-side. The UI matrix in
  `src/lib/admin.ts` must stay in sync with `private.admin_permissions_for_role()`;
  every admin RPC rechecks permissions in Postgres. Bootstrap the first
  `super_admin` only with `npm run seed:super-admin` after `admin@admin.com`
  signs up. The bootstrap account is protected from demotion/deactivation by
  other admins, and the last active Super Admin cannot be removed.
- `functions/tachireel-support-chat/` verifies the caller JWT against
  `NEON_AUTH_JWKS_URL`, owns chat storage via server-only `DATABASE_URL`,
  rate-limits, and needs server-only `SUPPORT_AI_API_KEY`. Missing config shows
  setup guidance plus article/FAQ fallback, never simulated AI replies.
- `workers/media/` verifies the caller's Neon Auth JWT against
  `NEON_AUTH_JWKS_URL`, presigns 15-minute uploads and 60s–7d downloads, and
  owns deletes. It stores no database access; RLS still decides row visibility.

### New API (`server/`)

- Auth is self-hosted Better Auth (`server/auth.ts`) with its own
  `users`/`accounts`/`sessions` tables; authorization is DB-backed RBAC
  (`server/rbac.ts` + admin tables), rechecked on every admin route.
- `server/db/client.ts` uses `pg.Pool` from `DATABASE_URL`; DDL should use the
  unpooled `DIRECT_URL`. `drizzle.config.ts` reads only `DATABASE_URL` and there
  is **no** drizzle-kit migration script — `npm run db:migrate` applies the
  `neon/` migrations, not `drizzle/`.
- `scripts/verify-neon-schema.ts` checks the Drizzle schema against a database;
  `scripts/bootstrap-super-admin.ts` seeds the first `super_admin` (requires
  `SUPER_ADMIN_PASSWORD` once); `scripts/migrate-supabase-to-neon.ts` is a
  dry-run-by-default data importer.
- SSE fan-out is in-process (single instance); background jobs are claimed from
  `background_jobs` with `FOR UPDATE SKIP LOCKED`.

## Gotchas

- **Typed routes go stale.** `.expo/types/router.d.ts` is generated by
  `expo start`. `tsc --noEmit` fails with "not assignable to type `/...`" for
  routes that exist in `src/app/` but are missing from that file; start Metro (or
  delete `.expo/types`) to regenerate before debugging those errors.
- **Don't let one workstream's `package.json` overwrite the other's.** The app
  needs `@neon/neon-js`, `expo-audio`, `@neondatabase/serverless`, and the
  `test`/`deletions:run`/`media:*` scripts; the new API needs
  `hono`/`@hono/node-server`/`drizzle-orm`/`drizzle-kit`/`better-auth`/`pg`/
  `zod`/`tsx`/`@aws-sdk/*`. Merge both sets; do not replace.
- **Posts are invisible until reviewed.** New posts default to
  `sensitive_review_status = 'pending'`, but RLS only exposes `'safe'` posts. A
  new post will not appear in feeds until a moderation/service-role step flips it.
  Don't "fix" this by loosening RLS.
- **Private media needs signed URLs.** `avatars`, `post-media`, and
  `support-attachments` are three private Neon Object Storage buckets. Use
  `createSignedUrl(s)`, never public URLs. `post-media` reads are allowed only
  for posts marked `'safe'`.
- **Native uploads need ArrayBuffer.** S3 presigned PUTs reject
  `File`/`Blob`/`FormData` bodies on native: `src/lib/media.ts` uses
  `new File(uri).arrayBuffer()` from `expo-file-system` (lazy import so web is
  unaffected), always passes `contentType`, and callers delete the uploaded object
  if the `posts` insert fails.
- **Minor safety is enforced in Postgres.** `create_profile` derives `is_minor`
  from the signup DOB, and `protect_profile_safety_fields` blocks client updates
  to DOB, `is_minor`, consent, or account status. Change those only through the
  RPCs.
- **Guardian consent is possession-based.** `request_guardian_consent` (minor),
  `get_guardian_consent` (anonymous), and `respond_to_guardian_consent`
  (anonymous/authenticated) issue a 7-day bearer link. The minor can see the
  token, so it is not identity-verified.
- **RLS recursion:** never subquery `conversation_members` in its own policy
  (Postgres `42P17`). Use `private.is_conversation_member(...)`.
- **Inbox depends on RPCs.** `get_my_conversations` must exist or Inbox errors.
  New threads use `start_conversation` with the `peer_profile_id` parameter;
  `src/lib/messages.ts` is aligned with the SQL signature.
- **Likes are global client state.** `src/lib/like-store.ts` holds an in-memory
  map fanned out with `useSyncExternalStore` (`use-like-action.ts`), so
  `PostCard`, `GlobalLikeButton`, and profile views stay in sync. Seed it from
  fetched posts (`seedLikeStates`) rather than keeping per-screen like state.
- **Playback prefs** (`playback-prefs.ts`) clamp volume to 0..1 and default to
  muted; the v6 `user_settings.playback_prefs` JSONB mirrors the same shape.
  `src/lib/like-sound.ts` uses `expo-audio` (also declared as an `app.json`
  plugin), so it is a required dependency, not optional polish.
- **Web style arrays:** when composing style arrays for
  `PressableScale`/`ClayCard`, flatten with `.filter(Boolean)`. Hermes Web throws
  `TypeError: Failed to set an indexed property [0] on 'CSSStyleDeclaration'`
  when an array contains `null`/`undefined` entries.
- **Native folders are generated** (CNG): `ios/` and `android/` are gitignored.
  Configure via `app.json`/config plugins, never by editing them. Expo Go only has
  bundled native modules, so native-code deps need a development build.
- **Metro cache:** after installing packages, an HTTP 500 "Unable to resolve
  module" usually means restart with `npx expo start --clear`; Metro does not pick
  up packages installed while running.
- **Web static output** (`app.json` -> `web.output: "static"`): routes export
  `generateMetadata`; dynamic routes also export `generateStaticParams` (real
  params for static pages, `[]` for client-only). `src/lib/site.ts` is the single
  source for `SITE_ORIGIN` (from `EXPO_PUBLIC_APP_URL`, default
  `http://localhost:8081`). `public/sitemap.xml`, `robots.txt`, and `llms.txt` are
  hand-maintained and use the local origin.
- **Android release builds need a trusted public origin.** The app sends
  `Origin: EXPO_PUBLIC_APP_URL` on every Neon Auth request, so that value must be
  the `functions/tachireel-site/` deployment registered as a trusted domain (or
  Neon Auth rejects requests). `npm run check:env` validates the public URLs
  before a release build.
- `app.json` scheme is `looply` while the in-app brand is `TachiReel` — relevant
  for deep links, the site function's auth-link bridge, and Neon Auth trusted
  origins.
- `dist/` is generated web output and is gitignored. Do not edit it.

## Reference

- `README.md` — stack/setup overview for the shipped Neon client path.
- `AGENTS.md` — agent-facing conventions; trust the code and this file over it
  when they diverge.
- `docs/NEON.md` — env vars, Data API/Auth setup, migration order, RLS, object
  storage, support function secrets, super-admin bootstrap.
- `docs/PRODUCTION_READINESS.md` — deployment model, required env vars, backup,
  release checklist.
- `docs/ANDROID.md` — Android/APK/AAB builds, required env, install steps.
- `docs/DEMO-DATA.md` — demo dataset seed/verify/cleanup/media.
- `docs/FRIENDS-TESTING.md` — tester-facing install and checklist guide.
- `docs/NEON_MIGRATION.md` — operator procedure for moving to the new Hono +
  Drizzle + Better Auth backend (tooling/docs only; no migration performed).
- `docs/architecture/neon-migration.md` — earlier mapping of the old Supabase
  surface to the Neon target.
- `workers/media/README.md` — media presigning Worker.
- `.github/workflows/verify-jwt.yml` — CI for `media:verify-jwt` and
  `support:verify-jwt`; needs the `NEON_AUTH_JWKS_URL` repository secret
  (optional `EXPO_PUBLIC_SUPPORT_CHAT_URL` for the deployed probe).
- `functions/tachireel-support-chat/README.md` — support assistant deploy details.
