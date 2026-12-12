# TachiReel project instructions

## Project

TachiReel is an Expo SDK 58 / React Native 0.88 / React 19 app using Expo Router and TypeScript. Clerk is the identity provider; Convex is the application backend and database; Backblaze B2 stores all media (avatars, post and Reelyx media, thumbnails, support attachments); Resend sends email from trusted Convex functions. The short-video feature is **Reelyx**; 1:1 voice and video calls are web-only WebRTC. All routes belong under `src/app/`; `App.tsx` and `index.ts` are unused template files.

## Commands

Use npm. Before completing a change run:

```bash
npm run lint
npm run typecheck
npm test
npx expo-doctor
npx expo export --platform web
```

- `npm test` runs `node --experimental-strip-types --test tests/*.test.ts`. Run one file with `node --experimental-strip-types --test tests/routes.test.ts`. Tests are excluded from `tsconfig.json`, import pure `.ts` modules with explicit extensions, and do not use Jest. Only root `tests/*.test.ts` files are picked up, so new tests must not be nested. Tests cover helpers only; there is no component or E2E suite.
- `npm start`, `npm run web|ios|android` first run `scripts/free-dev-port.mjs`, which stops only a stale Expo/Metro process on port 8081 (`EXPO_DEV_PORT` overrides). Use `npx expo start --clear` for Metro cache errors.
- Backend: `npm run backend:dev` (`convex dev`) selects a deployment, pushes functions/schema, and regenerates bindings; `npm run backend:deploy` publishes. `npx convex codegen` only regenerates bindings. Review schema compatibility before deploying.
- `npm run check:env` validates public URLs and reachability before a release Android build (use `-- --no-probe` offline); it rejects localhost and placeholder values. `npm run build:android` / `build:android:preview` build locally, `npm run apk:sign` re-signs, and EAS profiles live in `eas.json`; see `docs/ANDROID.md`.
- **B2 CORS management**: `npm run b2:cors:check` (verify), `npm run b2:cors` (apply), `npm run b2:preflight` (no-cred preflight check for PUT/GET/HEAD + evil origin). Run `b2:cors:check` → `b2:cors` → `b2:cors:check` (must pass) after any bucket or origin change.
- No CI workflow is checked in; Vercel only runs `expo export --platform web`. Run the checks locally before completing work.

## Architecture

- `src/app/_layout.tsx` owns the provider stack: font gate, Clerk, Convex with Clerk auth, theme, toast, session, calls, message banner, and auth routing. Its first import must remain `../lib/web-crypto-polyfill` (Hermes has no `crypto`). `CallProvider` calls `useSession`; keep it inside `SessionProvider`.
- `AuthRouter` centrally redirects guests and account states; `(tabs)/_layout` wraps app routes in `AppShell` (desktop sidebar / mobile bottom nav) around a `Slot`, not a Tabs navigator. `/support/articles/*` stays public.
- Calls are web-only WebRTC: `src/hooks/useCall.ts` + `src/components/Call/` drive the browser peer connection, and `convex/calls/` stores `calls` and `call_signals` as signaling. `isSupported` is false off web; browser calls need HTTPS (or localhost), so native call controls stay disabled.
- Admin routes use `AdminProvider -> AdminGate -> AdminShell`; every protected Convex function must repeat its own staff/permission check.
- `src/theme/` owns the palette and `useTheme()` tokens. Web fonts are preloaded in `src/app/+html.tsx`; native font loading stays in the root layout. Do not call `useFonts` for text fonts on web.
- `src/lib/` holds client data helpers. `convex.ts` is the single Convex client (`backend`, `BackendClient`, `api`, `isDemoMode`); `session.tsx` combines Clerk identity with the Convex profile; `routes.ts` owns typed route helpers; `media.ts` owns uploads and URL resolution; `storage.ts` wraps SecureStore/localStorage (never import `expo-secure-store` in screens). Add destinations and `*Href` helpers to `routes.ts` instead of hardcoding paths.
- `convex/schema.ts` is the data model; `convex/*.ts` expose queries, mutations, and actions. Start handlers with `requireUser`/`requireUserOrNull` from `convex/lib/guards.ts`, resolve the profile by Clerk subject, and re-check ownership, account status, blocking, privacy, and staff permissions server-side.
- Posts publish as `sensitive_review_status: "safe"` after their media is verified (there is no background review worker). Staff can still flag a post; queries only expose `"safe"` rows and re-check audience/block rules in guards.

## Convex and media

- Every uploaded file lives in Backblaze B2: avatars, post and Reelyx media, thumbnails and support attachments. `convex/b2.ts` (`"use node"`) issues a presigned PUT, then verifies the object with HEAD before the file can be referenced. It requires `B2_KEY_ID`, `B2_APPLICATION_KEY`, `B2_BUCKET_NAME`, `B2_REGION` (optional `B2_ENDPOINT`) in Convex env vars.
- **Two buckets exist**: DEV uses `TachiReel`, PROD uses `TachiReel-key`. Both are listed in `SUPPORTED_B2_BUCKET_NAMES` (`convex/lib/mediaPolicy.ts`). The CORS script (`.env.admin`) must list both via `B2_BUCKET_NAMES=TachiReel-key,TachiReel`.
- Upload size caps, MIME allowlists, and B2 key rules live in `convex/lib/mediaPolicy.ts`, imported by both the client and Convex. Keep it free of runtime-specific imports.
- Every upload creates an owner-bound `media_uploads` record. Never trust an object key as authorization; check the upload record, bucket, owner and references server-side (`convex/lib/storage.ts`).
- Reads go through the `/media` HTTP action (`convex/http.ts`). It re-checks visibility, then proxies a one-minute presigned B2 GET. Avatars are the only public objects; post/support media and fresh uploads require a signed-in viewer. `ctx.storage.getUrl()` remains only for legacy Convex-storage rows.
- Caps: avatars 5 MiB, support attachments 10 MiB, post/Reelyx 50 MiB. Upload requests use a two-minute timeout; do not claim unrestricted video support.
- Native reads use `expo-file-system` `File(...).arrayBuffer()`; web uses `Blob`/`File`. Keep browser globals guarded. Delete failed or replaced uploads only after confirming no profile, post, thumbnail, or support row still references them.

## Auth, environment, and platforms

- Public client values: `EXPO_PUBLIC_CONVEX_URL`, `EXPO_PUBLIC_CONVEX_SITE_URL` (required for private media), `EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY`, `EXPO_PUBLIC_APP_URL`. Never put secrets in `EXPO_PUBLIC_*`; Expo embeds them in bundles. Optional call TURN values are `EXPO_PUBLIC_TURN_URL`, `EXPO_PUBLIC_TURN_USERNAME`, and `EXPO_PUBLIC_TURN_CREDENTIAL` (public bundle values, read in `useCall.ts`; not listed in `.env.example`).
- Server-only values go in Convex environment variables (`npx convex env set`): `CLERK_JWT_ISSUER_DOMAIN`, `APP_URL`, `RESEND_API_KEY`, `EMAIL_FROM`, and the `B2_*` media settings. The Clerk JWT template used by Convex is `convex`.
- Without Convex/Clerk values the app shows a backend-configuration screen or Preview data; it must never grant admin access or persist real accounts.
- Web output is static (`app.json`). Vercel builds with `npx expo export --platform web` and serves `dist/` (gitignored; do not edit). Dynamic routes export `generateMetadata`; client-only static routes export `generateStaticParams` returning `[]`. Keep `+html.tsx`/`+not-found.tsx`.
- Native folders are generated and gitignored; configure `app.json` and config plugins, not `android/`/`ios/`.
- `app.json` scheme is still `looply` while the brand is TachiReel; deep links and Clerk callbacks depend on that value.

## Gotchas

- "Route not assignable" for an existing path usually means stale typed routes; restart `expo start` or regenerate `.expo/types`.
- `docs/convex-conventions.md` and `docs/convex-migration.md` predate the B2 post-media split; trust the code when they conflict.
- React Native Web style arrays must not contain `null`/`undefined`; filter them before passing to `PressableScale`, `ClayCard`, etc.
- `convex/_generated/*` is codegen output; regenerate it, never hand-edit.
- **Production avatar CORS failure**: PROD Convex uses bucket `TachiReel-key` (not `TachiReel`). The CORS script (`.env.admin`) must include both buckets in `B2_BUCKET_NAMES` and the admin key must have `listBuckets` + `writeBuckets` on both. Run `npm run b2:cors:check` → `npm run b2:cors` → `npm run b2:cors:check` after adding the prod bucket.

## Review and change discipline

Read the installed SDK documentation before relying on version-specific Expo, React Native, or Convex APIs. Preserve existing behavior and theme tokens, prefer shared helpers, keep changes focused, and run the relevant checks. Do not add fake data or success-shaped fallbacks for unavailable backend features.

`knowledge.md` is a longer project map, but its lists have drifted (it predates calls and undercounts tests); verify against config and code. `CLAUDE.md` just imports this file.

<!-- BEGIN:convex-agent-rules -->

## This is NOT the Convex you know

<!-- prettier-ignore -->
This version of Convex may differ from your training data: APIs, conventions and recommended components may all have changed. Before writing any Convex code, read `node_modules/convex/docs/what-to-use-when.md` first, then the relevant guide in `node_modules/convex/docs/`. They match the installed version.

`node_modules/convex/docs/index.md` lists every page.

`npx convex dev` adds this block back if it's removed, so commit it with your work.

<!-- To turn this off, run npx convex ai-files disable. -->
<!-- END:convex-agent-rules -->