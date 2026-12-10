# TachiReel project instructions

## Project

TachiReel is an Expo SDK 58 / React Native 0.88 / React 19 app using Expo Router.
The authentication provider is Clerk; Convex is the application backend,
database, and native file storage; Resend is used by trusted Convex functions
for email. The short-video feature is **Reelyx**. All routes belong under
`src/app/`; `App.tsx` and `index.ts` are unused template files.

## Commands

Use npm. Run these checks before completing application changes:

```bash
npm run lint
npm run typecheck
npm test
npx expo-doctor
npx expo export --platform web
```

Use `npx expo install <package>` for Expo app dependencies. `npm test` runs
`node:test` files in `tests/`. Use `npx convex codegen` to regenerate the
generated TypeScript bindings; it does not deploy functions. Deploy only to the
intended Convex deployment after reviewing schema compatibility.

## Architecture

- `src/app/_layout.tsx` owns the provider stack: font gate, Clerk, Convex with
  Clerk auth, theme, toast, session, auth routing, and the headerless router
  stack. Theme consumers must remain below the root `ThemeProvider` during web
  static rendering as well as native rendering.
- `(tabs)/_layout.tsx` wraps app routes in `AppShell`; the mobile bottom
  navigation includes direct Home, Discover, Inbox, Create, Reelyx, and Profile
  destinations. `/support/articles/*` remains public.
- `src/components/` contains shared UI and feature components.
  `src/components/admin/` contains staff UI. Admin authorization must be
  repeated inside every protected Convex function; client gates are not the
  security boundary.
- `src/theme/` owns the palette and `useTheme()` tokens. Web fonts are
  preloaded in `src/app/+html.tsx`; native font loading remains in the root
  layout.
- `src/lib/` contains client data and integration helpers. `src/lib/convex.ts`
  is the single Convex client; `session.tsx` combines Clerk identity with the
  Convex profile; `routes.ts` owns typed route helpers; `media.ts` owns native
  storage uploads and URL resolution.
- `convex/schema.ts` is the application data model. Feature modules in
  `convex/*.ts` expose typed queries, mutations, actions, and subscriptions.
  Derive the acting user from `ctx.auth.getUserIdentity()` and resolve the
  application profile server-side. Re-check ownership, account status,
  blocking, privacy, and staff permissions for every sensitive operation.
- New posts remain `sensitive_review_status: "pending"` and must only become
  visible after moderation marks them `"safe"`.

## Convex media

- New uploads use `ctx.storage.generateUploadUrl()`, raw HTTP POST, and a
  follow-up authenticated mutation that stores the returned `Id<"_storage">`.
- Validate the uploader, upload ownership, MIME allowlist, and file size in
  Convex. New media references must be Convex storage IDs; do not treat legacy
  object keys or external URLs as a fallback.
- Resolve public profile pictures with `ctx.storage.getUrl()`. Convex storage
  URLs are bearer-accessible; private post and support media must go through
  the authenticated `/media` HTTP action and re-check access on every request.
- Delete replaced or failed uploads only after checking that no profile, post,
  thumbnail, or support attachment still references them.
- Native file reads use `expo-file-system` `File(...).arrayBuffer()`; web uses
  `Blob`/`File`. Keep browser globals guarded for React Native.
- The upload endpoint has a two-minute request timeout. The app caps avatar
  uploads at 5 MiB and post/Reelyx uploads at 50 MiB; do not claim unrestricted
  video upload support.

## Auth, environment, and platforms

- `EXPO_PUBLIC_CONVEX_URL`, `EXPO_PUBLIC_CONVEX_SITE_URL`,
  `EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY`, and `EXPO_PUBLIC_APP_URL` are public
  client values. Never place secrets in `EXPO_PUBLIC_*`.
- Set `CLERK_JWT_ISSUER_DOMAIN`, `RESEND_API_KEY`, and other backend secrets in
  Convex environment variables. The Clerk token template used by Convex is
  named `convex`.
- Without configured Clerk and Convex values, Preview mode does not persist
  real account data and must never grant admin access.
- Use `Platform.OS === "web"` or `typeof` guards around browser-only APIs.
  Filter `null`/`undefined` from React Native Web style arrays.
- Web output is static (`app.json`); Vercel must build with
  `npx expo export --platform web` and serve `dist/`. Dynamic routes export
  `generateMetadata`; client-only static routes export
  `generateStaticParams` returning `[]`.
- Keep reserved Expo web files named `+html.tsx` and `+not-found.tsx`.
- Native folders are generated and gitignored. Configure native behavior in
  `app.json` and config plugins, not generated folders.

## Review and change discipline

Read the installed SDK documentation before relying on version-specific Expo,
React Native, or Convex APIs. Preserve existing behavior and theme tokens,
prefer shared helpers, keep changes focused, and run the relevant checks. Do
not add fake data or success-shaped fallbacks for unavailable backend features.

<!-- BEGIN:convex-agent-rules -->

## Installed Convex API

Before writing Convex code, read `node_modules/convex/docs/what-to-use-when.md`
and the relevant guide under `node_modules/convex/docs/`. Installed-version
documentation takes precedence over memory or older examples.

<!-- END:convex-agent-rules -->
