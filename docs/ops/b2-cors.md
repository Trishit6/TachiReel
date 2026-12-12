# Backblaze B2 CORS for TachiReel

Browser uploads use presigned `PUT` requests straight to the private
`TachiReel` bucket, so B2 must allow cross-origin `PUT` from the web origin.
Private reads normally go through the Convex `/media` proxy, so CORS is mainly
for uploads (and for direct S3 GETs used by tooling).

## Why not the Backblaze web UI

`b2_update_bucket` **replaces the whole `corsRules` array**. The web UI's CORS
modal offers read-style presets and can wipe the custom `s3_put` rule on the
next save, which breaks uploads in production without any code change.

Instead, `scripts/ensure-b2-cors.mjs` owns the rules whose name starts with
`tachireel-`. It preserves rules it does not own, omits `lifecycleRules` (and
every other bucket setting) from the update, and is idempotent.

## Dedicated admin key

Create a Backblaze application key **separate from the app's upload/signing
key**:

- Capabilities: `listBuckets` and `writeBuckets` only.
- Bucket: restricted to `TachiReel`.
- Do not reuse `B2_KEY_ID` / `B2_APPLICATION_KEY`; that key must **not** have
  `writeBuckets`.

This admin key can edit bucket settings. Keep it in a local, gitignored
`.env.admin` (see `.env.admin.example`). **Never** add it to Convex environment
variables, Vercel, or the client bundle.

## Usage

```bash
cp .env.admin.example .env.admin   # then fill in the admin key
npm run b2:cors:check              # exit 0 in sync, 1 on drift
npm run b2:cors                    # apply the tachireel- rules
npm run b2:cors:check              # confirm
```

The script reads `.env.admin` itself (and also accepts real environment
variables), so it works on any supported Node version without `--env-file`.

Production origin: `https://tachireel.vercel.app`. For local web uploads, set
`B2_CORS_ORIGINS=https://tachireel.vercel.app,http://localhost:8081` in
`.env.admin`. Do not commit that value if you add private origins.

The bucket allows at most 100 CORS rules; the script manages two.

## Preflight proof

No credentials are needed to verify the bucket's CORS response:

```bash
curl -i -X OPTIONS "https://s3.<region>.backblazeb2.com/TachiReel/cors-test.txt" \
  -H "Origin: https://tachireel.vercel.app" \
  -H "Access-Control-Request-Method: PUT" \
  -H "Access-Control-Request-Headers: content-type"
```

Expect a 2xx with `Access-Control-Allow-Origin: https://tachireel.vercel.app`
and `PUT` in `Access-Control-Allow-Methods`. Repeat with
`Origin: https://evil.example`; the response must **not** echo that origin.

Then upload a small image from the deployed site to confirm the real presigned
`PUT` path.
