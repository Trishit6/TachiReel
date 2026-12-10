# Project knowledge

## What this is

`TachiReel` (package `tachireel`) is an Expo SDK 58 / React Native 0.88 social
app: photo feed, **Reelyx** short-video feed, minor-safety onboarding with
guardian consent, creator tools, help/support center, and a staff admin
workspace. Entrypoint is `expo-router/entry`; all routes live in `src/app/`.
Web is a first-class target: static export (`app.json` -> `web.output: "static"`)
with SEO metadata and a responsive shell (sidebar >= 820px, mobile bottom nav
below).

`App.tsx` / `index.ts` are unused template leftovers — do not add code there.

## Backend

- **Convex** (`dev:colorful-bear-5`): `convex/` holds the schema, queries,
  mutations and actions. `convex/schema.ts` defines the model; the `users` table
  doubles as the profile (`_id` is the profile id used everywhere).
- **Clerk** auth (`@clerk/expo`): `src/app/_layout.tsx` mounts `ClerkProvider`
  wrapped in `ConvexProviderWithClerk`; `convex/auth.config.ts` validates the
  Clerk `convex` JWT template (`CLERK_JWT_ISSUER_DOMAIN` set on the deployment).
  `src/lib/session.tsx` combines Clerk's session with the profile from
  `api.users.me`. Clerk owns credentials/password/session; `convex/users.ts`
  owns the app profile (`completeProfile` derives DOB/minor/consent/status).
- **Media: Cloudflare R2** (S3-compatible), presigned server-side in
  `convex/media.ts` + `convex/lib/r2.ts`. The app never sees R2 credentials:
  `createUploadUrl` returns a short-lived presigned PUT URL, and every read goes
  through `getUrl`, which re-applies visibility rules. Buckets:
  `avatars`, `post-media`, `support-attachments`.
- **Email: Resend** (`convex/email.ts`).
- `EXPO_PUBLIC_CONVEX_URL` and `EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY` are required
  at runtime; when either is missing the app shows a "needs its backend" screen
  (there is no offline backend). `src/lib/convex.ts` exports `backend`
  (`ConvexReactClient | null`), `isConvexConfigured`, `isDemoMode`, `api`.

## Commands

Package manager is npm (`package-lock.json`). Run `npm install` on a fresh clone.

```bash
npm install                       # install deps
npm start                         # Expo dev server (frees stale Metro port 8081)
npm run web                       # dev server, browser
npm run ios                       # iOS simulator
npm run android                   # Android emulator
npm run lint                      # expo lint
npm run typecheck                 # tsc --noEmit
npm test                          # node:test unit tests in tests/
npm run backend:dev               # npx convex dev (push functions, regen _generated)
npm run backend:deploy            # npx convex deploy
npx expo install <package>        # add deps with SDK-compatible versions
npx expo-doctor                   # dependency/config health check
npx expo export --platform web    # static web export into dist/
npx expo start --clear            # restart Metro after cache/module errors
npm run check:env                 # validate public URLs before a release build
npm run build:android             # local APK build + sign
npm run build:android:preview     # same build, no backend (Preview), no env check
npm run apk:sign                  # re-sign a built APK
npx eas-cli build -p android --profile production-apk   # APK; see docs/ANDROID.md
```

- `start`/`web`/`ios`/`android` first run `scripts/free-dev-port.mjs`, which
  stops only a stale Expo/Metro `expo start` from this repo on port 8081.
  Override with `EXPO_DEV_PORT`.
- `npm test` runs `node --experimental-strip-types --test tests/*.test.ts`
  (`env`, `playback`, `routes`, `web-crypto`). Tests import pure `.ts` modules
  with explicit extensions; `tests/` is excluded from `tsconfig.json`.
- Run `npm run lint`, `npm run typecheck`, and `npm test` before declaring work
  done.
- Expo SDK APIs change between releases. Check
  `https://docs.expo.dev/versions/v58.0.0/` before using an Expo/React Native
  API. EAS profiles (`development`, `preview`, `production-apk`,
  `production-aab`) live in `eas.json`; the EAS toolchain is not a local
  dependency.

## Layout

- `src/app/` — Expo Router routes (root is `src/app`)
  - `_layout.tsx` — headerless `Stack` inside SafeArea / Theme / Session / Toast
    providers; `web-crypto-polyfill` imported first; native loads TTFs here,
    web does not.
  - `index.tsx` — public landing page + signed-in/guardian redirect gate.
  - `auth.tsx`, `reset-password.tsx`, `guardian-pending.tsx`,
    `guardian-consent.tsx`.
  - `(tabs)/_layout.tsx` — custom `AppShell` (desktop sidebar, mobile bottom
    nav, immersive Reelyx) around a `Slot`, not a Tabs navigator.
  - `(tabs)/`: `home`, `discover`, `reelyx`, `create`, `creator-studio`,
    `inbox`, `chat/[id]`, `profile`, `edit-profile`, `notifications`,
    `settings`, `post/[postId]`, `comments/[postId]`, `follow-requests`,
    `user/[username]` (+ `followers`/`following`), `support` (+ `chat`, `new`,
    `articles/[slug]`, `tickets/[id]`), `reels` (legacy redirect to Reelyx).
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
  `colors.ts`, brand colors in `brand.ts`. Body type is Plus Jakarta Sans;
  display type is Bricolage Grotesque (800 only).
- `src/lib/` — data/logic helpers. Each data module takes the backend client
  (`BackendClient | null`) as its first argument and calls
  `client.query(api.x.y, args)` / `client.mutation(...)`. Notable:
  `convex.ts`, `env.ts`, `session.tsx`, `media.ts`, `upload.ts`, `posts.ts`,
  `reelyx.ts`, `messages.ts`, `admin.ts`, `creator.ts`, `moderation.ts`,
  `lifecycle.ts`, `support.ts`, `search.ts`, `share.ts`, `site.ts`/`seo.ts`,
  `format.ts`, `storage.ts`, `routes.ts`, `likes.ts` + `like-store.ts` +
  `use-like-action.ts`, `playback.ts` + `playback-prefs.ts`, `like-sound.ts`,
  `a11y.ts`, `demo-data.ts`, `demo-session.ts`.
- `convex/` — backend: `schema.ts`, `auth.config.ts`, `users.ts`, `profiles.ts`,
  `posts.ts`, `comments.ts`, `follows.ts`, `reelyx.ts`, `messages.ts`,
  `notifications.ts`, `moderation.ts`, `lifecycle.ts`, `guardian.ts`,
  `support.ts`, `search.ts`, `settings.ts`, `admin.ts`, `media.ts` (storage),
  `r2.ts` (object deletion action), `email.ts`, and `lib/guards.ts` (shared
  access control). `_generated/*` is codegen output.
- `scripts/` — ops scripts: `build-android-apk.mjs`, `check-public-env.mjs`,
  `free-dev-port.mjs`, `sign-apk.mjs`.
- `docs/` — `CONVEX-MIGRATION.md` (current migration status/gaps),
  `convex-conventions.md` (porting rules), plus `convex-migration.md`,
  `ANDROID.md`, and Neon-era docs (`NEON.md`, `NEON_MIGRATION.md`,
  `PRODUCTION_READINESS.md`, `DEMO-DATA.md`, `FRIENDS-TESTING.md`). Trust the
  code and `CONVEX-MIGRATION.md` over the stale docs.

## Convex model and access rules

- Tables (`convex/schema.ts`): `users` (profile), `posts`, `comments`,
  `post_likes`, `comment_likes`, `saved_posts`, `post_views`, `follows`,
  `blocks`, `conversations`, `messages`, `notifications`, `reports`,
  `guardian_consent_requests`, `user_settings`, `support_tickets`,
  `support_ticket_messages`, `help_articles`, `account_notices`,
  `deletion_requests`, `audit_log`, `admin_notes`.
- Access rules live in functions, not the database. Helpers in
  `convex/lib/guards.ts`: `requireUser` / `requireUserOrNull`
  (`ConvexError("UNAUTHENTICATED")`), `clerkUserId`, `userByIdentity`,
  `isStaff`, `followsAccepted`, `areBlocked`, `canSeePost`, `canViewPost`,
  `profileVisibleTo`, `avatarUrlFor`, `authorOf`, `iso`.
- Visibility: only `sensitive_review_status === "safe"` posts are public; the
  author and staff can see their own/pending posts; `flagged` stays hidden from
  `is_minor` viewers. Private profiles require an accepted follow. Blocked pairs
  see nothing of each other. Never loosen these.
- Every staff mutation must re-read `is_staff` / `admin_role` from
  `ctx.db.get(userId)`; never trust client arguments. Staff mutations append an
  `audit_log` row.
- New posts start `pending`; a staff moderation step flips them to `safe`.

## Conventions

- Server: import builders from `./_generated/server`, validators from
  `convex/values`, `api`/`internal` from `./_generated/api`; start handlers with
  `const user = await requireUser(ctx)`.
- Client: keep lib function exported names/signatures; use
  `client: BackendClient | null`; map rows inside the lib function
  (`id = doc._id`, `created_at = new Date(doc._creationTime).toISOString()`).
- Do not change `convex/schema.ts`, `convex/auth.config.ts`,
  `convex/convex.config.ts`, `src/lib/convex.ts`, or `_generated/*` as part of
  ordinary feature work — they are shared foundation files. Run
  `npx convex dev` after any schema/function change to regenerate `_generated/`.
- `.filter(Boolean)` when composing web style arrays for
  `PressableScale`/`ClayCard`; Hermes Web throws on `null`/`undefined` entries.

## Demo / preview mode

- Without `EXPO_PUBLIC_CONVEX_URL` (or the Clerk key) the app shows a
  "needs its backend" screen; there is no offline session.
- `src/lib/demo-data.ts` provides sample content gated on
  `isDemoMode = !isConvexConfigured`, labelled as preview data. Admin data is
  never available in Preview mode.
- Local preferences use SecureStore on native and `localStorage` on web via
  `src/lib/storage.ts`. Never import `expo-secure-store` directly in
  screens/components (breaks web).

## Env

- Client (public, embedded in bundles): `EXPO_PUBLIC_CONVEX_URL` (required),
  `EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY` (required for auth),
  `EXPO_PUBLIC_CONVEX_SITE_URL` (optional, Convex HTTP Actions origin),
  `EXPO_PUBLIC_APP_URL` (share/SEO origin; must be the real deployed HTTPS site,
  never the Convex URL), plus unused `EXPO_PUBLIC_MUX_PLAYBACK_DOMAIN`.
- Server-only (set with `npx convex env set`, never in `.env` client vars):
  `CLERK_JWT_ISSUER_DOMAIN`, `APP_URL`, `RESEND_API_KEY`, `EMAIL_FROM`,
  `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`,
  optional `R2_PUBLIC_BASE_URL`.
- Never put secrets in `EXPO_PUBLIC_*`. `.env` / `.env.*` are gitignored.

## Gotchas

- **Posts are invisible until reviewed.** New posts are `pending`; queries
  expose only `safe` (author/staff exceptions). Don't "fix" by loosening guards.
- **Minor safety is server-side.** `users.is_minor` / guardian consent status
  are derived from DOB in `convex/users.ts` / `convex/profiles.ts` /
  `convex/guardian.ts`; `is_minor` users never see flagged content, and minor
  signup starts `pending_guardian` with a private profile.
- **Guardian consent is possession-based**: a 7-day token link; the minor can
  see the token, so it is not identity-verified.
- **Media uploads on native need an ArrayBuffer** (`expo-file-system` `File`),
  never `Blob`/`FormData`; web sends the `File`/`Blob` directly. Delete the
  uploaded R2 object if the post insert fails.
- **Private media needs presigned/signed access.** Never build public URLs for
  post media or support attachments; read through `api.media.getUrl`.
- **`src/app/_layout.tsx` imports `../lib/web-crypto-polyfill` first.** Hermes
  has no `crypto` global; keep it first.
- **`_generated/*` is untyped stub output** until `npx convex dev` runs, so
  `api.*` can be effectively `any`. Don't add `any` to silence real errors.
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
  relevant to deep links and Clerk callbacks.
- `dist/` is generated web output and gitignored. Do not edit it.
- `@neon/*` / Neon code is fully gone from `src/` and from all data modules.

## Known gaps

See `docs/CONVEX-MIGRATION.md` for the authoritative list. Highlights:
Creator Studio collections/playlists are not implemented; the AI support
assistant has no backend (falls back to articles/tickets); email password reset
is not wired (password changes happen in Settings); admin custom
roles/templates/settings persistence and media bucket audit report the gap
instead of showing invented data; `EXPO_PUBLIC_APP_URL` must be supplied before
release builds pass `npm run check:env`.

## Reference

- `docs/CONVEX-MIGRATION.md` — current architecture, done items and gaps.
- `docs/convex-conventions.md` — porting rules.
- `README.md`, `docs/ANDROID.md` — setup/build/deploy.
- `AGENTS.md` / `CLAUDE.md` — agent notes; partly Neon-centric, so trust the
  code and this file when they diverge.
