# Project knowledge

## What this is

`TachiReel` (package `tachireel`) is an Expo SDK 58 / React Native 0.88 social
app: photo feed, **Reelyx** short-video feed, minor-safety onboarding with
guardian consent, creator tools, help/support center, and a staff admin
workspace. Entrypoint is `expo-router/entry`; routes live in `src/app/`.
Web is a first-class target: static export (`app.json` -> `web.output: "static"`)
with SEO metadata and a responsive shell (sidebar >= 820px, mobile bottom nav
below).

## Backend state: Convex (Neon removed)

The client now talks only to **Convex + `@convex-dev/auth` username-password**.
Neon/PostgREST/Supabase code, env vars and dependencies are gone from `src/`.

- `convex/` — deployed backend (`dev:colorful-bear-5`). `convex/schema.ts`
  defines the model; `convex/auth.ts` wires Convex Auth; guards in
  `convex/lib/guards.ts` replace Postgres RLS.
- `EXPO_PUBLIC_CONVEX_URL` (required) and `EXPO_PUBLIC_CONVEX_SITE_URL` are set
  in `.env`. `src/lib/convex.ts` exports `backend` (singleton or `null`),
  `isConvexConfigured`, `isDemoMode`, `api`, and `BackendClient`.
- Every `src/lib` data module is Convex-backed: posts, likes, use-like-action,
  reelyx, search, messages, moderation, lifecycle, media, creator, support,
  admin (stub), session/auth.
- `src/app/_layout.tsx` mounts `ConvexAuthProvider` and shows a setup screen
  when `EXPO_PUBLIC_CONVEX_URL` is missing. Demo/preview auth is disabled.
- Staff admin, moderation, audit, reports, tickets and Creator Studio drafts/
  scheduling/pins are implemented on Convex (`convex/admin.ts`). Known gaps: the
  AI support assistant has no backend, and admin custom roles/templates/
  settings persistence are not implemented. See
  `docs/CONVEX-MIGRATION.md`.
- `EXPO_PUBLIC_APP_URL` is intentionally unset until a real HTTPS web origin
  exists; release env checks fail until it is supplied.

## Commands

Package manager is npm (`package-lock.json`). Run `npm install` on a fresh clone.

```bash
npm install                       # install deps
npm start                         # Expo dev server (frees stale Metro port 8081)
npm run web                       # dev server, browser
npm run ios                       # iOS simulator
npm run android                   # Android emulator
npm run lint                      # expo lint
npm run typecheck                 # tsc --noEmit (app + convex/ + src/)
npm test                          # node:test unit tests in tests/
npx convex dev                    # push functions + regenerate convex/_generated
npx convex deploy                 # deploy functions to the production deployment
npx expo install <package>        # add deps with SDK-compatible versions
npx expo-doctor                   # dependency/config health check
npx expo export --platform web    # static web export into dist/
npx expo start --clear            # restart Metro after cache/module errors
npm run check:env                 # validate public URLs (Neon-era; see note)
npm run build:android             # local APK build + sign (Neon-era env check)
npm run apk:sign                  # re-sign a built APK
npx eas-cli build -p android --profile production-apk   # APK; see docs/ANDROID.md
```

- `start`/`web`/`ios`/`android` first run `scripts/free-dev-port.mjs`, which
  stops only a stale Expo/Metro `expo start` from this repo on port 8081.
  Override with `EXPO_DEV_PORT`.
- Several `package.json` scripts are leftovers pointing at deleted Neon files
  (`db:migrate*`, `seed:*`, `verify:*`, `media:*`, `deletions:run`,
  `support:verify-jwt`). `scripts/` now only has `build-android-apk.mjs`,
  `check-public-env.mjs`, `free-dev-port.mjs`, `sign-apk.mjs`, and
  `repoint-neon-to-convex.ps1`. Prefer the Convex CLI for backend work.
- `npm test` runs `node --experimental-strip-types --test tests/*.test.ts`
  (`env`, `playback`, `routes`, `web-crypto`). Tests import pure `.ts` modules
  with explicit extensions; `tests/` is excluded from `tsconfig.json`.
  `tests/env.test.ts` still asserts the Neon env shape.
- Run `npm run lint`, `npm run typecheck`, and `npm test` before declaring work
  done; typecheck must be green for the files you touched even while the
  migration has known failures elsewhere.
- Expo SDK APIs change between releases. Check
  `https://docs.expo.dev/versions/v58.0.0/` before using an Expo/React Native
  API. EAS profiles (`development`, `preview`, `production-apk`,
  `production-aab`) live in `eas.json`; the toolchain is not a local dependency.

## Layout

- `src/app/` — Expo Router routes (root is `src/app`)
  - `_layout.tsx` — headerless `Stack` in SafeArea / Theme / Session / Toast
    providers; native loads TTFs here, web does not.
  - `index.tsx` — public landing page + signed-in/guardian redirect gate.
  - `auth.tsx`, `reset-password.tsx`, `guardian-pending.tsx`,
    `guardian-consent.tsx`.
  - `(tabs)/_layout.tsx` — custom `AppShell` (desktop sidebar, mobile bottom
    nav, immersive Reelyx) around a `Slot`, not a Tabs navigator.
  - `(tabs)/home`, `discover`, `reelyx`, `create`, `creator-studio`, `inbox`,
    `chat/[id]`, `profile`, `edit-profile`, `notifications`, `settings`,
    `post/[postId]`, `comments/[postId]`, `follow-requests`,
    `user/[username]` (+ `followers`/`following`), `support` (+ `chat`, `new`,
    `articles/[slug]`, `tickets/[id]`), `reels` (legacy redirect).
  - `admin/` — staff workspace gated by `AdminProvider` -> `AdminGate` ->
    `AdminShell`: `dashboard`, `users`, `posts`, `comments`, `reelyx`,
    `reports`, `tickets`, `notifications`, `community`, `analytics`,
    `administrators`, `roles`, `security`, `audit`, `settings`, `profile`,
    `deletion-requests`, `follow-requests`, `media`, `login`, `index`.
  - `+html.tsx` / `+not-found.tsx` — reserved Expo Router web filenames; keep
    the `+` prefix. `+html.tsx` owns preloaded WOFF2 `@font-face` rules and the
    theme-before-paint script.
- `src/components/` — `AppShell`, `PostCard`, `ProfileView`, `ChatWindow`,
  `ReelyxCommentsSheet`, `Brand`, `ClayCard`, `FollowListScreen`,
  `GlobalLikeButton`, `ui.tsx` primitives (`PressableScale`, `ClayButton`,
  `ClayInput`, `Dialog`, `ToastProvider`, ...), and `admin/`
  (`AdminProvider`, `AdminGate`, `AdminShell`, `AdminUI`, `ContentManager`).
- `src/theme/` — `ThemeProvider` / `useTheme()` tokens; palettes in
  `colors.ts`, brand colors in `brand.ts`.
- `src/lib/` — data/logic helpers. The client uses the first parameter as the
  backend client (`BackendClient | null` or legacy `NeonClient`).
- `convex/` — Convex functions + schema + auth config; `convex/lib/guards.ts`
  is the shared access-control layer.
- `docs/` — `convex-conventions.md` (port guide), `convex-migration.md`
  (stale roadmap), plus Neon-era `NEON.md`, `NEON_MIGRATION.md`,
  `PRODUCTION_READINESS.md`, `ANDROID.md`, `DEMO-DATA.md`,
  `FRIENDS-TESTING.md`. Trust the code over the stale docs.

## Convex model and rules

- `convex/schema.ts` tables: `users` (doubles as the profile; `_id` is the
  profile id everywhere), `posts`, `comments`, `post_likes`, `saved_posts`,
  `post_views`, `follows`, `blocks`, `conversations`, `messages`,
  `notifications`, `reports`, `guardian_consent_requests`, `user_settings`,
  `support_tickets`, `support_ticket_messages`, `help_articles`,
  `account_notices`, `deletion_requests`, `audit_log`, `admin_notes`.
- Access rules live in functions, not the database. `convex/lib/guards.ts`
  provides `requireUser` / `requireUserOrNull` (`ConvexError("UNAUTHENTICATED")`),
  `isStaff`, `followsAccepted`, `areBlocked`, `canSeePost`, `canViewPost`,
  `profileVisibleTo`, `avatarUrlFor`, `authorOf`, `iso`.
- Visibility: only `sensitive_review_status === "safe"` posts are public; the
  author and `is_staff` users can still see their own/pending posts; `flagged`
  stays hidden from `is_minor` viewers. Private profiles require an accepted
  follow. Blocked pairs see nothing of each other. Never loosen these.
- Every staff mutation must re-read `is_staff` / `admin_role` from
  `ctx.db.get(userId)`; never trust client arguments. `users.is_staff` marks
  staff.
- Media is Convex file storage: `api.media.generateUploadUrl` ->
  PUT the bytes -> `api.media.getUrl` / `savePostMedia` / `deleteStorage`.
  Return `{ media_url, poster_url }` resolved with `ctx.storage.getUrl`.
- Auth is `@convex-dev/auth` username-password (`convex/auth.ts`,
  `convex/convex.config.ts`, `setupUsernamePassword`, `createUser` callback in
  `convex/users.ts`).

## Porting conventions (from docs/convex-conventions.md)

- Server: import builders from `./_generated/server`, validators from
  `convex/values`, `api`/`internal` from `./_generated/api`.
  `const user = await requireUser(ctx)`.
- Client: keep every lib function's exported name/signature; replace
  `client: NeonClient` with `client: BackendClient | null`; replace
  `.from()/.rpc()` with `client.query(api.x.y, args)` /
  `client.mutation(api.x.y, args)`. Keep all demo-mode branches.
- Map rows to existing types inside the lib function: `id = doc._id`,
  `created_at = new Date(doc._creationTime).toISOString()`.
- Do not change `convex/schema.ts`, `convex/convex.config.ts`,
  `convex/auth.ts`, `src/lib/convex.ts`, or `_generated/*` as part of ordinary
  feature work — they are shared foundation files. `_generated/*` is codegen
  output.
- `.filter(Boolean)` when composing web style arrays for
  `PressableScale`/`ClayCard`; Hermes Web throws on `null`/`undefined` entries.

## Demo / preview mode

- Intended behavior: no backend -> labelled Preview mode with demo data,
  demo login `admin@admin.com` / `password`, in-memory session, admin locked.
- Actual gate today: `src/lib/demo-data.ts` sets `isDemoMode = !isNeonConfigured`,
  so the app still enters preview mode unless **Neon** is configured, even
  though `EXPO_PUBLIC_CONVEX_URL` is set. Finishing the session/auth port must
  switch this gate to `isConvexConfigured`.
- Local preferences use SecureStore on native and `localStorage` on web via
  `src/lib/storage.ts`. Never import `expo-secure-store` directly in
  screens/components (breaks web).

## Env

- Client (public, embedded in bundles): `EXPO_PUBLIC_CONVEX_URL` (required for
  real data), `EXPO_PUBLIC_CONVEX_SITE_URL` (Convex HTTP Actions origin),
  `EXPO_PUBLIC_APP_URL` (share/SEO origin), plus Neon-era
  `EXPO_PUBLIC_NEON_URL`, `EXPO_PUBLIC_MEDIA_SIGN_URL`,
  `EXPO_PUBLIC_SUPPORT_CHAT_URL`. `.env.example` still documents the Neon set.
- Never put secrets in `EXPO_PUBLIC_*`. `.env` / `.env.*` are gitignored.
- Native release builds still expect `EXPO_PUBLIC_APP_URL` to be a trusted
  HTTPS origin. `npm run check:env` and `docs/ANDROID.md` still validate the
  Neon-era variables; update them when the Convex cutover completes.

## Gotchas

- **Split-brain backend.** A lib module importing `./convex` talks to Convex;
  one importing `./neon` talks to Neon. Mixing clients in one flow (e.g.
  messages on Convex but session on Neon) fails at runtime.
- **`@neon/neon-js` is gone from `package.json` and `node_modules`**, but
  `src/lib/neon.ts` still imports `@neon/neon-js/supabase`, so typecheck and any
  Neon-backed screen fail at import until the port lands or the dependency is
  restored.
- **Generated API is untyped.** `convex/_generated/*` stubs make `api.*`
  effectively `any`; run `npx convex dev` after changing schema/functions.
  Current typecheck errors are migration debt, not a signal to add `any`.
- **Posts are invisible until reviewed.** New posts are `pending`; queries
  expose only `safe` (author/staff exceptions). Don't "fix" by loosening
  guards.
- **Minor safety is server-side.** `users.is_minor` / guardian consent status
  are derived from DOB in `convex/profiles.ts` and `convex/guardian.ts`;
  `is_minor` users never see flagged content and pending minors go through the
  guardian flow.
- **Guardian consent is possession-based**: a 7-day token link; the minor can
  see the token, so it is not identity-verified.
- **Media uploads on native need an ArrayBuffer** (`expo-file-system` `File`),
  never `Blob`/`FormData`; web sends the `File`/`Blob` directly. Delete the
  uploaded storage object if the post insert fails.
- **`src/app/_layout.tsx` imports `../lib/web-crypto-polyfill` first.** Keep
  it first while any Neon Auth code remains; Hermes has no `crypto` global.
- **Native folders are generated (CNG).** `android/` (and `ios/`) are
  gitignored; configure through `app.json`/config plugins, never edit them.
- **Typed routes go stale.** `.expo/types/router.d.ts` is generated by
  `expo start`; "not assignable to type `/...`" for an existing route usually
  means regenerate or delete `.expo/types`.
- **Fonts:** body Plus Jakarta Sans, display Bricolage Grotesque (800 only).
  Web fonts are preloaded WOFF2 in `src/app/+html.tsx`; do not call `useFonts`
  for text fonts on web (duplicate `@font-face` triggers Chrome fallback).
  Native loads TTFs in `_layout.tsx`.
- `app.json` scheme is `looply` while the in-app brand is `TachiReel` —
  relevant to deep links and auth callbacks.
- `dist/` is generated web output and gitignored. Do not edit it.
- Keep `App.tsx`/`index.ts` absent or untouched — they are unused template
  leftovers.

## Reference

- `docs/convex-conventions.md` — current porting rules (read first).
- `docs/convex-migration.md` — staged migration plan (status line is stale).
- `AGENTS.md` / `CLAUDE.md` — agent notes; still Neon-centric, so trust the
  code and this file when they diverge.
- `README.md`, `docs/NEON.md`, `docs/PRODUCTION_READINESS.md` — Neon-era setup.
- `docs/ANDROID.md` — APK/AAB builds, env, install.
- `docs/DEMO-DATA.md`, `docs/FRIENDS-TESTING.md` — demo dataset and tester
  guide (Neon pipeline).
