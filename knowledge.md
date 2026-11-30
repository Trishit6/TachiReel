# Project knowledge

## What this is

`TachiReel` (package `tachireel`) is an Expo SDK 58 / React Native 0.88 social app with a minor-safety onboarding flow, a public help center, and a staff admin workspace. The entrypoint is `expo-router/entry`; every route lives in `src/app/`. The short-video feed is **Reelyx** (the old `/reels` route is only a redirect). Web is a first-class target: static export with SEO routes and a responsive shell.

Core structure:

- `src/app/` — Expo Router routes (router root is `src/app`)
  - `_layout.tsx` — headerless `Stack` wrapped in SafeArea / Theme / Session / Toast providers; native loads fonts here, web does not
  - `index.tsx` — marketing landing page + session gate
  - `auth.tsx`, `reset-password.tsx` — sign-up/sign-in (DOB, teen detection) and password recovery
  - `guardian-pending.tsx`, `guardian-consent.tsx` — minor waiting screen and the public, token-based guardian review screen
  - `(tabs)/_layout.tsx` — custom `AppShell` (desktop sidebar ≥820px, mobile bottom nav) around a `Slot`, not a Tabs navigator
  - `(tabs)/home.tsx` — main feed; `discover.tsx` explore; `create.tsx` upload/composer; `reelyx.tsx` immersive video feed; `reels.tsx` legacy redirect to `reelyx`
  - `(tabs)/inbox.tsx` + `chat/[id].tsx`, `profile.tsx`, `user/[username].tsx`, `edit-profile.tsx`, `notifications.tsx`, `settings.tsx`, `post/[postId].tsx`, `comments/[postId].tsx`
  - `(tabs)/support/` — help center (`support.tsx`, `chat.tsx`, `new.tsx`, `articles/[slug].tsx`, `tickets/[id].tsx`)
  - `admin/` — staff workspace routes (`dashboard`, `users`, `posts`, `comments`, `reelyx`, `reports`, `tickets`, `roles`, `administrators`, `audit`, `analytics`, `notifications`, `settings`, `profile`, `login`)
- `src/components/` — `AppShell`, `ui.tsx` primitives (incl. `PressableScale`, `ToastProvider`), `ClayCard`, `PostCard`, `ProfileView`, `ChatWindow`, `ReelyxCommentsSheet`, `Brand`, plus `admin/` (`AdminProvider`, `AdminGate`, `AdminShell`, `AdminUI`, `ContentManager`)
- `src/theme/theme.tsx` — `ThemeProvider` / `useTheme()` (mode, resolved palette, type scale, spacing, radii, shadows, motion, reduce motion); palette values in `src/theme/colors.ts`
- `src/lib/` — Supabase/data helpers: `posts`, `reelyx`, `messages`, `admin`, `support`, `support-content`, `upload`, `search`, `share`, `site`, `seo`, `speech`, `format`, `storage`, `demo-data`, `demo-session`, `session.tsx`, `supabase.ts`
- `supabase/` — `schema.sql` (fresh setup), `admin_schema.sql` (additive), `admin_rbac_v2.sql` (additive RBAC v2), `tests/rbac_local.sql`, and the Deno Edge Function `functions/tachireel-support-chat/`

`App.tsx` and `index.ts` are unused template leftovers — do not add code there.

## Design system

- **Warm Editorial × Modern Social.** Light: `#F5F1E9` background, white surfaces, sage accent `#899579`, terracotta secondary `#C98269`. Dark: olive-charcoal `#20221F`/`#30332E` with lighter sage `#A5B294`.
- Body type is **Plus Jakarta Sans**; display type is **Bricolage Grotesque 800**.
- Web fonts are preloaded WOFF2 `@font-face` rules in `src/app/+html.tsx`; native loads TTFs via `useFonts` in the root layout. Never call `useFonts` for text fonts on web — duplicate `@font-face` rules trigger Chrome font fallback.
- Components use semantic tokens (`background`, `surface`, `primaryText`, `muted`, `accent`, `border`, `input`…) plus legacy aliases kept for older screens. Icons are `@expo/vector-icons` (Feather / Ionicons).

## Commands

Package manager is npm (`package-lock.json`; no lockfile for bun/yarn).

```bash
npm install                      # install deps (node_modules is not committed)
npm start                        # Expo dev server
npm run web                      # dev server, browser
npm run ios                      # iOS simulator
npm run android                  # Android emulator
npm run lint                     # expo lint
npm run typecheck                # tsc --noEmit
npm run verify:rbac              # local throwaway PostgreSQL RBAC assertions
npm run seed:super-admin         # server-side admin@admin.com bootstrap (service role)
npm run generate:types           # remote schema -> src/lib/database.types.ts
npx expo install <package>       # add deps with SDK-compatible versions
npx expo-doctor                  # dependency/config health check
npx expo export --platform web   # static web export into dist/
```

Run both `npm run lint` and `npm run typecheck` before declaring work done; both are expected to pass clean. There is no JS unit-test runner configured (`jest` is listed but has no config/tests) — do not look for `npm test`. `tsconfig.json` excludes `supabase/functions/`, so the Deno function is not typechecked by `npm run typecheck`; review it against Deno APIs (`Deno.serve`, `Deno.env`, `https://esm.sh/...`).

Expo SDK APIs change between releases. Check SDK 58 docs (`https://docs.expo.dev/versions/v58.0.0/`) before using an Expo/React Native API. EAS is not configured (no `eas.json`).

## Backend and auth

- Supabase is optional at runtime. `src/lib/supabase.ts` exports `supabase = null` unless `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_ANON_KEY` are set; guard calls (`supabase?.…`) and check `isSupabaseConfigured`.
- Without Supabase the app runs in explicitly labelled **Preview mode** with `src/lib/demo-data.ts` content. Demo login is `admin@admin.com` / `password`; the demo session is in-memory (reload returns to login) and only activates when Supabase is unconfigured. Demo mode never grants admin access — `/admin` stays locked.
- Local preferences use SecureStore on native and `localStorage` on web via `src/lib/storage.ts`. Never import `expo-secure-store` directly in screens/components (breaks web).
- Env (`.env.example`): `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY`, `EXPO_PUBLIC_APP_URL` (share/guardian/SEO origin), `EXPO_PUBLIC_MUX_PLAYBACK_DOMAIN` (currently unused), plus server-only `SUPPORT_AI_API_KEY` / `SUPPORT_AI_MODEL`. See `docs/SUPABASE.md`.
- Migration order: `schema.sql` → `admin_schema.sql` → `admin_rbac_v2.sql`. Only the "Redesign additions" appendix in `schema.sql` is safe to re-apply; the rest is a fresh-setup script.
- Admin roles/permissions are enforced server-side. The UI matrix in `src/lib/admin.ts` must stay in sync with `private.admin_permissions_for_role()`; every admin RPC rechecks permissions in Postgres. Bootstrap the first `super_admin` only with `npm run seed:super-admin` (or the SQL at the bottom of `admin_schema.sql`); there is deliberately no client-side "make admin" path.
- `supabase/functions/tachireel-support-chat/` verifies the caller's JWT, owns chat storage, and needs server-only secrets. Missing config shows setup guidance plus article/FAQ fallback, never simulated AI replies. Deploy with `supabase functions deploy tachireel-support-chat`.

## Gotchas

- **Posts are invisible until reviewed.** New posts default to `sensitive_review_status = 'pending'`, but RLS only exposes `'safe'` posts. A new post will not appear in feeds until moderation/service-role flips it. Don't "fix" this by loosening RLS.
- **Private media needs signed URLs.** `post-media` and `avatars` are private buckets. Use `createSignedUrl(s)`, never public URLs. `post-media` reads are allowed only for posts marked `'safe'`.
- **Native uploads need ArrayBuffer.** Supabase Storage rejects `File`/`Blob`/`FormData` on native: use `new File(uri).arrayBuffer()` from `expo-file-system` (lazy import so web is unaffected), always pass `contentType`, and delete the uploaded object if the `posts` insert fails.
- **Minor safety is enforced in Postgres.** A profile trigger derives `is_minor` from signup metadata `date_of_birth` (missing/invalid DOB rejects signup), and `protect_profile_safety_fields` blocks client updates to DOB, `is_minor`, consent, or account status. Change those only through RPCs.
- **Guardian consent is possession-based.** `request_guardian_consent` (minor), `get_guardian_consent` (anon), `respond_to_guardian_consent` (anon/authenticated) issue a 7-day bearer link. The minor can see the token, so it is not identity-verified.
- **RLS recursion:** never subquery `conversation_members` in its own policy (Postgres `42P17`). Use `private.is_conversation_member(...)`.
- **Inbox depends on RPCs.** `get_my_conversations` must exist or Inbox errors. New threads use `start_conversation` with the `peer_profile_id` parameter; `src/lib/messages.ts` is aligned with the SQL signature.
- **Web style arrays:** when composing styles for `PressableScale`/`ClayCard`, flatten with `.filter(Boolean)`. Hermes Web throws `TypeError: Failed to set an indexed property [0] on 'CSSStyleDeclaration'` when a style array contains `null`/`undefined`.
- **Native folders are generated** (CNG): `ios/` and `android/` are gitignored. Configure via `app.json`/config plugins, never by editing them. Expo Go only has bundled native modules, so native-code deps need a development build.
- **`'expo' is not recognized`:** dependencies are not installed (a fresh clone has no `node_modules`). Run `npm install` first; `npm start` cannot work before that.
- **Metro cache:** after installing packages, an HTTP 500 "Unable to resolve module" usually means restart with `npx expo start --clear`; Metro does not pick up packages installed while running.
- **Web static output:** routes export `generateMetadata`; dynamic routes also export `generateStaticParams` (real params for static pages, `[]` for client-only). `src/lib/site.ts` is the single source for `SITE_ORIGIN`. `public/sitemap.xml`, `robots.txt`, and `llms.txt` are hand-maintained.
- `app.json` scheme is `looply` while the in-app brand is `TachiReel` — relevant for deep links.
- `dist/` is generated web output and is gitignored. Do not edit it.

## Reference

- `README.md` — stack/setup overview.
- `docs/SUPABASE.md` — env vars, migration order, auth redirects, storage policies, generated types, Edge Function secrets, super-admin bootstrap.
- `supabase/functions/tachireel-support-chat/README.md` — support assistant deploy details.
- `AGENTS.md` — agent-facing conventions and the same gotchas.
