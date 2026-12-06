# Project knowledge

## What this is

`TachiReel` (package `tachireel`) is an Expo SDK 58 / React Native 0.88 social
app with a minor-safety onboarding flow, a public marketing landing page, a help
center, creator tools, and a staff admin workspace. The entrypoint is
`expo-router/entry`; all routes live in `src/app/`. The short-video feed is
**Reelyx** (`reels.tsx` is only a legacy redirect). Web is a first-class target:
static export with SEO metadata and a responsive shell (sidebar at >=820px,
mobile bottom nav below).

The backend is **Neon** (Data API + Neon Auth), with **Cloudflare R2** for private
media. There is no Supabase dependency, SQL, or configuration.

`App.tsx` and `index.ts` are unused template leftovers — do not add code there.

## Commands

Package manager is npm (`package-lock.json`). A fresh clone has no
`node_modules`, so run `npm install` first.

```bash
npm install                      # install deps
npm start                        # Expo dev server (frees port 8081 first)
npm run web                      # dev server, browser
npm run ios                      # iOS simulator
npm run android                  # Android emulator
npm run lint                     # expo lint
npm run typecheck                # tsc --noEmit
npm test                         # node:test unit tests in tests/
npm run verify:rbac              # throwaway local PostgreSQL RBAC + feature assertions
npm run seed:super-admin         # grant the existing admin@admin.com role
npm run deletions:run            # complete due deletion requests (DATABASE_URL)
npm run media:dev                # R2 signer Worker locally
npm run media:deploy             # deploy the R2 signer Worker
npx expo install <package>      # add deps with SDK-compatible versions
npx expo-doctor                  # dependency/config health check
npx expo export --platform web  # static web export into dist/
```

- `start`/`web`/`ios`/`android` first run `scripts/free-dev-port.mjs`, which stops
  only a stale Metro `expo start` process from this repo holding port 8081 (verified
  via its command line); an unrelated service on 8081 is reported, not killed. If a
  dev server looks stale, restart with `npx expo start --clear`.
- Run both `npm run lint` and `npm run typecheck` before declaring work done.
- `npm test` runs `node --experimental-strip-types --test tests/*.test.ts`
  (`tests/env.test.ts`, `playback.test.ts`, `routes.test.ts`). These import pure
  `.ts` modules from `src/lib/` with explicit extensions and need no bundler.
  `tests/` is excluded from `tsconfig.json`, so `typecheck` does not cover them.
  `jest` is in `package.json` but unused — do not add jest config.
- `npm run verify:rbac` creates a temporary PostgreSQL cluster (`PG_BIN` overrides
  the auto-detected binary directory), stubs local `auth.uid()` and
  `neon_auth.user`, applies `schema.sql` -> `admin_schema.sql` ->
  `admin_rbac_v2.sql` -> `features_v3.sql` -> `privacy_v4.sql` ->
  `privacy_v5.sql` -> `lifecycle_v9.sql` -> `oversight_v10.sql`, re-applies the
  idempotent migrations, then runs `neon/tests/rbac_local.sql`,
  `features_local.sql`, `privacy_local.sql`, `privacy_v5_local.sql`,
  `lifecycle_local.sql`, and `oversight_v10_local.sql`. It
  does **not** apply `perf_v6.sql`, `creator_v7.sql`, or `follows_v8.sql`, and
  never touches a live Neon project, Data API, Neon Auth, R2, or the support
  function. The suite reports 96 PASS notices and fails on any `FAIL:` or
  statement error.
- `npm run seed:super-admin` needs a server-only `DATABASE_URL`. It requires
  `admin@admin.com` to have signed up and opened the app once, grants only that
  existing account's `super_admin` role, creates no users, and is idempotent.
- `src/lib/database.types.ts` is not in this checkout. `src/lib/admin.ts` holds
  hand-maintained payload types; do not treat it as generated.
- `tsconfig.json` excludes `tests/`, `functions/`, `workers/`, and `neon/`. The
  Deno support function is reviewed against Deno APIs (`Deno.serve`, `Deno.env`,
  `https://esm.sh/...`), not Node. The Worker uses Cloudflare's
  `export default { fetch }`.
- Expo SDK APIs change between releases. Check the SDK 58 docs
  (`https://docs.expo.dev/versions/v58.0.0/`) before using an Expo/React Native
  API. EAS is not configured (no `eas.json`).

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
    `profile`, `login`, `index`)
  - `+html.tsx` / `+not-found.tsx` — reserved Expo Router web filenames; keep
    the `+` prefix. `+html.tsx` is the document shell: preloaded WOFF2 `@font-face`
    rules, theme-before-paint script, JSON-LD structured data, not-found metadata;
    `+not-found.tsx` is the in-app fallback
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
- `src/lib/` — data/logic helpers: `neon`, `env`, `media`, `posts`, `reelyx`,
  `messages`, `admin`, `creator`, `moderation`, `support`, `support-content`,
  `upload`, `search`, `share`, `site`, `seo`, `speech`, `format`, `storage`,
  `a11y`, `routes` (canonical `ROUTES`/`reelyxHref`/`profileHref`), `likes` +
  `like-store` + `use-like-action` (shared like state), `playback` +
  `playback-prefs`, `lifecycle` (self-service deactivation/deletion and
  account notices), `demo-data`, `demo-session`, `session.tsx`, and `auth.ts`
- `neon/` — migrations in apply order: `schema.sql` (fresh setup only),
  `admin_schema.sql`, `admin_rbac_v2.sql`, `features_v3.sql`,
  `privacy_v4.sql`, `privacy_v5.sql`, `perf_v6.sql` (user playback settings +
  indexes), `creator_v7.sql` (drafts/scheduling, collections, playlists, pins),
  `follows_v8.sql` (profile-scoped follower/following list RPCs respecting
  privacy, blocks, consent), `lifecycle_v9.sql` (deactivated/banned states,
  temporary suspension, RLS-enforced post/comment/message restrictions,
  deletion requests with grace period, admin notes, activity events, user
  notices, audit export), `oversight_v10.sql` (read-only follow-request queue and
  the server-side media-audit permission check). Tests in
  `neon/tests/*_local.sql`.
- `workers/media/` — Cloudflare Worker that presigns R2 uploads/downloads and
  deletes; verifies Neon Auth JWTs
- `functions/tachireel-support-chat/` — Deno support assistant; verifies the
  caller JWT, owns chat storage, talks to Neon directly with server-only secrets
- `docs/NEON.md` — full backend setup; `docs/PRODUCTION_READINESS.md` —
  deployment model, env matrix, backup and release checklist.
- `nginx/tachireel.conf` — reference reverse proxy for the Expo dev server on 8081
  (WebSocket upgrades, 50 MB body limit); not installed into `/etc/nginx`.

## Design system

- **Warm Editorial x Modern Social.** Light: `#F5F1E9` background, white surfaces,
  sage accent `#657457`. Dark: olive-charcoal `#20221F`/`#30332E` with lighter
  sage `#A5B294`. Secondary accent is terracotta `#9A5A43` (light) / `#D2947D`
  (dark). `colors.ts` also keeps legacy aliases (`sage`, `mint`, `peach`,
  `butter`, `ink`, `muted`) used by older screens.
- Body type is **Plus Jakarta Sans**; display type is **Bricolage Grotesque 800**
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

## Backend and auth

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
- Better Auth keeps its session in cookies. Browsers handle them; React Native has
  no cookie jar, so `neon.ts` replays cookies through a custom fetch persisted in
  SecureStore (`tachireel.neon.cookies`).
- Without Neon the app runs in explicitly labelled **Preview mode** using
  `src/lib/demo-data.ts`. Demo login is `admin@admin.com` / `password`; the demo
  session is in-memory (reload returns to login) and only activates when Neon is
  unconfigured. Demo mode never grants admin access — `/admin` stays locked.
- Local preferences use SecureStore on native and `localStorage` on web via
  `src/lib/storage.ts`. Never import `expo-secure-store` directly in
  screens/components (breaks web).
- Env (`.env.example`): `EXPO_PUBLIC_NEON_URL`, `EXPO_PUBLIC_MEDIA_SIGN_URL`,
  `EXPO_PUBLIC_SUPPORT_CHAT_URL`, `EXPO_PUBLIC_APP_URL`,
  `EXPO_PUBLIC_MUX_PLAYBACK_DOMAIN` (unused), plus server-only `DATABASE_URL`,
  `NEON_AUTH_JWKS_URL`, `SUPPORT_AI_API_KEY`, `SUPPORT_AI_MODEL`.
- Migration order: `schema.sql` -> `admin_schema.sql` -> `admin_rbac_v2.sql` ->
  `features_v3.sql` -> `privacy_v4.sql` -> `privacy_v5.sql` -> `perf_v6.sql` ->
  `creator_v7.sql` -> `follows_v8.sql` -> `lifecycle_v9.sql` ->
  `oversight_v10.sql`. Only the "Redesign additions" appendix in
  `schema.sql` is safe to re-apply. Re-applying `admin_schema.sql` after v2
  deliberately fails (anti-downgrade) — re-apply `admin_rbac_v2.sql` onward.
- Profiles reference `neon_auth.user(id)`, and signup calls the security-definer
  `public.create_profile(...)` RPC. It derives `is_minor` from the DOB, rejects
  missing/invalid DOB, and sets consent, status, and visibility server-side.
  There is no `auth.users` trigger.
- Follows and privacy go through RPCs (`follow_user`, `unfollow_user`,
  `cancel_follow_request`, `get_follow_state`, `respond_to_follow_request`,
  `remove_follower`, `set_my_privacy`; v8 adds profile follower/following lists).
  Do not write `follows` or `profiles.profile_visibility` directly.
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

## Gotchas

- **Posts are invisible until reviewed.** New posts default to
  `sensitive_review_status = 'pending'`, but RLS only exposes `'safe'` posts. A
  new post will not appear in feeds until a moderation/service-role step flips it.
  Don't "fix" this by loosening RLS.
- **Private media needs signed URLs.** `avatars`, `post-media`, and
  `support-attachments` are prefixes in one private R2 bucket. Use
  `createSignedUrl(s)`, never public URLs. `post-media` reads are allowed only
  for posts marked `'safe'`.
- **Native uploads need ArrayBuffer.** R2/S3 presigned PUTs reject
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
  Keep the two in sync when adding fields.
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
- `app.json` scheme is `looply` while the in-app brand is `TachiReel` — relevant
  for deep links and Neon Auth trusted origins.
- `dist/` is generated web output and is gitignored. Do not edit it.

## Reference

- `README.md` — stack/setup overview.
- `docs/NEON.md` — env vars, Data API/Auth setup, migration order, RLS, R2
  storage, support function secrets, super-admin bootstrap.
- `docs/PRODUCTION_READINESS.md` — deployment model, required env vars, backup,
  release checklist.
- `workers/media/README.md` — R2 presigning Worker.
- `functions/tachireel-support-chat/README.md` — support assistant deploy details.
- `AGENTS.md` — agent-facing conventions. It condenses this file but is currently
  behind on tests (`npm test` exists), `src/lib/env.ts`/`routes.ts`/likes, and
  migrations v6–v8; trust code and this file over it.
