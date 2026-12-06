# tachireel-media

Cloudflare Worker that presigns private R2 media for TachiReel.

- `POST /sign-upload` — `{ bucket, path, contentType }` -> `{ url, path, key }`.
  Only `<caller-id>/...` paths are accepted; the presigned PUT lasts 15 minutes.
- `POST /sign-download` — `{ bucket, paths, expiresIn }` -> `{ urls: [{ path, url }] }`.
  `expiresIn` is clamped to 60–604800 seconds.
- `POST /delete` — `{ bucket, paths }` -> `{ ok: true }`. Only
  `<caller-id>/...` paths are accepted; the Worker owns the S3 delete call.
- `POST /usage` — admin-only R2 audit. Returns total objects/bytes per prefix
  and objects that no database row references. The Worker verifies the caller
  JWT, then rechecks `posts.view` in Postgres and compares R2 listings with
  `profiles.avatar_url`, `posts.media_key`, `posts.thumbnail_key` and
  `support_ticket_attachments.storage_path`. Requires the `DATABASE_URL` secret.
  Writes a throttled `media.audit` audit entry. Unreferenced objects newer than
  24 hours are reported as `orphans.pending` instead of deletable orphans.
- `POST /delete-orphans` — `{ keys: ["bucket/path", ...] }` (max 100) ->
  `{ deleted, skipped, failed, ... }`. Requires `posts.delete` and
  `DATABASE_URL`. Every key is re-verified at delete time (database reference
  and a HEAD check); referenced objects and objects younger than 24 hours are
  skipped, never deleted. The client batches larger selections into groups of
  100. Writes a `media.orphan_delete` audit entry containing the deleted keys.

Every request needs `Authorization: Bearer <Neon Auth JWT>`. The Worker verifies it
against `NEON_AUTH_JWKS_URL`, so the app never holds R2 credentials.

## Setup

Create a **private** R2 bucket (for example `tachireel-media`) and an R2 API token
with object read/write permission. Buckets are addressed as prefixes in the object
key: `avatars/...`, `post-media/...`, `support-attachments/...`.

```bash
cd workers/media
npm install
npx wrangler secret put R2_ACCOUNT_ID
npx wrangler secret put R2_ACCESS_KEY_ID
npx wrangler secret put R2_SECRET_ACCESS_KEY
npx wrangler secret put NEON_AUTH_JWKS_URL
npx wrangler secret put DATABASE_URL   # server-only; used by POST /usage
```

`NEON_AUTH_JWKS_URL` is the JWKS endpoint of the Neon Auth branch, for example
`https://ep-example.neonauth.us-east-1.aws.neon.tech/neondb/auth/jwks`.
`DATABASE_URL` is the same server-only Neon Postgres connection string used by
the seed/scheduler scripts. Apply `neon/oversight_v10.sql` before using `/usage`;
the endpoint returns 503 while the secret is missing and 403 for staff without
`posts.view`.

Set `APP_ORIGIN` in `wrangler.toml` to the web app origin, then:

```bash
npx wrangler deploy
```

Copy the deployed URL into the app as `EXPO_PUBLIC_MEDIA_SIGN_URL`.

## Notes

- The Worker does not decide which rows are visible; database RLS does. Read
  signing is available to signed-in users for paths the app already knows.
- Deletes are real; the app deletes an uploaded object when its database insert
  fails.
- Never put R2 credentials or the JWKS secret in `EXPO_PUBLIC_*` values.
- `/usage` and `/delete-orphans` are for staff only. Permission is checked in
  Postgres for the JWT subject, not trusted from the client.
- Orphan cleanup is deliberately conservative: a failed lookup or a database
  key match skips the object, and nothing is removed without an explicit admin
  request.
