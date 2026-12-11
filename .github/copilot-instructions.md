# TachiReel Copilot Instructions

## Project state

TachiReel is an Expo SDK 58 / React Native 0.88 / React 19 app using Expo Router,
Clerk authentication, and Convex as the current backend. The web app is a static
Expo export. `App.tsx` and `index.ts` are unused template leftovers; routes belong
under `src/app/`.

The short-video feature is named **Reelyx**. Prefer Reelyx terminology and existing
Reelyx route helpers rather than introducing `reel(s)`.

## Commands

Use npm. Install dependencies with `npm install`; add app dependencies through
`npx expo install <package>`, never by editing only the manifest.

```bash
npm start
npm run web
npm run ios
npm run android
npm run lint
npm run typecheck
npm test
npx expo export --platform web
npx expo start --clear
npm run backend:dev
npm run backend:deploy
npm run check:env
npm run build:android
npm run build:android:preview
```

Run `npm run lint`, `npm run typecheck`, and `npm test` before declaring work
complete. Tests are `node:test` files and can be run individually:

```bash
node --experimental-strip-types --test tests/routes.test.ts
node --experimental-strip-types --test tests/env.test.ts
node --experimental-strip-types --test tests/playback.test.ts
node --experimental-strip-types --test tests/username.test.ts
node --experimental-strip-types --test tests/web-crypto.test.ts
```

Tests are outside `tsconfig.json` and import pure `.ts` modules with explicit
extensions. Jest is not used.

## Architecture

- `src/app/` contains all Expo Router routes. `src/app/_layout.tsx` owns the
  provider stack: font gate, Clerk, Convex/Clerk integration, theme, toast,
  session, auth routing, and the headerless `Stack`.
- `(tabs)/_layout.tsx` wraps `Slot` in `AppShell` and protects app routes with
  Convex Clerk auth. `/support/articles/*` remains public. `AuthRouter` centrally
  redirects guest and account-state flows; screens may retain loading states but
  must not render protected data before auth resolves.
- `src/components/` contains shared UI and feature surfaces.
  `src/components/admin/` contains the staff workspace. `src/theme/` owns the
  editorial palette and `useTheme()` type/tokens.
- `src/lib/` contains client data and integration helpers. `convex.ts` is the
  single Convex client; `session.tsx` combines Clerk identity with the `api.users.me`
  profile; `routes.ts` owns typed route helpers; `media.ts` owns Backblaze B2
  uploads/URL resolution.
- `convex/schema.ts` is the application data model. Feature modules in
  `convex/*.ts` expose typed queries/mutations/actions. The schema and functions
  are the authorization boundary: do not add permissive client-side checks as a
  substitute for server-side identity, account, privacy, or staff checks.
- Admin routes use `AdminProvider -> AdminGate -> AdminShell`. Staff and permission
  checks must be repeated in every Convex admin function.
- Web output is static (`app.json` `web.output: "static"`). `dist/` is generated
  and gitignored. Vercel must build with
  `npx expo export --platform web` and serve `dist/`.

## Convex conventions

Before changing Convex code, read `node_modules/convex/docs/what-to-use-when.md`,
then the relevant guide under `node_modules/convex/docs/`. Current implementation
details may differ from older Convex APIs.

- Use generated `api` members from `convex/_generated/api` and schema types.
  Update generated code by running `npx convex dev`, not by manually editing
  `_generated/`.
- Mutations are transactions. Add schema indexes for application queries and use
  `ctx.db.get`/indexes rather than SQL-style assumptions. Convex has no array
  indexes or array joins; use a join table where needed.
- Keep authorization inside Convex functions. Read Clerk identity through
  `ctx.auth.getUserIdentity()` and resolve the TachiReel user record. Re-check
  account state and privacy/access for every sensitive read or write.
- New posts remain `sensitive_review_status: "pending"` and must be exposed only
  after a staff moderation action marks them `"safe"`; do not bypass moderation
  in client queries.
- Private or sensitive media must be resolved through owner-bound
  `media_uploads` records and `api.media.getUrl`; never expose a direct B2 bucket
  URL or treat an object key as authorization.
- Native media reads use `expo-file-system` `File(...).arrayBuffer()`; web uses
  `Blob`/`File`. Preserve this platform split and delete uploaded media when a
  post/profile mutation fails.

## Auth and cross-platform conventions

- `EXPO_PUBLIC_CONVEX_URL` and `EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY` are required
  for a connected app. Without them, `_layout.tsx` intentionally shows the
  backend-configuration screen; this is not an offline mode.
- Never put secrets in `EXPO_PUBLIC_*`. Backend secrets belong in the Convex
  dashboard or `npx convex env set`.
- `EXPO_PUBLIC_APP_URL` is the deployed public web origin, not the Convex or
  Clerk endpoint.
- Keep browser globals guarded for React Native; use
  `Platform.OS === "web"` or `typeof window/document/navigator !== "undefined"`.
- Do not import `expo-secure-store` directly in screens/components. Use
  `src/lib/storage.ts` for local preferences.
- Web must not call `useFonts` at runtime for text fonts. Fonts are preloaded in
  `src/app/+html.tsx`; native font loading remains in the root layout.
- When composing React Native Web style arrays, filter `null`/`undefined` entries
  before passing them to components.
- Dynamic routes export `generateMetadata`; static client-only routes should
  export `generateStaticParams` with `[]`. Preserve the `+` prefix on reserved
  Expo web files such as `+html.tsx` and `+not-found.tsx`.

## Repository boundaries

- Do not add code to `App.tsx` or `index.ts`.
- The root layout is the provider and font-loading boundary; avoid duplicating
  Clerk, Convex, theme, or toast setup in route layouts.
- Native folders (`ios/`, `android/`) are generated and gitignored. Configure
  native behavior through `app.json` and Expo config plugins.
- Vercel static output must include the root `dist/index.html` and preserve Expo
  assets under `_expo/` and `assets/`.
