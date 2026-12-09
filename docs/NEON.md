# Neon setup

TachiReel uses the **Neon Data API** for database access and **Neon Auth**
(Managed Better Auth) for sign-in. Media lives in **Neon Object Storage**, presigned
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

Run `DIRECT_URL=postgresql://... npm run db:migrate` (checksum-tracked, one-time
per file; `--status` / `--dry-run` to preview), or apply them in order from the
Neon SQL editor or `psql`:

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
8. `neon/creator_v7.sql` — additive creator drafts/scheduling, collections,
   playlists, and profile pins.
9. `neon/follows_v8.sql` — additive follower/following list RPCs that respect
   privacy, blocks, and guardian consent.
10. `neon/lifecycle_v9.sql` — additive account lifecycle migration. It adds
    `deactivated`/`banned` account states, temporary suspension metadata,
    posting/commenting/messaging restrictions enforced in RLS,
    `account_deletion_requests` with a configurable grace period
    (`admin_platform_settings.account_deletion_grace_days`, default 30),
    private administrator notes, append-only `user_activity_events`,
    per-user `user_notices`, and authorized audit export. The scheduled
    `process_due_account_deletions(integer)` processor must be called with the
    service role (never the app); admins can also approve/execute requests from
    `/admin/deletion-requests`. Apply it after v8 and re-apply it freely.
11. `neon/oversight_v10.sql` — additive follow-request queue and media-audit
    permission. Apply it after v9 and re-apply it freely.
12. `neon/demo_v11.sql` — **optional** demo registry for
    `scripts/seed-demo.mjs`. It does not add app tables: it records which rows
    belong to a seeded demo dataset so cleanup can remove only those. RLS is on
    with no policies and the client roles are revoked. Apply it after v10 if you
    want the friends-testing dataset; see [DEMO-DATA.md](./DEMO-DATA.md).

The Data API's **Grant public schema access** toggle is what gives the
`authenticated`/`anonymous` roles table privileges. If you re-enable it after
`demo_v11.sql`, re-apply `demo_v11.sql` so the registry revokes stay in place.

Changes from the old Supabase schema:

- Profiles reference `neon_auth.user(id)` instead of `auth.users(id)`.
- Signup no longer uses an `auth.users` trigger. The app calls the
  `public.create_profile(text, text, date, text, public.content_visibility,
  boolean)` RPC after Neon Auth creates the account. It validates the username
  and DOB, derives `is_minor`, and sets guardian/visibility defaults
  server-side.
- Storage buckets and `storage.objects` policies are gone. Media is served by Neon Object Storage
  and its Worker.
- `anon` grants become `anonymous` (the Data API's anonymous role).
- All `auth.uid()` policies remain; the Data API provides `auth.uid()` for UUID
  user ids.
- Admin RPCs recheck `private.has_admin_permission` from `admin_roles`; the UI
  permission matrix in `src/lib/admin.ts` must stay in sync with
  `private.admin_permissions_for_role()`.

## 3. Media storage (Neon Object Storage)

Media uses three private buckets on the same branch: `avatars`, `post-media`,
and `support-attachments`. `neon.ts` declares them, so new branches inherit the
layout; create them on the current branch with:

```bash
neon bucket create avatars
neon bucket create post-media
neon bucket create support-attachments
# or apply the neon.ts declaration:
neon deploy
```

Pull the branch S3 credentials into `.env` (preserves other lines):

```bash
neon env pull --service object-storage
```

Deploy the signer with those values:

```bash
cd workers/media
npm install
npx wrangler secret put S3_ENDPOINT          # AWS_ENDPOINT_URL_S3
npx wrangler secret put AWS_REGION           # AWS_REGION
npx wrangler secret put AWS_ACCESS_KEY_ID
npx wrangler secret put AWS_SECRET_ACCESS_KEY
npx wrangler secret put NEON_AUTH_JWKS_URL
npx wrangler secret put DATABASE_URL         # used by /usage and /delete-orphans
npx wrangler deploy
```

Put the deployed Worker URL in `EXPO_PUBLIC_MEDIA_SIGN_URL`. The Worker verifies
the caller's Neon Auth JWT, restricts uploads and deletes to
`<user-id>/...`, and returns short-lived presigned S3 URLs. Reads are allowed
for signed-in users; database RLS still decides which media rows are visible.
Neon buckets created by the CLI include a CORS rule that allows browser uploads.

## 4. Support assistant

Deploy `functions/tachireel-support-chat/` with:

```bash
DATABASE_URL=postgresql://...        # server-only Neon connection string
NEON_AUTH_JWKS_URL=https://<branch>.neonauth.<region>.aws.neon.tech/<db>/auth/.well-known/jwks.json
                                     # exact path; /auth/jwks is a 404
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

## 6. Scheduled account deletion

Deletion requests created through `request_my_account_deletion` stay pending for
`admin_platform_settings.account_deletion_grace_days` (default 30 days).
`process_due_account_deletions(limit)` is revoked from `anonymous` and
`authenticated`; run it with the server-only `DATABASE_URL`:

```bash
DATABASE_URL=postgresql://... npm run deletions:run
DATABASE_URL=postgresql://... npm run deletions:run -- --limit 50
DATABASE_URL=postgresql://... npm run deletions:run -- --dry-run
```

The repository ships `.github/workflows/process-account-deletions.yml`, which
runs every 15 minutes and on manual dispatch. Add `DATABASE_URL` under the
repository's **Settings → Secrets and variables → Actions**; never commit it and
never expose it as `EXPO_PUBLIC_*`. The job is idempotent, serialized with a
concurrency group, and exits non-zero if any request is skipped so the problem is
visible. Skipped requests keep their reason in `account_deletion_requests` and
remain reviewable at `/admin/deletion-requests`.

Any other scheduler works too (Neon scheduled function, system cron, a platform
job). The only requirements are the server-only connection string and a
15–60 minute cadence.

## 7. Follow request oversight

`neon/oversight_v10.sql` adds `admin_list_follow_requests`, a read-only queue
for `users.view` staff at `/admin/follow-requests`. It exposes only public
profile summaries (username, display name, avatar), request status and
timestamps. Administrators cannot accept or reject requests on a user's behalf—
that remains with `respond_to_follow_request`. No email, bio, DOB, private
content, messages or guardian data is returned. Opening the view writes a
throttled `oversight.follow_requests_view` audit entry (at most one per
administrator every five minutes).

## 8. Media audit (storage usage and orphans)

Deploy the updated `workers/media` Worker with a `DATABASE_URL` secret, then open
`/admin/media` (requires `posts.view`). `POST /usage` verifies the caller JWT,
rechecks the permission in Postgres with
`private.admin_has_permission_for(user_id, 'posts.view')`, lists all three
buckets, and compares them with the keys referenced by profiles, posts
and support attachments. It returns per-bucket object/byte totals plus up to 500
orphaned objects. Nothing is deleted automatically, and unreferenced objects
newer than 24 hours are withheld (`orphans.pending`) so in-flight uploads are
never mistaken for orphans.

Review the list, then delete individual objects or all visible orphans from
`/admin/media` (requires `posts.delete`). Deletion requires typing `DELETE` and
`POST /delete-orphans` re-verifies every key against the database and performs a
HEAD age check at delete time; referenced or too-recent objects are skipped even
if a stale audit listed them. Selections larger than 100 are sent in sequential
batches. Each run writes a `media.orphan_delete` audit entry, and `/usage`
writes a throttled `media.audit` entry.

## 9. Local checks

```bash
npm run lint
npm run typecheck
npm test
npm run verify:rbac   # requires local PostgreSQL binaries (PG_BIN to override)
```

`verify:rbac` creates a temporary PostgreSQL cluster, applies the migrations
through `neon/oversight_v10.sql` with local `neon_auth`/`auth` stubs, re-applies
the idempotent migrations, and runs `neon/tests/rbac_local.sql`,
`features_local.sql`, `privacy_local.sql`, `privacy_v5_local.sql`,
`lifecycle_local.sql` and `oversight_v10_local.sql` (96 assertions). It never touches a live Neon
project and does not exercise the Data API, Neon Auth, object storage, or the support
function.

## 10. Production checklist

- Data API and Neon Auth are enabled on the production branch, not just a dev
  branch.
- Neon Auth trusted origins and email delivery are configured.
- Object storage buckets are private; the Worker's `APP_ORIGIN` is set for the app origin.
- The support function's secrets are server-only; no `EXPO_PUBLIC_*` AI keys.
- `EXPO_PUBLIC_APP_URL` matches the production origin so share, guardian, and
  SEO links are absolute.
- Post media RLS still exposes only `sensitive_review_status = 'safe'` posts.
- The first `super_admin` exists and the UI permission matrix matches
  `private.admin_permissions_for_role()`.
- The deletion scheduler has a working `DATABASE_URL` secret and has been run
  once with `--dry-run`.
- The media Worker is redeployed with `DATABASE_URL` if `/admin/media` is used.
