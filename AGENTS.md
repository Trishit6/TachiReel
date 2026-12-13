# TachiReel project instructions

## Project

TachiReel is an Expo SDK 58 / React Native 0.88 / React 19 app using Expo Router
and TypeScript. Authentication is manual email + password against the Express
backend in `apps/backend/` (MariaDB via Drizzle, JWT sessions, bcrypt hashes).
Backblaze B2 stores all media (avatars, post and Reelyx media, thumbnails,
support attachments). Resend sends email from backend services. The short-video
feature is **Reelyx**; 1:1 voice and video calls are web-only WebRTC. All routes
belong under `src/app/`; `App.tsx` and `index.ts` are unused template files.

Convex and Clerk were removed on 2026-12-13. Do not add them back.

## Commands

Use npm. Before completing a change run:

```bash
npm run lint
npm run typecheck
npm test
npx expo-doctor
npx expo export --platform web
```

- `npm test` runs `node --experimental-strip-types --test tests/*.test.ts`. Run
  one file with `node --experimental-strip-types --test tests/routes.test.ts`.
  Tests are excluded from `tsconfig.json`, import pure `.ts` modules with
  explicit extensions, and do not use Jest. Only root `tests/*.test.ts` files
  are picked up. Tests cover helpers only; there is no component or E2E suite.
- `npm run typecheck` covers the app only: `apps/`, `tests/` and `dist` are
  excluded. Check the backend with
  `./node_modules/.bin/tsc -p apps/backend/tsconfig.json --noEmit`.
- `npm start`, `npm run web|ios|android` first run
  `scripts/free-dev-port.mjs`, which stops only a stale Expo/Metro process on
  port 8081 (`EXPO_DEV_PORT` overrides). Use `npx expo start --clear` for Metro
  cache errors.
- Backend: `npm run check:env` validates public URLs before a release Android
  build (use `-- --no-probe` offline); it rejects localhost and placeholders.
  `npm run build:android` / `build:android:preview` build locally,
  `npm run apk:sign` re-signs, EAS profiles live in `eas.json`; see
  `docs/ANDROID.md`.
- **B2 CORS**: `npm run b2:cors:check` (verify), `npm run b2:cors` (apply). Run
  check → apply → check after any bucket or origin change.
- The Express backend runs with `pnpm --filter @tachireel/backend dev`
  (`tsx watch`) and needs `DB_*`, `JWT_SECRET` and optional `B2_*`,
  `RESEND_API_KEY`, `APP_URL` in `apps/backend/.env`.
- Vercel only runs `expo export --platform web`. Run the checks locally before
  completing work.

## Architecture

- `src/app/_layout.tsx` owns the provider stack: font gate, theme, toast,
  `SessionProvider`, `CallProvider`, message banner, notification popup and
  auth routing. Its first import must remain `../lib/web-crypto-polyfill`
  (Hermes has no `crypto`). `CallProvider` calls `useSession`; keep it inside
  `SessionProvider`. Sessions need `EXPO_PUBLIC_API_URL`; without it the app
  shows a configuration screen and never fakes an account.
- `AuthRouter` centrally redirects guests and account states; `(tabs)/_layout`
  wraps app routes in `AppShell` (desktop sidebar / mobile bottom nav) around a
  `Slot`, not a Tabs navigator. `/support/articles/*` stays public.
- Calls are web-only WebRTC: `src/hooks/useCall.ts` + `src/components/Call/`
  drive the browser peer connection; `apps/backend/src/routes/calls.ts` stores
  calls and call signals for signaling. `isSupported` is false off web; browser
  calls need HTTPS (or localhost), so native call controls stay disabled.
- Admin routes use `AdminProvider -> AdminGate -> AdminShell`; every protected
  route must repeat its own staff/permission check.
- `src/theme/` owns the palette and `useTheme()` tokens. Web fonts are
  preloaded in `src/app/+html.tsx`; native font loading stays in the root
  layout. Do not call `useFonts` for text fonts on web.
- `src/lib/` holds client data helpers. `backend.ts` is the single data client
  (`api`, `backend`, `useQuery`, `useMutation`, `useAuth`, `useConvexAuth`, the
  JWT store, age helpers); `session.tsx` combines the session with the profile;
  `auth.ts` holds register/login/sign-out/password calls; `routes.ts` owns
  typed route helpers; `media.ts` owns uploads and URL resolution;
  `storage.ts` wraps SecureStore/localStorage (never import
  `expo-secure-store` in screens). Add destinations and `*Href` helpers to
  `routes.ts` instead of hardcoding paths.
- `packages/shared/src/db.ts` is the data model (Drizzle). Backend handlers
  live in `apps/backend/src/routes/*.ts`; they resolve the profile from
  `users.clerkUserId = req.auth.userId` and re-check ownership, account status,
  blocking, privacy and staff permissions server-side.
- Posts publish with `sensitive_review_status: "safe"` after their media is
  verified (there is no background review worker). Staff can still flag a post;
  queries only expose `"safe"` rows and re-check audience/block rules.

## Backend and media

- Every uploaded file lives in Backblaze B2: avatars, post and Reelyx media,
  thumbnails and support attachments. Media settings need `B2_KEY_ID`,
  `B2_APPLICATION_KEY`, `B2_BUCKET_NAME`, `B2_REGION` (optional `B2_ENDPOINT`)
  in `apps/backend/.env`.
- **Two buckets exist**: DEV uses `TachiReel`, PROD uses `TachiReel-key`. The
  CORS script (`.env.admin`) must list both via
  `B2_BUCKET_NAMES=TachiReel-key,TachiReel`.
- Upload size caps, MIME allowlists and B2 key rules live in
  `src/lib/mediaPolicy.ts`. Keep it free of runtime-specific imports.
- Never trust an object key as authorization; check ownership, bucket and
  references server-side.
- Caps: avatars 5 MiB, support attachments 10 MiB, post/Reelyx 50 MiB. Upload
  requests use a two-minute timeout; do not claim unrestricted video support.
- Native reads use `expo-file-system` `File(...).arrayBuffer()`; web uses
  `Blob`/`File`. Keep browser globals guarded. Delete failed or replaced
  uploads only after confirming no profile, post, thumbnail or support row
  still references them.

## Auth, environment, and platforms

- Public client values: `EXPO_PUBLIC_API_URL` (required),
  `EXPO_PUBLIC_APP_URL`. Never put secrets in `EXPO_PUBLIC_*`; Expo embeds them
  in bundles. Optional call TURN values are `EXPO_PUBLIC_TURN_URL`,
  `EXPO_PUBLIC_TURN_USERNAME` and `EXPO_PUBLIC_TURN_CREDENTIAL`, read in
  `useCall.ts`.
- Server-only values live in `apps/backend/.env`: `DB_HOST`, `DB_PORT`,
  `DB_USER`, `DB_PASSWORD`, `DB_NAME`, `JWT_SECRET`, `JWT_EXPIRES_IN`,
  `CORS_ORIGIN`, `APP_URL`, `RESEND_API_KEY`, `EMAIL_FROM`, `B2_*`.
- `POST /api/v1/auth/register`, `/auth/login` and `/auth/username-available`
  are the only public routes. Everything else under `/api/v1` needs a Bearer
  token; the token subject is the local `users.id`. A manual account stores its
  own id in the legacy `users.clerkUserId` column so existing route lookups
  keep working. Change the column name and every query together if you rename
  it.
- Passwords are hashed with `bcryptjs` (12 rounds) and never logged. A change
  request that adds a new auth path must also add it to `PUBLIC_ROUTES` only if
  it is meant to be anonymous.
- Web output is static (`app.json`). Dynamic routes export `generateMetadata`;
  client-only static routes export `generateStaticParams` returning `[]`. Keep
  `+html.tsx`/`+not-found.tsx`.
- Native folders are generated and gitignored; configure `app.json` and config
  plugins, not `android/`/`ios/`.

## Data layer

- `src/lib/backend.ts` maps a dotted feature name (`api.posts.feed` becomes
  `"posts.feed"`) to one REST route in its `ROUTES` table. A screen that calls a
  name with no route gets a `NOT_MIGRATED` error and an empty state, never a
  crash or fake data.
- Porting a feature means: add the route row, then adjust the screen if the
  response shape differs from the old Convex document. Keep request and
  response keys snake_case to match the screens.
- `useQuery`, `useMutation` and `backend.watchQuery` keep the old Convex call
  shapes so screens do not need rewrites.
- Demo data (`src/lib/demo-data.ts`) is used only when `EXPO_PUBLIC_API_URL` is
  unset. Do not add fake data or success-shaped fallbacks for a configured
  backend.

## Gotchas

- "Route not assignable" for an existing path usually means stale typed routes;
  restart `expo start` or regenerate `.expo/types`.
- `docs/convex-conventions.md` and `docs/convex-migration.md` describe the
  removed Convex backend; trust the code when they conflict.
- React Native Web style arrays must not contain `null`/`undefined`; filter them
  before passing to `PressableScale`, `ClayCard`, etc.
- `expo lint` runs the React Compiler rules. Reading a ref inside an element
  built before `return` fails with "Cannot access refs during render"; build it
  inline in the returned JSX or store the value in state.
- `app.json` scheme is still `looply` while the brand is TachiReel; deep links
  depend on that value.
- The landing screen keeps only the bottom safe-area edge and adds
  `paddingTop: insets.top + 8` to the header container. Never stack both.

## Review and change discipline

Read the installed SDK documentation before relying on version-specific Expo,
React Native or Express APIs. Preserve existing behavior and theme tokens,
prefer shared helpers, keep changes focused, and run the relevant checks. Do not
add fake data or success-shaped fallbacks for unavailable backend features.

`knowledge.md` is the longer project map; verify it against config and code
before relying on it. `CLAUDE.md` just imports this file.
