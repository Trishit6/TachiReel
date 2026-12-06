# Neon setup

TachiReel uses the **Neon Data API** for database access and **Neon Auth**
(Managed Better Auth) for sign-in. Media lives in **Cloudflare R2**, presigned
by the Worker in `workers/media/`. The support assistant runs in
`functions/tachireel-support-chat/`.

## 1. Neon project

Create a project at [console.neon.tech](https://console.neon.tech) and choose a
Postgres 18 (or earlier) branch.

Enable **Postgres database → Data API** for that branch. In **Data API →
Configuration**, enable **Use Neon Auth** and check **Grant public schema access**
so the `authenticated` role can read and write the app tables.

Copy the branch URL from **Connect** (host and database, served over HTTPS,
**without credentials or query parameters**). This is `EXPO_PUBLIC_NEON_URL`:

```env
EXPO_PUBLIC_NEON_URL=https://ep-example.c-2.us-east-1.aws.neon.tech/neondb
```

`@neon/neon-js` derives the Data API (`/rest/v1`) and Neon Auth (`/auth`) URLs
from that base. The app's Supabase-compatible adapter keeps the familiar auth
methods (`signInWithPassword`, `signUp`, `getUser`, `getSession`,
`onAuthStateChange`, `resetPasswordForEmail`, `resend`) and query builder
(`from`, `select`, `rpc`). Existing password users from Supabase cannot be
migrated because the password hashes differ, so they sign up again.

Neon Auth configuration (trusted origins, OAuth providers, email delivery) lives
in the Neon Console. Add the app origins used for web and native builds.

## 2. Migrations

Apply in order from the Neon SQL editor or `psql`:

1. `neon/schema.sql` — full fresh-setup schema. Only the **Redesign additions**
   appendix is safe to re-apply to an existing project.
2. `neon/admin_schema.sql` — additive, idempotent admin schema.
3. `neon/admin_rbac_v2.sql` — additive RBAC v2. Re-apply this one to repair an
   existing install; re-applying `admin_schema.sql` after v2 intentionally fails
   (anti-downgrade).
4. `neon/features_v3.sql` — additive, idempotent feature migration. It adds
   threaded comment replies, hashtag extraction and PostgreSQL search RPCs,
   Reelyx view/share counters, durable notification read receipts, and the
   admin community overview. Apply it after v2 and re-apply it freely.
5. `neon/privacy_v4.sql` — additive, idempotent privacy/follow migration. It
   makes public follows immediate and private follows pending, adds follow
   request cancellation and follower removal, records request decisions for
   notifications, and closes the RLS gap that exposed public-visibility posts on
   private accounts. Apply it after v3 and re-apply it freely.
6. `neon/privacy_v5.sql` — additive, idempotent blocking/privacy migration. It
   adds block and report RPCs, removes follow edges on block, filters blocked
   profiles/posts/comments in RLS, and adds guarded self-service account
   deletion. Apply it after v4 and re-apply it freely.
7. `neon/perf_v6.sql` — additive, idempotent performance/settings migration. It
   adds `user_settings` (playback preferences, RLS owner-only) and query-pattern
   indexes for feeds, interactions, comments, messaging, and follows. Apply it
   after v5 and re-apply it freely.

Changes from the old Supabase schema:

- Profiles reference `neon_auth.user(id)` instead of `auth.users(id)`.
- Signup no longer uses an `auth.users` trigger. The app calls the
  `public.create_profile(text, text, date, text, public.content_visibility,
  boolean)` RPC after Neon Auth creates the account. It validates the username
  and DOB, derives `is_minor`, and sets guardian/visibility defaults
  server-side.
- Storage buckets and `storage.objects` policies are gone. Media is served by R2
  and its Worker.
- `anon` grants become `anonymous` (the Data API's anonymous role).
- All `auth.uid()` policies remain; the Data API provides `auth.uid()` for UUID
  user ids.
- Admin RPCs recheck `private.has_admin_permission` from `admin_roles`; the UI
  permission matrix in `src/lib/admin.ts` must stay in sync with
  `private.admin_permissions_for_role()`.

## 3. R2 media

Create a private R2 bucket and API token with object read/write access. Deploy
the signer:

```bash
cd workers/media
npm install
npx wrangler secret put R2_ACCOUNT_ID
npx wrangler secret put R2_ACCESS_KEY_ID
npx wrangler secret put R2_SECRET_ACCESS_KEY
npx wrangler secret put NEON_AUTH_JWKS_URL
npx wrangler deploy
```

Set `APP_ORIGIN` in `workers/media/wrangler.toml` to the web app origin, then
put the deployed Worker URL in `EXPO_PUBLIC_MEDIA_SIGN_URL`. The Worker verifies
the caller's Neon Auth JWT, restricts uploads and deletes to
`<user-id>/...`, and returns short-lived signed URLs. Reads are allowed for
signed-in users; database RLS still decides which media rows are visible.

## 4. Support assistant

Deploy `functions/tachireel-support-chat/` with:

```bash
DATABASE_URL=postgresql://...        # server-only Neon connection string
NEON_AUTH_JWKS_URL=https://.../jwks  # Neon Auth JWKS
SUPPORT_AI_API_KEY=your-server-side-key
SUPPORT_AI_MODEL=gpt-4o-mini
```

Set `EXPO_PUBLIC_SUPPORT_CHAT_URL` in the app to the deployed function URL.
When it is missing, the app shows setup guidance and falls back to help articles
and FAQs; it never simulates AI replies.

## 5. Super Admin bootstrap

The official email is fixed: `admin@admin.com`.

1. Sign up that account from `/admin/login` (or `/auth`).
2. Open the app once so `create_profile` creates its profile.
3. Run the server-side bootstrap with the **server-only** `DATABASE_URL`:

   ```bash
   DATABASE_URL=postgresql://... npm run seed:super-admin
   ```

The script is idempotent, never creates users, never sets or prints a password,
and grants only the existing account's `super_admin` role. Sign in at
`/admin/dashboard` afterwards.

## 6. Local checks

```bash
npm run lint
npm run typecheck
npm run verify:rbac   # requires local PostgreSQL binaries (PG_BIN to override)
```

`verify:rbac` creates a temporary PostgreSQL cluster, applies the five Neon
migrations with local `neon_auth`/`auth` stubs, re-applies the idempotent
migrations, and runs `neon/tests/rbac_local.sql`,
`neon/tests/features_local.sql`, and `neon/tests/privacy_local.sql`. It never
touches a live Neon project. It does not exercise the Data API, Neon Auth, R2, or
the support function.

## 7. Production checklist

- Data API and Neon Auth are enabled on the production branch, not just a dev
  branch.
- Neon Auth trusted origins and email delivery are configured.
- R2 bucket is private; the Worker's `APP_ORIGIN` is the production origin.
- The support function's secrets are server-only; no `EXPO_PUBLIC_*` AI keys.
- `EXPO_PUBLIC_APP_URL` matches the production origin so share, guardian, and
  SEO links are absolute.
- Post media RLS still exposes only `sensitive_review_status = 'safe'` posts.
- The first `super_admin` exists and the UI permission matrix matches
  `private.admin_permissions_for_role()`.
