# TachiReel Production Readiness

This document describes what was verified in-repo, what is configured by code, and what still requires external infrastructure/credentials.

## Deployment model (inspect before deploying)

- **Web frontend**: Expo Router static web export (`npx expo export --platform web`, output `dist/`). Can be hosted on static hosting/CDN that supports SPA-style fallback for client routes as needed.
- **Mobile app**: Expo/React Native app. EAS profiles live in `eas.json`;
  local and EAS Android builds are documented in `ANDROID.md`.
- **Database/Auth**: Neon PostgreSQL + Neon Data API + Neon Auth. The app uses `@neon/neon-js` (Supabase-compatible adapter) against `EXPO_PUBLIC_NEON_URL`.
- **Media storage**: private Neon Object Storage buckets (`avatars`, `post-media`, `support-attachments`) behind `workers/media` (presign/upload/download/delete).
- **Support assistant**: Deno function `functions/tachireel-support-chat` (separate deployment). Requires server-only secrets.

Do **not** assume frontend and backend deploy to the same platform.

## Required environment variables

### App (public, safe to expose to client bundle)
- `EXPO_PUBLIC_NEON_URL` - Neon Data API/Auth base URL.
- `EXPO_PUBLIC_MEDIA_SIGN_URL` - deployed media signer Worker URL.
- `EXPO_PUBLIC_SUPPORT_CHAT_URL` - deployed support assistant URL.
- `EXPO_PUBLIC_APP_URL` - public app origin (share/guardian/SEO links).

Optional/unused:
- `EXPO_PUBLIC_MUX_PLAYBACK_DOMAIN` - currently unused (Mux not integrated).

### Server-only (never `EXPO_PUBLIC_*`)
- `DATABASE_URL` - Neon Postgres connection string (scripts/support function).
- `NEON_AUTH_JWKS_URL` - Neon Auth JWKS URL (media worker/support function JWT verification).
- `SUPPORT_AI_API_KEY` - support assistant provider key.
- `SUPPORT_AI_MODEL` - optional (default `gpt-4o-mini`).
- Media Worker secrets: `S3_ENDPOINT`, `AWS_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `NEON_AUTH_JWKS_URL`, optional `DATABASE_URL`, optional `APP_ORIGIN`.

## Startup/config behavior

- Missing Neon URL: app runs in explicit Preview mode (demo/local-only behavior). Preview mode never grants admin access.
- Missing media signer: uploads fail with a clear configuration error.
- Missing support assistant config: function returns setup guidance (503), app falls back to help/tickets; no simulated AI replies.
- Malformed public URLs: `src/lib/env.ts` rejects malformed http(s) env values.

## Database migrations (safe order)

Apply in order on an existing database (all additive/idempotent except base schema):
1. `neon/schema.sql` (fresh setup only / base schema)
2. `neon/admin_schema.sql`
3. `neon/admin_rbac_v2.sql`
4. `neon/features_v3.sql`
5. `neon/privacy_v4.sql`
6. `neon/privacy_v5.sql`
7. `neon/perf_v6.sql`
8. `neon/creator_v7.sql`
9. `neon/follows_v8.sql`
10. `neon/lifecycle_v9.sql` (account lifecycle, restrictions, deletion requests)
11. `neon/oversight_v10.sql` (follow-request oversight, media audit permission check)
12. `neon/demo_v11.sql` (optional demo dataset registry; only needed for `scripts/seed-demo.mjs`)

Rules:
- Never reset/drop production data.
- Back up before applying migrations.
- Re-apply only idempotent migrations as documented.
- Verify with `npm run verify:rbac` against a throwaway/local Postgres (never production).

## Backup / recovery (Neon)

- Use Neon project/branch backup/restore/PITR features available to the configured Neon plan/region. Do not claim PITR is enabled without checking the Neon console.
- Before schema changes: create a Neon branch/snapshot backup point.
- Recovery: restore to a new Neon branch, validate, then switch application connection strings.
- Keep `DATABASE_URL` and Neon console access restricted to admins.

## Super Admin / admin security

- `admin@admin.com` is the designated bootstrap Super Admin account.
- Role is stored/checked server-side in Postgres (`admin_roles` + RPC checks). No client-only privilege grant.
- No public admin registration route. `/admin/login` only authenticates existing accounts; access is gated by server-side admin role.
- Initial Super Admin must be created by normal signup, then granted role via server-only `npm run seed:super-admin` with `DATABASE_URL`.
- SQL protects bootstrap Super Admin from admin RPC demotion/deactivation/removal and protects last active Super Admin.
- Admin RPCs require permissions in Postgres; UI permission matrix is not the security boundary.

## Security notes verified in code

- SQL RPCs/functions use parameterized query patterns / plpgsql; client uses PostgREST query builder.
- RLS enabled on core tables; policies gate profile/post/comment/conversation/support access.
- Media worker verifies Neon Auth JWT via JWKS, restricts bucket names, validates/sanitizes paths, requires user-owned path prefix for upload/delete.
- Support function verifies JWT, validates message size/content, rate limits per user, stores chat in DB, keeps AI key server-side.
- No passwords/tokens/private DB creds exposed in `EXPO_PUBLIC_*` vars.

## Release verification checklist

- [ ] `npm run lint`
- [ ] `npm run typecheck`
- [ ] `npm run test`
- [ ] `npm run verify:rbac` (local throwaway Postgres)
- [ ] `npm run verify:demo` (local demo seed/RLS/cleanup, if shipping the demo dataset)
- [ ] `npm run check:env` with the four production URLs
- [ ] `npx expo export --platform web`
- [ ] Apply DB migrations in order on staging/production branch (after backup)
- [ ] Confirm `admin@admin.com` exists and has server-side `super_admin` role
- [ ] Verify sign-in/sign-out/password reset on staging
- [ ] Verify private account/follow request visibility
- [ ] Verify Reelyx playback/mute/volume persistence
- [ ] Verify uploads/downloads with the configured media Worker
- [ ] Verify support assistant/tickets with configured function + secrets
- [ ] Schedule `npm run deletions:run` (or the provided GitHub Action) with a server-only `DATABASE_URL`
- [ ] Redeploy `workers/media` with `DATABASE_URL` and verify `/admin/media`
- [ ] Verify CORS/origins (`APP_ORIGIN`, Neon trusted origins, app URL)

## Rollback

- Web: redeploy previous static export/build.
- Worker/function: redeploy previous version.
- DB: prefer forward-fix migrations; for severe issues restore Neon branch/snapshot to new branch and repoint env.
- Never destructive-reset production data.
