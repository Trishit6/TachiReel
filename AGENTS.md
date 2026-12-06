# AGENTS.md

## Project

`TachiReel` (package `tachireel`) is an Expo SDK 58 / React Native 0.88 social
app with a minor-safety onboarding flow and a staff admin workspace. The
entrypoint is `expo-router/entry`; all routes live in `src/app/` (root layout:
`src/app/_layout.tsx`, which wires Theme/Session/Toast providers and a headerless
`Stack`). `App.tsx` and `index.ts` are unused template leftovers — do not add
code there.

The backend is **Neon** (Data API + Neon Auth) with **Cloudflare R2** for media.
There is no Supabase code, SQL, or configuration left.

## Commands

Package manager is npm (`package-lock.json`; no bun.lock).

```bash
npm start                        # Expo dev server
npm run web                      # dev server, browser
npm run ios                      # iOS simulator
npm run android                  # Android emulator
npm run lint                     # expo lint
npm run typecheck                # tsc --noEmit
npm run verify:rbac              # throwaway local PostgreSQL RBAC + feature assertions
npm run seed:super-admin         # server-side admin@admin.com role bootstrap
npm run media:dev                # R2 signer Worker locally
npm run media:deploy             # deploy the R2 signer Worker
npx expo install <package>       # add deps; never npm install directly
npx expo-doctor                  # dependency/config health check
npx expo export --platform web   # static web export into dist/
```

Run both `npm run lint` and `npm run typecheck` before declaring work done. There
is no test runner configured: `jest` is in `package.json` but has no config or
tests. Do not look for `npm test`.

`tsconfig.json` excludes `functions/`, `workers/`, and `neon/`. The Deno support
function is checked against Deno APIs (`Deno.serve`, `Deno.env`,
`https://esm.sh/...`), not Node. The R2 Worker is a Cloudflare Worker
(`export default { fetch }`). SQL in `neon/` is not typechecked.

Expo SDK APIs change between releases. Before using an Expo/React Native API,
check the SDK 58 docs at `https://docs.expo.dev/versions/v58.0.0/` or the index at
`https://docs.expo.dev/llms.txt`; don't answer from memory. EAS is not configured
(no `eas.json`).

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
- `src/lib/` — Neon/data helpers (`neon`, `media`, `posts`, `reelyx`,
  `messages`, `support`, `support-content`, `admin`, `upload`, `session.tsx`,
  `demo-data`, `demo-session`, `search`, `share`, `site`/`seo`, `speech`,
  `format`, `storage`).
- Responsive web is a first-class target: sidebar at >=820px, mobile bottom nav
  below, and Reelyx becomes immersive on mobile. Verify both narrow and desktop
  layouts for UI changes.
- Web output is `static` (`app.json`). Routes export `generateMetadata`; dynamic
  routes also export `generateStaticParams` (list real params for static pages,
  return `[]` for client-only routes). `src/lib/site.ts` is the single source for
  `SITE_ORIGIN` (from `EXPO_PUBLIC_APP_URL`, default `http://localhost:8081`).
  `public/sitemap.xml`, `robots.txt`, and `llms.txt` are hand-maintained and use
  the local origin.
- Typed routes are enabled (`experiments.typedRoutes`); `.expo/types` is generated
  by `expo start`.
- `neon/` — `schema.sql` (fresh setup), `admin_schema.sql` (additive),
  `admin_rbac_v2.sql` (additive RBAC v2), `features_v3.sql` (additive features),
  `privacy_v4.sql` (additive privacy/follow requests), `privacy_v5.sql` (blocking,
  reports, self-service account deletion), `tests/rbac_local.sql`,
  `tests/features_local.sql`, `tests/privacy_local.sql`,
  `tests/privacy_v5_local.sql`.
- `workers/media/` — Cloudflare Worker that presigns R2 uploads/downloads and
  deletes, verifying Neon Auth JWTs.
- `functions/tachireel-support-chat/` — Deno support assistant; verifies the
  caller's Neon Auth JWT, owns chat storage, and needs server-only secrets.

## Backend and auth

- Neon is optional at runtime. `src/lib/neon.ts` exports `neon = null` unless
  `EXPO_PUBLIC_NEON_URL` is set; guard calls (`neon?.…` / `isNeonConfigured`)
  and keep the "Preview mode" labeling. The client uses
  `@neon/neon-js/supabase`, whose Supabase-compatible adapter keeps the
  `signInWithPassword`/`getUser`/`onAuthStateChange`/`from` call shapes.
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
- Auth call shapes are Supabase-compatible except `updateUser({ password })`
  (unsupported). Use `src/lib/auth.ts` (`changePassword`, `resetPassword`); the
  reset screen reads the `token` query param from the Better Auth email link.
- `functions/tachireel-support-chat/` is a Deno function, deployed separately,
  and requires `DATABASE_URL`, `NEON_AUTH_JWKS_URL`, and server-only
  `SUPPORT_AI_API_KEY` (optional `SUPPORT_AI_MODEL`); never use `EXPO_PUBLIC_*`
  for them. Missing config shows setup guidance plus article/FAQ fallback, never
  simulated AI replies.
- Env: `.env.example` defines `EXPO_PUBLIC_NEON_URL`,
  `EXPO_PUBLIC_MEDIA_SIGN_URL`, `EXPO_PUBLIC_SUPPORT_CHAT_URL`,
  `EXPO_PUBLIC_APP_URL`, the unused
  `EXPO_PUBLIC_MUX_PLAYBACK_DOMAIN`, and the server-only support secrets.

## Gotchas

- **Posts are invisible until reviewed.** New posts default to
  `sensitive_review_status = 'pending'`, but RLS only exposes `'safe'` posts. A
  newly created post will not appear in feeds until a moderation/service-role step
  flips it. Don't "fix" this by loosening RLS.
- **Private media needs signed URLs.** `avatars`, `post-media`, and
  `support-attachments` are prefixes in one private R2 bucket. Use
  `createSignedUrl(s)`, never public URLs. `post-media` reads are allowed only
  for posts marked `'safe'`.
- **Native uploads need ArrayBuffer.** R2/S3 rejects `File`/`Blob`/`FormData` on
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
- `workers/media/README.md` covers R2 presigning.
- `functions/tachireel-support-chat/README.md` covers the support assistant.
- `knowledge.md` has the full route-by-route and schema notes; this file
  condenses them. Trust the code and config over either file.
