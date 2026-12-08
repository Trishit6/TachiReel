# TachiReel Supabase → Neon migration guide

**Status: tooling and documentation only.** No Supabase or Neon credentials were available while
authoring this guide. No live database was contacted, no migration was applied, no data was moved,
and no browser/native verification was performed. Every command below is a procedure for an
operator to run, not a record of work completed.

## 1. Architecture discovered in this checkout

- Expo SDK 58 / React Native 0.88 app with static web export (`app.json`) and native routes in
  `src/app/`; entrypoint is `expo-router/entry`.
- Runtime data access today is `@supabase/supabase-js`: table `.from()` CRUD/selects, `.rpc()`
  calls, Supabase Auth (PKCE, `authStorage`), and signed URLs for the private buckets `avatars`,
  `post-media`, and `support-attachments`. One client call invokes the
  `tachireel-support-chat` Deno Edge Function.
- Postgres safety lives in SQL: RLS policies, `auth.uid()`-based identity, `auth.users` trigger,
  `storage.objects` policies, `anon`/`authenticated`/`service_role`, RPCs (including guardian
  consent, conversations, admin helpers), and server-side RBAC via
  `private.admin_permissions_for_role()`.
- Local audit figures carried forward from `docs/architecture/neon-migration.md`: two schemas
  (`public`, `private`), 29 tables, ~68 functions, ~50 RLS policies, four legacy enums, five
  triggers, and roughly 50 affected application/backend files. That document is a separate,
  earlier mapping owned by another workstream; this guide reflects the current Drizzle backend.
- No JavaScript test runner is configured (`jest` is installed with no config/tests). The closest
  existing check is `npm run verify:rbac`, which applies Supabase SQL to a temporary local
  PostgreSQL cluster.
- No linked Supabase project exists: `src/lib/database.types.ts` is absent, so type generation
  cannot be run here.
- New backend already authored locally by another workstream: `server/db/schema.ts` (Drizzle),
  `server/db/client.ts` (`pg.Pool` + Drizzle from `DATABASE_URL`), `server/auth.ts` (Better Auth
  with `better-auth/crypto` password hashing), `server/rbac.ts`, Hono routes in `server/routes/`,
  zod validation, S3/R2 presigning in `server/services/storage.ts`, in-process SSE in
  `server/services/events.ts`, and `background_jobs`-backed workers in `server/services/jobs.ts`
  and `server/worker.ts`. These files were read but not modified by this workstream.

## 2. Target architecture

| Concern | Target |
|---|---|
| Database | Neon Postgres, pooled `DATABASE_URL` at runtime, unpooled `DIRECT_URL` for migrations |
| Schema/ORM | Drizzle schema and generated SQL in `drizzle/0000_init.sql` |
| Auth | Self-hosted Better Auth (`users`, `accounts`, `sessions`, `verification_tokens`, `password_reset_tokens`) |
| API | TypeScript Hono server (`server/index.ts`, `server/app.ts`), zod for request validation |
| Authorization | Database-backed RBAC (`admin_roles`, `admin_permissions`, `admin_role_permissions`, `admin_user_roles`, overrides, audit logs); server-side checks only |
| Media | R2/S3-compatible private bucket with presigned upload/read URLs; object keys preserved from Supabase |
| Realtime | Server-Sent Events via `GET /api/stream`; in-process fan-out today (single-instance limitation) |
| Background work | Postgres `background_jobs` table claimed with `FOR UPDATE SKIP LOCKED` by `server/worker.ts` |
| Client | Expo app points at the Hono API via `EXPO_PUBLIC_API_URL`; `EXPO_PUBLIC_APP_URL` remains the share/SEO/deep-link origin |

## 3. Target schema inventory (from `server/db/schema.ts`)

47 tables and 18 enum types are generated into `drizzle/0000_init.sql`.

**Auth/session:** `users`, `accounts`, `sessions`, `verification_tokens`, `password_reset_tokens`  
**Profiles/social:** `profiles`, `follows`, `blocks`, `user_settings`  
**Posts:** `posts`, `post_media`, `post_likes`, `comments`, `comment_replies`, `saved_posts`, `hashtags`, `post_hashtags`  
**Reelyx:** `reelyx_videos`, `reelyx_likes`, `reelyx_comments`, `reelyx_views`, `reelyx_saves`, `reelyx_shares`  
**Notifications:** `notifications`, `notification_preferences`, `notification_deliveries`, `notification_templates`, `announcements`  
**Moderation:** `reports`, `moderation_actions`, `moderation_notes`, `content_restrictions`  
**Support:** `support_categories`, `support_tickets`, `support_messages`, `support_attachments`  
**Admin/RBAC:** `admin_roles`, `admin_permissions`, `admin_role_permissions`, `admin_user_roles`, `admin_permission_overrides`, `admin_audit_logs`, `admin_sessions`  
**Platform/ops:** `platform_settings`, `feature_flags`, `system_events`, `background_jobs`

Enums: `account_status`, `admin_role`, `audit_action`, `delivery_status`, `follow_status`,
`guardian_consent_status`, `job_status`, `notification_status`, `permission_effect`,
`post_media_type`, `processing_status`, `profile_visibility`, `report_category`, `report_status`,
`review_status`, `ticket_priority`, `ticket_status`, `visibility_status`.

## 4. Concept mapping (old → new)

| Supabase source | Target | Notes |
|---|---|---|
| `auth.users` | skipped | Password hashes cannot be ported to Better Auth; do not export or import them |
| `public.profiles` | `users` + `profiles` | IDs/UUIDs preserved; email is unavailable without auth export, so the migration script writes a deterministic placeholder identity (`<uuid>@migrated.invalid`). Reconcile with an operator-held email export before inviting users |
| `public.posts` (`media_type='photo'`) | `posts` | `media_key`/`thumbnail_key` preserved verbatim as R2 keys |
| `public.posts` (`media_type='video'`) | `reelyx_videos` | Reelyx was a post subtype, not a table set; `storage_key` ← `media_key`, `poster_key` ← `thumbnail_key`; `processing_status` set to `ready` by assumption, verify manually |
| `public.follows`, `public.blocks`, `public.post_likes`, `public.saved_posts` | same names | UUIDs and composite keys preserved |
| `public.comments` | `comments` | No source parent/replies, so `comment_replies` has no source |
| `public.reports` | `reports` | Source `category`/`priority` columns are not present; target defaults apply |
| `public.conversations`, `conversation_members`, `messages` | **no target table** | Drizzle schema has no DM tables; this data cannot be imported until the target schema gains them |
| `public.guardian_consent_requests` | **no target table** | Tokens/status history must be re-issued or remodeled manually |
| `public.support_tickets` | `support_tickets` | Source `category` text → deterministic `support_categories` rows; UUIDs preserved |
| `public.support_ticket_messages` | `support_messages` | `author_role` values align |
| `public.support_ticket_attachments` | `support_attachments` | `storage_key` ← `storage_path` (exact key preserved for R2) |
| `public.support_chat_messages` | skipped | Target `support_messages.ticket_id` is required; chat history has no ticket and needs a manual decision |
| `public.admin_roles` | `admin_user_roles` | `role_key` ← source `role`; `assigned_by` ← `created_by`; role/permission seed rows come from `server/rbac.ts` at runtime and from the bootstrap script |
| `public.admin_custom_roles` | `admin_roles` | Key/label/description only; `permissions text[]` needs manual mapping to `admin_role_permissions` |
| `public.admin_audit_logs` | `admin_audit_logs` | `target_type` ← `resource`, `target_id` ← `resource_id` |
| `public.admin_platform_settings` | `platform_settings` | Key/value/updated_by preserved |
| `public.admin_notification_templates` | `notification_templates` | Key/title/body/type preserved |
| `public.admin_notifications` | `announcements` | Audience JSON derived from `audience` + `target_user_ids` |
| Derived `get_my_notifications()` | `notifications` | No source rows exist; feed is rebuilt from new activity |
| `admin_help_categories/articles/faqs`, `admin_user_warnings` | **no target table** | Manual content/data remodel required |
| Supabase Storage buckets | R2/S3 buckets | Copy objects with unchanged keys; URLs are re-signed by the API |
| Supabase Edge Function `tachireel-support-chat` | Hono support route + external AI | Secrets and deployment are manual |
| Supabase RLS/GRANTs | API authorization + DB constraints | No direct client-to-database access in the target |

## 5. Safe migration procedure (operator-run)

### (a) Create a Neon branch

Create a dedicated DEV/migration branch in the Neon console or CLI. Do not touch `production`.
Record the branch name locally. Rollback is based on restoring or discarding this branch, never on
deleting Supabase.

### (b) Configure database URLs

Copy `.env.example` to `.env` locally. Set `DATABASE_URL` to the **pooled** Neon connection string
(runtime) and `DIRECT_URL` to the **unpooled** connection string (DDL/migrations). Keep both
server-only; never prefix either with `EXPO_PUBLIC_`.

> Wiring caveat: `drizzle.config.ts` currently reads `DATABASE_URL` only, and this checkout has no
> `db:migrate` script in `package.json` yet. Both belong to another workstream. Before running a
> migration, confirm that `npm run db:migrate` exists and that it uses `DIRECT_URL` for DDL; if it
> does not, run `npx drizzle-kit migrate` with `DATABASE_URL` temporarily set to the unpooled URL,
> then restore the pooled URL for the app. This caveat is unverified here.

### (c) Apply the target schema

```bash
npm run db:migrate
npx tsx scripts/verify-neon-schema.ts
```

The first command is expected to apply `drizzle/0000_init.sql` (18 enums, 47 tables, FKs, indexes).
The second only reads system catalogs and exits non-zero if anything expected is missing. No data
is migrated by either command.

### (d) Export from Supabase

Use operator-held service credentials; nothing is baked into these scripts or docs.

```bash
# Server-only shell variables; values are never echoed.
read -rs SUPABASE_DB_URL
pg_dump "$SUPABASE_DB_URL" --data-only --schema=public --no-owner --no-privileges \
  --file=supabase-public-data.sql
```

CSV exports are equally acceptable for large tables. Do **not** export or copy `auth.users`
password hashes. Keep the dump outside version control and delete it after the cutover.

### (e) Transform and import with a dry run first

```bash
SUPABASE_DB_URL='<operator-provided-source-url>' \
DATABASE_URL='<neon-pooled-url>' \
  npx tsx scripts/migrate-supabase-to-neon.ts --help
SUPABASE_DB_URL='<operator-provided-source-url>' \
DATABASE_URL='<neon-pooled-url>' \
  npx tsx scripts/migrate-supabase-to-neon.ts
SUPABASE_DB_URL='<operator-provided-source-url>' \
DATABASE_URL='<neon-pooled-url>' \
  npx tsx scripts/migrate-supabase-to-neon.ts --verify
# Only after reviewing the dry run and verification output:
SUPABASE_DB_URL='<operator-provided-source-url>' \
DATABASE_URL='<neon-pooled-url>' \
  npx tsx scripts/migrate-supabase-to-neon.ts --apply
```

The CLI is dry-run by default, refuses a source and target on the same host/port/database, uses
`ON CONFLICT DO NOTHING`, imports in FK-dependency order, and prints per-table before/after counts.
It never prints connection strings or credentials. `--verify` is read-only and checks counts,
orphan foreign keys, and media-key integrity.

### (f) Verify

```bash
npx tsx scripts/verify-neon-schema.ts
npx tsx scripts/migrate-supabase-to-neon.ts --verify
npm run verify:rbac
npm run lint
npm run typecheck
```

Check the verification checklist in section 8. RBAC checks against the old Supabase SQL do **not**
validate the new Hono RBAC; exercise the new admin routes with real test accounts.

### (g) Cut over

Set `EXPO_PUBLIC_API_URL` to the new API origin for the web build/native environment, configure
`APP_URL`, `BETTER_AUTH_URL`, `ALLOWED_ORIGINS`, CORS and redirect allowlists, then run
`npx expo export --platform web` and rebuild native clients. Keep the Supabase project running and
unchanged during the observation window.

### (h) Rollback

Point `EXPO_PUBLIC_API_URL` back at the previous API, redeploy the web bundle and native clients,
and restore (or discard and recreate) the Neon migration branch from its pre-migration state.
**Never drop, disable, or overwrite the Supabase project as part of rollback.** Better Auth
sessions minted during the trial are invalid after rollback; users sign in again against Supabase.

## 6. Manual steps that cannot be automated here

1. Provide all credentials: Neon pooled/unpooled URLs, Supabase source DB URL, Better Auth secret,
   SMTP credentials, R2/S3 credentials, and support AI key. None are present in this environment.
2. **Supabase Auth password hashes cannot be ported to Better Auth.** Every user must reset their
   password (or re-register). The migration script deliberately skips all auth rows and writes
   placeholder emails; reconcile real emails from an operator-controlled export before rollout.
3. Copy every object in the private Supabase buckets to R2 with **identical keys**; verify
   `media_key`, `thumbnail_key`, `storage_key`, `poster_key`, and support attachment keys resolve.
4. Re-provision the support assistant secrets (`SUPPORT_AI_API_KEY`, optional `SUPPORT_AI_MODEL`)
   on the new server; do not reuse `EXPO_PUBLIC_*` names.
5. Configure SMTP, `SMTP_FROM`, verification/reset links, Better Auth trusted origins, API CORS,
   native deep links, and OAuth/provider redirects.
6. Create the Neon branch, run DDL with an operator account, and confirm `npm run db:migrate` and
   `DIRECT_URL` wiring with the backend owner.
7. Remodel unmapped data: direct messages, guardian consent tokens, help-center content, user
   warnings, support chat history, custom-role permission arrays, and derived notifications.
8. Re-test uploads on native (ArrayBuffer path), SSE fan-out across instances, job workers, and
   minor-safety/guardian flows on web and native. No browser verification has been done here.

## 7. Migration script behavior (implemented)

| Script | Default | `--apply` | `--verify` |
|---|---|---|---|
| `scripts/migrate-supabase-to-neon.ts` | dry run: prints plan and count queries, performs no writes | writes in per-table transactions with `ON CONFLICT DO NOTHING` | read-only counts, orphan FK checks, media-key checks |
| `scripts/verify-neon-schema.ts` | read-only schema catalog check | n/a | n/a |
| `scripts/bootstrap-super-admin.ts` | creates the first Super Admin only when `SUPER_ADMIN_PASSWORD` is present | n/a | n/a |

The bootstrap script is idempotent: it never overwrites an existing password or unrelated profile
fields, ensures exactly one active `super_admin` assignment, seeds role/permission rows with
`onConflictDoNothing()`, writes an audit row without secrets, and exits non-zero with instructions
if the password is missing. Run it only once after `db:migrate`:

```bash
SUPER_ADMIN_EMAIL=admin@admin.com SUPER_ADMIN_PASSWORD='<operator-only>' \
  npx tsx scripts/bootstrap-super-admin.ts
```

## 8. Verification checklist

- [ ] Neon DEV/migration branch created; no production branch touched.
- [ ] `verify-neon-schema.ts` passes: 47/47 tables, 18/18 enums, all FKs, unique indexes, PKs.
- [ ] Per-table source and target counts reviewed; unexpected differences explained.
- [ ] Orphan FK report is empty; malformed media-key report is empty.
- [ ] `posts.media_key`/`thumbnail_key`, `post_media.storage_key`, `reelyx_videos.storage_key`/
      `poster_key`, and `support_attachments.storage_key` all exist as R2 objects with the same keys.
- [ ] Placeholder user emails reconciled; password reset/re-registration tested with a real user.
- [ ] `admin@admin.com` has exactly one active `super_admin` role; other assignments deactivated;
      audit row present; no password printed or stored.
- [ ] Admin permission matrix checked against `server/rbac.ts` on the new API (not just old SQL RBAC).
- [ ] Web (`npx expo export --platform web`) and native builds smoke-tested against the new API.
- [ ] CORS, redirect allowlists, SMTP, SSE, and worker polling configured and tested.
- [ ] Supabase project still intact and untouched after cutover.

## 9. Current status and unverified items

Authored locally in this workstream: `.env.example`, this guide, and the three TypeScript scripts.
Generated locally by another workstream: `server/**`, `drizzle/0000_init.sql`, `drizzle.config.ts`.

Unverified: live Neon/Supabase connectivity, `db:migrate` and `DIRECT_URL` wiring, any live DDL
apply, data migration, counts/FKs/media checks against real data, password reset flows, RBAC on
the new API, R2 object copy, SMTP/CORS/deep links, web/native rendering, and static export. No data
has been migrated and no credentials were available or recorded.
