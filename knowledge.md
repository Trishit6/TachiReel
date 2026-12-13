# Project knowledge

Last checked against the code on 2026-12-13. `AGENTS.md` is the instruction
file; this note is the longer map.

## What this is

`TachiReel` is an Expo SDK 58 / React Native 0.88 / React 19 social app:
photo feed, **Reelyx** short-video feed, minor-safety onboarding with guardian
consent, creator tools, help center, web-only 1:1 WebRTC calls, and a staff
admin workspace. Routes live in `src/app/` (root layout
`src/app/_layout.tsx`). Web is a static Expo export served by Vercel
(`vercel.json`). `App.tsx` and the root `index.ts` are unused template
leftovers.

**Convex and Clerk were removed on 2026-12-13.** Authentication is now manual
email + password against the Express backend, and every data call goes through
`src/lib/backend.ts`.

- `src/lib/backend.ts` is the single data client. It exports `api`, `backend`,
  `useQuery`, `useMutation`, `useAuth`, `useConvexAuth` (old names kept so
  screens did not need rewriting), the JWT store, and the age helpers.
- `api.anything.anything` resolves to the dotted name `anything.anything`. The
  `ROUTES` table in `src/lib/backend.ts` maps a dotted name to one REST call.
  A name that is missing from `ROUTES` throws `NOT_MIGRATED` instead of
  crashing the screen. **Porting a feature = adding its rows to `ROUTES`.**
  Today only `users.me`, `users.authCheck` and `users.usernameAvailable` are
  mapped.
- `EXPO_PUBLIC_API_URL` is the backend base URL. When it is unset the app shows
  a configuration screen and never fakes a session.
- `apps/backend/` is the backend: Express 4 + TypeScript, MariaDB via Drizzle
  ORM, Socket.io, JWT sessions (`jose` + `jsonwebtoken`), `bcryptjs` password
  hashes, B2/local uploads, Docker. Routes mount under `/api/v1`.
- `packages/shared/` holds the Drizzle schema (`db.ts`) and shared types.
- `docker-compose.yml`, `deploy.sh`, `nginx/`, `init-db/` support the Express
  stack locally and in production.

## Commands

The root app uses npm (`package-lock.json`); the workspace also has
`pnpm-workspace.yaml` and `pnpm-lock.yaml`, and CI
(`.github/workflows/ci-cd.yml`) uses pnpm.

```bash
npm install
npm start                         # Expo dev server (frees stale Metro port 8081)
npm run web | ios | android
npm run lint                      # expo lint
npm run typecheck                 # tsc --noEmit (app only; apps/ and tests/ excluded)
npm test                          # node --experimental-strip-types --test tests/*.test.ts
npm run check:env                 # validate public URLs (-- --no-probe offline)
npm run build:android[:preview]   # local APK build
npm run apk:sign
npm run b2:cors | b2:cors:check   # B2 bucket CORS apply / verify
```

Also useful: `npx expo-doctor`, `npx expo export --platform web`,
`npx expo start --clear`.

Express backend (`apps/backend/`): `dev` (`tsx watch`), `build`, `start`,
`typecheck`, `db:generate|migrate|push|studio`, `test` (vitest). Its routes need
`JWT_SECRET`, the `DB_*` values, and optionally `RESEND_API_KEY`/`EMAIL_FROM`,
`APP_URL`, `B2_*`.

`tests/` (root, `*.test.ts`, run by `node --test`): `auth-routing`,
`avatar-crop`, `env`, `hydration`, `media-errors`, `media-policy`, `media-url`,
`no-legacy-upload-url`, `playback`, `presence`, `reply-snippet`, `routes`,
`signup-validation`, `username`, `web-crypto`. Tests import pure `.ts` modules
with explicit `.ts` extensions.

## Layout

- `src/app/` — routes. `_layout.tsx` owns the provider stack: font gate, theme,
  toast, `SessionProvider`, `CallProvider`, banner, popup, `AuthRouter`.
  `AuthRouter` redirects guests and account states; `(tabs)/_layout` wraps app
  routes in `AppShell` (desktop sidebar / mobile bottom nav) around a `Slot`.
  `/support/articles/*` stays public.
- `src/lib/` — data helpers: `backend.ts` (client), `session.tsx` (JWT +
  profile), `auth.ts` (register/login/sign-out/password), `routes.ts` (typed
  hrefs), `media.ts` (uploads, B2 presign, private media), `mediaPolicy.ts`
  (size/MIME rules), `storage.ts` (SecureStore/localStorage), `demo-data.ts`
  (preview content, only when no backend URL).
- `src/components/` — `ui.tsx` primitives, `AppShell`, `AuthRouter`, `Brand`,
  `Call/`, chat/comments/post components, `admin/`.
- `src/hooks/` — `useCall.ts` (web WebRTC), `usePushNotifications.ts`,
  `useResolvedMediaUrl.ts`, `useHydrated.ts`.
- `src/theme/` — palette and `useTheme()` tokens.
- `apps/backend/src/` — `config/`, `db/`, `middleware/` (`auth.ts` JWT,
  `error.ts`), `routes/` (auth, users, posts, comments, conversations,
  messages, notifications, media, search, reelyx, follows, blocks, calls,
  support, admin), `socket/`, `services/`, `utils/`.
- `docs/` — `ANDROID.md`, `PRODUCTION_READINESS.md`, `DEMO-DATA.md`,
  `EMAIL.md`, `ops/`. `convex-conventions.md` and `convex-migration.md` describe
  the removed Convex backend; treat them as history.

## Auth rules

- `POST /api/v1/auth/register` creates the account (bcrypt hash, 12 rounds) and
  returns `{ token, user }`. `POST /api/v1/auth/login` does the same for an
  existing password. `GET /api/v1/auth/me` returns the current profile.
- The middleware stores the local `users.id` in `req.auth.userId`. Routes
  resolve the profile with `users.clerkUserId = req.auth.userId`, so a manual
  account stores its own id in that legacy column at registration.
- `POST /auth/register`, `/auth/login` and `/auth/username-available` are the
  only public routes; everything else under `/api/v1` needs a Bearer token.
- The client keeps the JWT in SecureStore (native) or localStorage (web) under
  `tachireel.session`. Never trust client checks: repeat ownership, status,
  blocking and staff checks in every handler.

## Media

- Every uploaded file lives in Backblaze B2: avatars, post and Reelyx media,
  thumbnails and support attachments.
- Caps live in `src/lib/mediaPolicy.ts`: avatars 5 MiB, support attachments
  10 MiB, post/Reelyx 50 MiB.
- Private reads go through the backend `/media` route. Avatars are the only
  public objects.
- Native reads use `expo-file-system`; web uses `Blob`/`File`. Keep browser
  globals guarded.

## Environment

- Public: `EXPO_PUBLIC_API_URL` (required), `EXPO_PUBLIC_APP_URL`,
  `EXPO_PUBLIC_POSTHOG_*`, optional `EXPO_PUBLIC_TURN_*` call values.
- Server (`apps/backend/.env`): `DB_*`, `JWT_SECRET`, `JWT_EXPIRES_IN`,
  `CORS_ORIGIN`, `APP_URL`, `RESEND_API_KEY`, `EMAIL_FROM`, `B2_*`.
- Never put secrets in `EXPO_PUBLIC_*`; Expo embeds them in bundles.

## Gotchas

- `app.json` scheme is still `looply` while the brand is TachiReel; deep links
  depend on that value.
- Native folders are generated and gitignored; configure `app.json`, not
  `android/`/`ios/`.
- `tsconfig.json` includes only the app: `apps/`, `tests/` and `dist` are
  excluded, so `npm run typecheck` does not cover the backend. Run
  `./node_modules/.bin/tsc -p apps/backend/tsconfig.json --noEmit` for it.
- React Native Web style arrays must not contain `null`/`undefined`; filter them
  before passing to `PressableScale`, `ClayCard`, etc.
- `expo lint` runs the React Compiler rules; a ref read inside a mapped element
  declared before `return` fails with "Cannot access refs during render".
- Welcome/landing screen uses `SafeAreaView edges={['bottom']}` plus
  `paddingTop: insets.top + 8` — never both a top safe-area edge and an inset
  padding.
