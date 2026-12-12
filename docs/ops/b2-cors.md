# Backblaze B2 CORS for TachiReel

Browser uploads use presigned `PUT` requests straight to the private bucket
configured for each Convex deployment, so B2 must allow cross-origin `PUT` from
the web origin. Convex PROD currently uses `TachiReel-key` and DEV uses
`TachiReel`; avatars, posts, Reelyx and support attachments use the same root
bucket per deployment with `avatars/`, `post-media/` and
`support-attachments/` object-key prefixes. Private reads go through the
Convex `/media` proxy.

## Why not the Backblaze web UI

`b2_update_bucket` **replaces the whole `corsRules` array**. The web UI's CORS
modal offers read-style presets and can wipe the custom `s3_put` rule on the
next save, which breaks uploads in production without any code change.

Instead, `scripts/ensure-b2-cors.mjs` owns the rules whose name starts with
`tachireel-` on every configured bucket. It preserves rules it does not own,
omits `lifecycleRules` (and every other bucket setting) from the update, uses
`ifRevisionIs`, and is idempotent. `--check` exits non-zero if any bucket is
inaccessible or has drifted.

## Dedicated admin key

Create a Backblaze application key **separate from the app's upload/signing
key**:

- Capabilities: `listBuckets` and `writeBuckets` only.
- Buckets: restricted to every bucket listed in `B2_BUCKET_NAMES`.
- Do not reuse `B2_KEY_ID` / `B2_APPLICATION_KEY`; that key must **not** have
  `writeBuckets`.

This admin key can edit bucket settings. Keep it in a local, gitignored
`.env.admin` (see `.env.admin.example`). **Never** add it to Convex environment
variables, Vercel, or the client bundle.

## Per-bucket CORS origins (least privilege)

Each bucket has its own origin list. Configure via:

- `B2_CORS_ORIGINS_TachiReel-key` — production bucket (`TachiReel-key`), ONLY `https://tachireel.vercel.app`
- `B2_CORS_ORIGINS_TachiReel` — development bucket (`TachiReel`), `http://localhost:8081` (add Vercel preview origin only if preview uploads are needed)
- `B2_CORS_ORIGINS` — fallback for any bucket without a specific override (not recommended for production)

The script reads `.env.admin` itself (and also accepts real environment
variables), so it works on any supported Node version without `--env-file`.
`B2_BUCKET_NAMES` is comma-separated; it falls back to `B2_BUCKET_NAME` for
older single-bucket configuration. The admin key must have `listBuckets` and
`writeBuckets` access for each listed bucket. If it cannot access one, the
script names that bucket and exits non-zero.

## Usage

```bash
cp .env.admin.example .env.admin   # then fill in the admin key
npm run b2:cors:check              # exit 0 in sync, 1 on drift
npm run b2:cors                    # apply the tachireel- rules
npm run b2:cors:check              # confirm
npm run b2:preflight               # no credentials; checks PUT/GET/HEAD and evil origin, plus cross-env rejection
```

Each bucket allows at most 100 CORS rules; the script manages one combined
`tachireel-media` rule per bucket.

## Preflight proof

No credentials are needed to verify configured buckets. The preflight script
loads their names and region from `.env.admin`, then checks:

1. Each bucket allows its configured origins for `PUT`, `GET`, `HEAD`
2. `https://evil.example` is rejected on all buckets
3. Cross-environment rejection: the production bucket rejects `http://localhost:8081`, and the development bucket rejects `https://tachireel.vercel.app`

```bash
npm run b2:preflight
```

Equivalent manual preflight:

```bash
curl -i -X OPTIONS "https://s3.<region>.backblazeb2.com/<bucket>/avatars/cors-test.jpg" \
  -H "Origin: https://tachireel.vercel.app" \
  -H "Access-Control-Request-Method: PUT" \
  -H "Access-Control-Request-Headers: content-type"
```

Expect a 2xx with `Access-Control-Allow-Origin: https://tachireel.vercel.app`
and `PUT` in `Access-Control-Allow-Methods`. Repeat with
`Origin: https://evil.example`; the response must **not** echo that origin.

Then upload a small image from the deployed site to confirm the real presigned
`PUT` path.