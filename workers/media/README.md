# tachireel-media

Cloudflare Worker that presigns private **Neon Object Storage** media for
TachiReel. Storage lives on the same Neon branch as the database and branches
with it.

- `POST /sign-upload` — `{ bucket, path, contentType }` -> `{ url, path, key }`.
  Only `<caller-id>/...` paths are accepted; the presigned PUT lasts 15 minutes.
- `POST /sign-download` — `{ bucket, paths, expiresIn }` -> `{ urls: [{ path, url }] }`.
  `expiresIn` is clamped to 60–604800 seconds.
- `POST /delete` — `{ bucket, paths }` -> `{ ok: true }`. Only
  `<caller-id>/...` paths are accepted; the Worker owns the S3 delete call.
- `POST /usage` — admin-only storage audit. Returns total objects/bytes per bucket
  and objects that no database row references. The Worker verifies the caller
  JWT, then rechecks `posts.view` in Postgres and compares bucket listings with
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
against `NEON_AUTH_JWKS_URL`, so the app never holds storage credentials.

## Setup

The branch needs three private buckets: `avatars`, `post-media`,
`support-attachments`. They are declared in `neon.ts`, so new branches inherit
them; create them on the current branch with:

```bash
neon bucket create avatars
neon bucket create post-media
neon bucket create support-attachments
# or apply the neon.ts declaration:
neon deploy
```

Pull the branch's S3 credentials (writes the standard `AWS_*` variables into
`.env`, preserving every other line):

```bash
neon env pull --service object-storage
```

Then deploy the signer with those values:

```bash
cd workers/media
npm install
npx wrangler secret put S3_ENDPOINT          # AWS_ENDPOINT_URL_S3
npx wrangler secret put AWS_REGION           # AWS_REGION
npx wrangler secret put AWS_ACCESS_KEY_ID
npx wrangler secret put AWS_SECRET_ACCESS_KEY
npx wrangler secret put NEON_AUTH_JWKS_URL
npx wrangler secret put DATABASE_URL         # server-only; used by /usage
```

`NEON_AUTH_JWKS_URL` is the JWKS endpoint of the Neon Auth branch, for example
`https://ep-example.neonauth.us-east-1.aws.neon.tech/neondb/auth/.well-known/jwks.json`.
Use the `.well-known/jwks.json` path exactly: `/auth/jwks` is not served and
returns 404, which makes every JWT verification fail.
`DATABASE_URL` is the same server-only Neon Postgres connection string used by
the seed/scheduler scripts. Apply `neon/oversight_v10.sql` before using `/usage`;
the endpoint returns 503 while the secret is missing and 403 for staff without
`posts.view`.

`APP_ORIGIN` in `wrangler.toml` defaults to `*`; the API is authorized by a
Bearer JWT, not cookies, so CORS is not the access control. Set a specific origin
if the app is served from one known domain, then deploy:

```bash
npx wrangler deploy
```

Copy the deployed URL into the app as `EXPO_PUBLIC_MEDIA_SIGN_URL`.

## Verify JWT handling locally

```bash
npm install --prefix workers/media
npm run media:verify-jwt
```

The check reads `NEON_AUTH_JWKS_URL` from the shell or the repo `.env` and sends
the Worker an unauthenticated request and a forged EdDSA token carrying the
branch's real `kid`. It requires 401s plus an actual fetch of the branch JWKS,
so a wrong URL or an unreachable branch fails instead of passing silently. A
spawned positive control then serves a local JWKS and a correctly signed token
and requires 200 from `/sign-upload` (and 400 for a path outside the caller's
prefix), so the 401s cannot be blamed on configuration. No storage or database
credentials are used, and the Worker's JWKS cache is isolated per process.

## Notes

- The Worker does not decide which rows are visible; database RLS does. Read
  signing is available to signed-in users for paths the app already knows.
- Deletes are real; the app deletes an uploaded object when its database insert
  fails.
- Never put storage credentials or the JWKS secret in `EXPO_PUBLIC_*` values.
- `/usage` and `/delete-orphans` are for staff only. Permission is checked in
  Postgres for the JWT subject, not trusted from the client.
- Orphan cleanup is deliberately conservative: a failed lookup or a database
  key match skips the object, and nothing is removed without an explicit admin
  request.
