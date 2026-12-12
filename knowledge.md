# Project knowledge

## What this is

`TachiReel` (package `tachireel`) is an Expo SDK 58 / React Native 0.88 /
React 19 social app: photo feed, **Reelyx** short-video feed, minor-safety
onboarding with guardian consent, creator tools, help/support center, 1:1
web-only WebRTC calls, and a staff admin workspace. Entrypoint is
`expo-router/entry`; all routes live in `src/app/`. Web is a first-class
target: static export (`app.json` -> `web.output: "static"`) with SEO metadata
and a responsive shell (sidebar >= 820px, mobile bottom nav below).

`App.tsx` / `index.ts` are unused template leftovers — do not add code there.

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
npm run backend:dev               # npx convex dev (select deployment, push, regen)
npm run backend:deploy            # npx convex deploy
npx expo install <package>        # add deps with SDK-compatible versions
npx expo-doctor                   # dependency/config health check
npx expo export --platform web    # static web export into dist/
npx expo start --clear            # restart Metro after cache/module errors
npm run check:env                 # validate public URLs before a release build
npm run build:android             # local APK build (+ env check)
npm run build:android:preview     # build with Preview mode, no env check
npm run apk:sign                  # re-sign a built APK
```

- `start`/`web`/`ios`/`android` first run `scripts/free-dev-port.mjs`, which
  stops only a stale Expo/Metro `expo start` from this repo on port 8081.
  Override with `EXPO_DEV_PORT`.
- `npm test` runs `node --experimental-strip-types --test tests/*.test.ts`.
  The 14 files are `auth-routing`, `avatar-crop`, `call-signaling`,
  `convex-auth`, `env`, `media-errors`, `media-policy`,
  `no-legacy-upload-url`, `playback`, `presence`, `routes`,
  `signup-validation`, `username`, `web-crypto` (no Jest). Tests import pure
  `.ts` modules with explicit extensions, and `tests/` is excluded from
  `tsconfig.json`. Only root `tests/*.test.ts` files are picked up, so new
  tests must not be nested.
- Run `npm run lint`, `npm run typecheck`, `npm test`,
  `npx expo-doctor`, and `npx expo export --platform web` before declaring
  work done. There is no CI; Vercel only runs the web export.
- Expo SDK APIs change between releases. Check
  `https://docs.expo.dev/versions/v58.0.0/` before relying on a version-specific
  Expo/React Native API, and `node_modules/convex/docs/` before Convex work.
  EAS profiles (`development`, `preview`, `production-apk`, `production-aab`)
  live in `eas.json`; the EAS toolchain is not a local dependency.

## Layout

- `src/app/` — Expo Router routes (root is `src/app`)
  - `_layout.tsx` — font gate, Clerk, `ConvexProviderWithClerk`, theme, toast,
    session, calls, and message banner providers. Its **first import must stay
    `../lib/web-crypto-polyfill`** (Hermes has no `crypto`). Web skips text
    `useFonts`; the Feather icon font still loads through `expo-font`.
  - `index.tsx` — public landing page + signed-in/guardian redirect gate.
  - `auth.tsx`, `reset-password.tsx`, `guardian-pending.tsx`,
    `guardian-consent.tsx`.
  - `(tabs)/_layout.tsx` — custom `AppShell` (desktop sidebar, mobile bottom
    nav, immersive Reelyx) around a `Slot`, not a Tabs navigator.
  - `(tabs)/`: `home`, `discover`, `reelyx`, `create`, `creator-studio`,
    `inbox`, `chat/[id]`, `call`, `profile`, `edit-profile`, `notifications`,
    `settings`, `post/[postId]`, `comments/[postId]`, `follow-requests`,
    `user/[username]` (+ `followers`/`following`), `support` (+ `chat`, `new`,
    `articles/[slug]`, `tickets/[id]`), `reels` (legacy redirect to Reelyx).
  - `admin/` — staff workspace gated by `AdminProvider` -> `AdminGate` ->
    `AdminShell` in `admin/_layout.tsx`: `dashboard`, `users`, `posts`,
    `comments`, `reelyx`, `reports`, `tickets`, `notifications`, `community`,
    `analytics`, `administrators`, `roles`, `security`, `audit`, `settings`,
    `profile`, `deletion-requests`, `follow-requests`, `media`, `login`,
    `index`.
  - `+html.tsx` / `not-found.tsx` — reserved Expo Router web filenames.
    `+html.tsx` owns preloaded WOFF2 `@font-face` rules and the theme-before-paint
    script.
- `src/components/` — `AppShell`, `AuthRouter`, `PostCard`, `ProfileView`,
  `ChatWindow`, `MediaImage`, `MessageBanner`, `ReelyxCommentsSheet`,
  `ShareSheet`, `AvatarCropModal`, `Brand`, `ClayCard`, `ui.tsx` primitives
  (`PressableScale`, `ClayButton`, `ClayInput`, `Dialog`, `ToastProvider`, ...),
  `Call/` (web WebRTC UI), `hero/`, and `admin/` (`AdminProvider`,
  `AdminGate`, `AdminShell`, `AdminUI`, `ContentManager`).
- `src/hooks/` — `useCall.ts` (web WebRTC), `usePushNotifications.ts`,
  `useResolvedMediaUrl.ts`.
- `src/theme/` — `ThemeProvider` / `useTheme()` tokens; palettes in
  `colors.ts`, brand colors in `brand.ts`. Body type is Plus Jakarta Sans;
  display type is Bricolage Grotesque (800 only).
- `src/lib/` — data/logic helpers. Each data module takes the backend client
  (`BackendClient | null`) as its first argument and calls
  `client.query(api.x.y, args)` / `client.mutation(...)`. Notable:
  `convex.ts` (single client; `backend`, `BackendClient`, `api`, `isDemoMode`),
  `convex-auth.ts`, `session.tsx`, `routes.ts` (typed `*Href` helpers),
  `media.ts` + `upload.ts` + `media-url.ts` + `media-errors.ts` +
  `media-quality.ts`, `avatar-crop.ts` (+ `avatar-crop-image.ts`), `posts.ts`,
  `reelyx.ts`, `messages.ts`, `presence.ts`, `admin.ts`, `creator.ts`,
  `moderation.ts`, `lifecycle.ts`, `support.ts` + `support-content.ts`,
  `search.ts`, `share.ts`, `site.ts`/`seo.ts`, `format.ts`, `storage.ts`,
  `likes.ts` + `like-store.ts` + `use-like-action.ts`, `playback.ts` +
  `playback-prefs.ts`, `like-sound.ts`, `speech.ts`, `push-token.ts`,
  `signup-validation.ts`, `username.ts`, `auth-routing.ts`, `ids.ts`,
  `a11y.ts`, `posthog.ts`, `env.ts`, `demo-data.ts`, `demo-session.ts`,
  `web-crypto.ts` + `web-crypto-polyfill.ts`.
- `convex/` — backend: `schema.ts`, `auth.config.ts`, `users.ts`, `profiles.ts`,
  `posts.ts`, `comments.ts`, `follows.ts`, `reelyx.ts`, `messages.ts`,
  `notifications.ts`, `moderation.ts`, `lifecycle.ts`, `guardian.ts`,
  `support.ts`, `search.ts`, `settings.ts`, `admin.ts`, `media.ts`, `b2.ts`
  (`"use node"` presigned B2), `http.ts` (authenticated private-media
  delivery), `email.ts`, `crons.ts`, `pushTokens.ts`, `pushActions.ts`,
  `calls/` (`actions.ts`, `mutations.ts`, `queries.ts`, `schema.ts`,
  `helpers.ts`, `validation.ts`, `crons.ts`), and `lib/` (`guards.ts`,
  `storage.ts`, `mediaPolicy.ts`, `mediaCleanup.ts`, `notifications.ts`,
  `usernames.ts`). `_generated/*` is codegen output.
- `scripts/` — ops scripts: `build-android-apk.mjs`, `check-public-env.mjs`,
  `free-dev-port.mjs`, `sign-apk.mjs`.
- `docs/` — `convex-migration.md` (migration status/gaps),
  `convex-conventions.md`, `ANDROID.md`, `PRODUCTION_READINESS.md`,
  `DEMO-DATA.md`, `EMAIL.md`, and `FRIENDS-TESTING.md`. Trust the code over
  older notes.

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
- **Media: Backblaze B2 object storage.** `convex/b2.ts` issues presigned PUTs
  and verifies objects with HEAD; `convex/media.ts` keeps owner-bound
  `media_uploads` rows. Every file (avatars, posts, Reelyx, thumbnails, support
  attachments) lives in a private B2 bucket. Reads go through the `/media` HTTP
  action, which rechecks visibility, then proxies a one-minute signed B2 GET.
  Avatars are the only public objects. Size caps and MIME allowlists live in
  `convex/lib/mediaPolicy.ts` (imported by client and Convex; keep it free of
  runtime-specific imports).
- **Email: Resend** (`convex/email.ts`).
- **Calls**: web-only WebRTC. `src/hooks/useCall.ts` + `src/components/Call/`
  drive the peer connection; `convex/calls/` stores `calls` and `call_signals`
  as signaling. `isSupported` is false off web; browser calls need HTTPS or
  localhost, so native call controls stay disabled. Optional TURN values are
  `EXPO_PUBLIC_TURN_URL`, `EXPO_PUBLIC_TURN_USERNAME`,
  `EXPO_PUBLIC_TURN_CREDENTIAL`.
- **Push notifications**: `expo-notifications` + `convex/pushTokens.ts` /
  `pushActions.ts`; `usePushNotifications` runs inside `SessionProvider`.
- **Analytics: PostHog** (`posthog-react-native`) via `src/lib/posthog.ts`; it
  is skipped when no project token is set.
- `EXPO_PUBLIC_CONVEX_URL` and `EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY` are required
  at runtime; when either is missing the app shows a "needs its backend" screen
  (there is no offline backend). `src/lib/convex.ts` exports `backend`
  (`ConvexReactClient | null`), `isConvexConfigured`, `isDemoMode`, `api`.

## Convex model and access rules

- Tables (`convex/schema.ts`): `users` (profile; `_id` is the profile id),
  `posts`, `comments`, `post_likes`, `comment_likes`,
  `support_ticket_attachments`, `media_uploads`, `saved_posts`, `post_views`,
  `follows`, `blocks`, `conversations`, `messages`, `conversation_reads`,
  `notifications`, `reports`, `guardian_consent_requests`, `user_settings`,
  `support_tickets`, `support_ticket_messages`, `help_articles`,
  `account_notices`, `deletion_requests`, `audit_log`, `admin_notes`,
  `email_throttle`, plus call tables in `convex/calls/schema.ts`.
- Access rules live in functions, not the database. Helpers in
  `convex/lib/guards.ts`: `requireUser` / `requireUserOrNull`
  (`ConvexError("UNAUTHENTICATED")`), `clerkUserId`, `userByIdentity`,
  `isStaff`, `followsAccepted`, `areBlocked`, `canSeePost`, `canViewPost`,
  `profileVisibleTo`, `avatarUrlFor`, `authorOf`, `iso`.
- Visibility: only `sensitive_review_status === "safe"` posts are exposed by
  queries; new posts are written as `safe` once their media is verified, and
  staff can flag them later. The author and staff also see non-safe rows;
  `flagged` stays hidden from `is_minor` viewers. Post audience and a protected
  author profile require an accepted follow. Blocked pairs see nothing of each
  other. Never loosen these.
- Every staff mutation must re-read `is_staff` / `admin_role` from
  `ctx.db.get(userId)`; never trust client arguments. Staff mutations append an
  `audit_log` row.
- New posts are published `safe` when their verified media is attached; there
  is no background approval worker, so `pending` would make uploads invisible.

## Conventions

- Server: import builders from `./_generated/server`, validators from
  `convex/values`, `api`/`internal` from `./_generated/api`; start handlers with
  `const user = await requireUser(ctx)`.
- Client: keep lib function exported names/signatures; use
  `client: BackendClient | null`; map rows inside the lib function
  (`id = doc._id`, `created_at = new Date(doc._creationTime).toISOString()`).
- Add destinations and `*Href` helpers to `src/lib/routes.ts` instead of
  hardcoding paths.
- Do not change `convex/schema.ts`, `convex/auth.config.ts`,
  `convex/convex.config.ts`, `src/lib/convex.ts`, or `_generated/*` as part of
  ordinary feature work — they are shared foundation files. Run
  `npx convex dev` after any schema/function change to regenerate `_generated/`.
- `.filter(Boolean)` when composing web style arrays for
  `PressableScale`/`ClayCard`; React Native Web throws on `null`/`undefined`
  entries.
- Native reads use `expo-file-system` `File(...).arrayBuffer()`; web uses
  `Blob`/`File`. Keep browser globals guarded.

## Demo / preview mode

- Without `EXPO_PUBLIC_CONVEX_URL` (or the Clerk key) the app shows a backend
  configuration / Preview screen instead of real data. Preview data never
  persists real accounts and never grants admin access.
- `src/lib/demo-data.ts` provides sample content gated on
  `isDemoMode = !isConvexConfigured`, labelled as preview data. Admin data is
  never available in Preview mode.
- Local preferences use SecureStore on native and `localStorage` on web via
  `src/lib/storage.ts`. Never import `expo-secure-store` directly in
  screens/components (breaks web).

## Env

- Client (public, embedded in bundles): `EXPO_PUBLIC_CONVEX_URL` (required),
  `EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY` (required for auth),
  `EXPO_PUBLIC_CONVEX_SITE_URL` (required for authenticated private-media
  delivery), `EXPO_PUBLIC_APP_URL` (share/SEO origin; must be the real deployed
  HTTPS site, never the Convex URL), optional PostHog
  `EXPO_PUBLIC_POSTHOG_PROJECT_TOKEN` / `EXPO_PUBLIC_POSTHOG_HOST`, optional
  TURN values, plus unused `EXPO_PUBLIC_MUX_PLAYBACK_DOMAIN`.
- Server-only (set with `npx convex env set`, never in `.env` client vars):
  `CLERK_JWT_ISSUER_DOMAIN`, `APP_URL`, `RESEND_API_KEY`, `EMAIL_FROM`, and the
  B2 media settings `B2_KEY_ID`, `B2_APPLICATION_KEY`, `B2_BUCKET_NAME`,
  `B2_REGION` (optional `B2_ENDPOINT`).
- `npm run check:env` validates public URLs/reachability before a release
  Android build; it fails until `EXPO_PUBLIC_APP_URL` is a real deployed HTTPS
  origin. Use `-- --no-probe` when offline.
- Never put secrets in `EXPO_PUBLIC_*`. `.env` / `.env.*` are gitignored.

## Gotchas

- **Posts are visible to their audience immediately after verified upload.**
  Queries expose only `safe` rows (author/staff exceptions); staff flagging is
  the moderation path. Don't "fix" visibility by loosening guards.
- **Minor safety is server-side.** `users.is_minor` / guardian consent status
  are derived from DOB in `convex/users.ts` / `convex/profiles.ts` /
  `convex/guardian.ts`; `is_minor` users never see flagged content, and minor
  signup starts `pending_guardian` with a private profile.
- **Guardian consent is possession-based**: a 7-day token link; the minor can
  see the token, so it is not identity-verified.
- **Media uploads on native need an ArrayBuffer** (`expo-file-system` `File`),
  never `FormData`; web sends the `File`/`Blob` directly. Delete the uploaded B2
  object if the post insert fails (`convex/lib/mediaCleanup.ts`).
- **Private media must use the authenticated `/media` action.** Never expose a
  B2 object key as authorization or return a direct bucket URL for private posts
  or support attachments. Upload requests use a two-minute timeout; caps are
  avatars 5 MiB, support 10 MiB, post/Reelyx 50 MiB.
- **`src/app/_layout.tsx` imports `../lib/web-crypto-polyfill` first.** Hermes
  has no `crypto` global; keep it first. `CallProvider` calls `useSession`, so
  it must stay inside `SessionProvider`.
- **Calls are web-only.** `isSupported` is false off web; browser calls need
  HTTPS (or localhost). Do not enable native call controls.
- **`_generated/*` is codegen output.** Regenerate bindings with
  `npx convex codegen` (or `npx convex dev`); do not hand-edit them or use casts
  to silence errors.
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
- Media IDs are B2 object keys (`<bucket>/<user>/<id>.<ext>`). Pre-migration
  Convex storage ids remain readable through the legacy branches, but new
  uploads are B2 only. Old assets can be re-uploaded without a schema change.

## Known gaps

See `docs/convex-migration.md` for migration boundaries and verification status.
Highlights:
Creator Studio collections/playlists are not implemented; the AI support
assistant has no backend (falls back to articles/tickets); email password reset
is not wired (password changes happen in Settings); admin custom
roles/templates/settings persistence and media bucket audit report the gap
instead of showing invented data; `EXPO_PUBLIC_APP_URL` must be supplied before
release builds pass `npm run check:env`.

## Reference

- `docs/convex-migration.md` — current architecture and migration boundaries.
- `docs/convex-conventions.md` — porting rules.
- `README.md`, `docs/ANDROID.md` — setup/build/deploy.
- `AGENTS.md` — current project instructions.
