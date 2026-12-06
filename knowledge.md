# Project knowledge

## What this is

`TachiReel` (package `tachireel`) is an Expo SDK 58 / React Native 0.88 social
app with a minor-safety onboarding flow, a public marketing landing page, a help
center, and a staff admin workspace. The entrypoint is `expo-router/entry`; all
routes live in `src/app/`. The short-video feed is **Reelyx** (`reels.tsx` is only a
legacy redirect). Web is a first-class target: static export with SEO metadata and
a responsive shell.

The backend is **Neon** (Data API + Neon Auth), with **Cloudflare R2** for private
media. There is no Supabase dependency, SQL, or configuration.

`App.tsx` and `index.ts` are unused template leftovers — do not add code there.

## Commands

Package manager is npm (`package-lock.json`). A fresh clone has no
`node_modules`, so run `npm install` first. `pnpm-lock.yaml` and
`pnpm-workspace.yaml` are tracked but unused — the workspace file is a
placeholder (`set this to true or false`), so run npm, not pnpm.

```bash
npm install                      # install deps
npm start                        # Expo dev server (frees port 8081 first)
npm run web                      # dev server, browser
npm run ios                      # iOS simulator
npm run android                  # Android emulator
npm run lint                     # expo lint
npm run typecheck                # tsc --noEmit
npm run verify:rbac              # throwaway local PostgreSQL RBAC + feature assertions
npm run seed:super-admin         # grant the existing admin@admin.com role
npm run media:dev                # R2 signer Worker locally
npm run media:deploy             # deploy the R2 signer Worker
npx expo install <package>      # add deps with SDK-compatible versions
npx expo-doctor                  # dependency/config health check
npx expo export --platform web  # static web export into dist/
```

- `start`/`web`/`ios`/`android` first run `scripts/free-dev-port.mjs`, which stops
  only a stale Metro `expo start` process from this repo holding port 8081 (verified
  via its command line); an unrelated service on 8081 is reported, not killed. If a
  dev server looks stale, restart with `npx expo start --clear` for cache issues.
- Run both `npm run lint` and `npm run typecheck` before declaring work done.
- There is no JavaScript test runner configured (`jest` is a dependency but has no
  config or tests). Do not look for `npm test`.
- `npm run verify:rbac` creates a temporary PostgreSQL cluster (`PG_BIN` overrides
  the auto-detected binary directory), stubs local `auth.uid()` and
  `neon_auth.user`, applies `schema.sql` → `admin_schema.sql` →
  `admin_rbac_v2.sql` → `features_v3.sql` → `privacy_v4.sql` →
  `privacy_v5.sql`, re-applies the idempotent migrations, then runs
  `neon/tests/rbac_local.sql`, `neon/tests/features_local.sql`,
  `neon/tests/privacy_local.sql`, and `neon/tests/privacy_v5_local.sql`. It never
  touches a live Neon project, Data API, Neon Auth, R2, or the support function.
- `npm run seed:super-admin` needs a server-only `DATABASE_URL`. It requires
  `admin@admin.com` to have signed up and opened the app once, grants only that
  existing account's `super_admin` role, creates no users, and is idempotent.
- `src/lib/database.types.ts` is not in this checkout. `src/lib/admin.ts` holds
  hand-maintained payload types; do not treat it as generated. There is no
  generated-type script in `package.json`.
- `tsconfig.json` excludes `functions/`, `workers/`, and `neon/`. The Deno support
  function is reviewed against Deno APIs (`Deno.serve`, `Deno.env`,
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
  - `(tabs)/_layout.tsx` — a custom `AppShell` (desktop sidebar at >=820px,
    mobile bottom nav, immersive Reelyx on mobile) around a `Slot`, not a Tabs
    navigator
  - `(tabs)/home.tsx` feed, `discover.tsx` explore, `create.tsx` composer/upload,
    `reelyx.tsx` immersive video feed, `reels.tsx` legacy redirect to Reelyx
  - `(tabs)/inbox.tsx` + `chat/[id].tsx`, `profile.tsx`, `user/[username].tsx`,
    `edit-profile.tsx`, `notifications.tsx`, `settings.tsx`,
    `post/[postId].tsx`, `comments/[postId].tsx`
  - `(tabs)/support/` — help center (`support.tsx`, `chat.tsx`, `new.tsx`,
    `articles/[slug].tsx`, `tickets/[id].tsx`)
  - `admin/` — staff workspace routes (`dashboard`, `users`, `posts`,
    `comments`, `reelyx`, `reports`, `tickets`, `roles`, `administrators`,
    `community`, `security`, `audit`, `analytics`, `notifications`, `settings`,
    `profile`, `login`, `index`)
  - `+html.tsx` / `+not-found.tsx` — reserved Expo Router web filenames; keep
    the `+` prefix. `+html.tsx` is the document shell: preloaded WOFF2 `@font-face` rules,
    theme-before-paint script, JSON-LD structured data, not-found metadata;
    `+not-found.tsx` is the in-app fallback
- `src/components/` — `AppShell`, `Brand` (`TachiReelMark`/`TachiReelWordmark`/
  `TachiReelLogo`), `ClayCard`, `ClayIllustration`, `PostCard`, `ProfileView`,
  `ChatWindow`, `ReelyxCommentsSheet`, `SemanticHeading`, `ui.tsx` primitives
  (`PressableScale`, `ClayButton`, `ClayInput`, `SearchField`, `Tabs`, `Dialog`,
  `ToastProvider`, form controls, etc.), plus `admin/` (`AdminProvider`,
  `AdminGate`, `AdminShell`, `AdminUI`, `ContentManager`)
- `src/components/hero/` — animated landing-page hero (`HeroSection` ->
  `HeroScene`, `Smartphone3D`, `FloatingSocialObjects`, `SceneSelector`, scenes
  in `heroScenes.ts`). Uses `react-native-reanimated`; keep web and narrow
  layouts in mind.
- `src/theme/theme.tsx` — `ThemeProvider` / `useTheme()` (mode, resolved palette,
  `type` scale, spacing, radii, shadows, `motion` durations/easing,
  `reduceMotion`, `handwritten` accents, `surfaceTransition` for web hover CSS).
  Palette values in `src/theme/colors.ts`; logo colors in `src/theme/brand.ts`.
- `src/lib/` — Neon/data helpers: `neon`, `media`, `posts`, `reelyx`,
  `messages`, `admin`, `support`, `support-content`, `upload`, `search`, `share`,
  `site`, `seo`, `speech`, `format`, `storage`, `a11y` (`isKeyboardFocus`),
  `demo-data`, `demo-session`, `session.tsx`, and `auth.ts` (password
  change/reset)
- `neon/` — `schema.sql` (fresh setup), `admin_schema.sql` (additive),
  `admin_rbac_v2.sql` (additive RBAC v2), `features_v3.sql` (additive features),
  `privacy_v4.sql` (additive privacy/follows), `privacy_v5.sql` (additive
  blocking/reports/account deletion), `tests/rbac_local.sql`,
  `tests/features_local.sql`, `tests/privacy_local.sql`,
  `tests/privacy_v5_local.sql`
- `workers/media/` — Cloudflare Worker that presigns R2 uploads/downloads and
  deletes; verifies Neon Auth JWTs
- `functions/tachireel-support-chat/` — Deno support assistant; verifies the
  caller JWT, owns chat storage, talks to Neon directly with server-only secrets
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

- Neon is optional at runtime. `src/lib/neon.ts` exports `neon = null` unless
  `EXPO_PUBLIC_NEON_URL` is set; guard calls (`neon?.…`) and check
  `isNeonConfigured`.
- `createClient` comes from `@neon/neon-js/supabase`, which keeps the
  Supabase-compatible auth methods (`signUp`, `signInWithPassword`, `getUser`,
  `getSession`, `onAuthStateChange`, `resetPasswordForEmail`, `resend`,
  `signOut`) and the PostgREST-style query builder (`from`, `select`, `rpc`). The
  single base URL derives both the Data API and Neon Auth URLs.
- `updateUser({ password })` is **not** supported. Use `src/lib/auth.ts`:
  `changePassword(current, next)` on the settings screen and
  `resetPassword(token, next)` on `/reset-password`. Better Auth reset emails
  carry a `token` query param; the screen reads it with `useLocalSearchParams`.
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
- Env (`.env.example`): `EXPO_PUBLIC_NEON_URL` (Neon branch HTTPS URL without
  credentials), `EXPO_PUBLIC_MEDIA_SIGN_URL` (deployed R2 Worker),
  `EXPO_PUBLIC_SUPPORT_CHAT_URL` (deployed support function),
  `EXPO_PUBLIC_APP_URL` (share/guardian/SEO origin),
  `EXPO_PUBLIC_MUX_PLAYBACK_DOMAIN` (currently unused), plus server-only
  `DATABASE_URL`, `NEON_AUTH_JWKS_URL`, `SUPPORT_AI_API_KEY`, and
  `SUPPORT_AI_MODEL`. Full guide: `docs/NEON.md`.
- Migration order: `neon/schema.sql` -> `neon/admin_schema.sql` ->
  `neon/admin_rbac_v2.sql` -> `neon/features_v3.sql` -> `neon/privacy_v4.sql` ->
  `neon/privacy_v5.sql`.
  Only the "Redesign additions" appendix in `schema.sql` is safe to re-apply;
  the rest is fresh-setup only. Re-applying `admin_schema.sql` after v2 deliberately fails
  (anti-downgrade) — re-apply `admin_rbac_v2.sql`, then `features_v3.sql`, then
  `privacy_v4.sql`, then `privacy_v5.sql`.
  v3 adds comment replies, indexed hashtags + search RPCs, Reelyx view/share
  counters, notification read receipts, and the admin community overview.
- Profiles reference `neon_auth.user(id)`, and signup calls the security-definer
  `public.create_profile(p_username, p_display_name, p_date_of_birth, p_country,
  p_profile_visibility, p_sensitive_content_opt_in)` RPC. It derives `is_minor`
  from the DOB, rejects missing/invalid DOB, and sets consent, status, and
  visibility defaults server-side. There is no `auth.users` trigger anymore.
- Admin roles/permissions are enforced server-side. The UI matrix in
  `src/lib/admin.ts` must stay in sync with `private.admin_permissions_for_role()`;
  every admin RPC rechecks permissions in Postgres. Bootstrap the first
  `super_admin` only with `npm run seed:super-admin` after `admin@admin.com`
  signs up; there is deliberately no client-side "make admin" path. The
  `admin@admin.com` account is protected from demotion/deactivation by other
  admins, and the last active Super Admin cannot be removed.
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
  storage, support function secrets, super-admin bootstrap, production checklist.
- `workers/media/README.md` — R2 presigning Worker.
- `functions/tachireel-support-chat/README.md` — support assistant deploy details.
- `AGENTS.md` — agent-facing conventions; it condenses this file, so keep the two
  in sync when either changes.
