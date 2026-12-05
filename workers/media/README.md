# tachireel-media

Cloudflare Worker that presigns private R2 media for TachiReel.

- `POST /sign-upload` — `{ bucket, path, contentType }` -> `{ url, path, key }`.
  Only `<caller-id>/...` paths are accepted; the presigned PUT lasts 15 minutes.
- `POST /sign-download` — `{ bucket, paths, expiresIn }` -> `{ urls: [{ path, url }] }`.
  `expiresIn` is clamped to 60–604800 seconds.
- `POST /delete` — `{ bucket, paths }` -> `{ ok: true }`. Only
  `<caller-id>/...` paths are accepted; the Worker owns the S3 delete call.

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
```

`NEON_AUTH_JWKS_URL` is the JWKS endpoint of the Neon Auth branch, for example
`https://ep-example.neonauth.us-east-1.aws.neon.tech/neondb/auth/jwks`.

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
