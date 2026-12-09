# Demo dataset (friends testing)

TachiReel can seed a large, clearly labelled demo dataset so a new install has
something to look at: creators, members, photos, Reelyx videos, follows,
comments, saves, reports, support tickets, moderator audit entries, notices and
notifications.

Everything is owned by a **dataset id** (`friends_v1` by default) and recorded in
`public.demo_seed_records`, so re-seeding never duplicates rows and cleanup
removes only demo-owned rows.

## Safety guarantees

- **No real data is touched.** Cleanup deletes only ids registered for the demo
  dataset, then the demo auth users (which cascade to their profiles/posts).
- **No demo account can sign in.** Demo users are created without password
  credentials. Every handle starts with `demo_` and every display name ends in
  `(Demo)`.
- **No secret ever reaches the client.** Seeding and cleanup use the server-only
  `DATABASE_URL` / `DIRECT_URL`; the app only gets the four `EXPO_PUBLIC_*`
  values.
- **No broken media rows.** The seeder refuses to create posts or Reelyx rows
  unless a media manifest lists objects that were uploaded and read back through
  the signing Worker.
- **The registry is not client-readable.** `neon/demo_v11.sql` enables RLS with
  no policies and revokes the registry from `anonymous`/`authenticated`.
- **Cleanup is reversible.** `cleanup --dry-run` prints what would be deleted;
  seeding again restores the dataset.

## Preconditions

1. The Neon project is created and the Data API is enabled with **Grant public
   schema access** (see [NEON.md](./NEON.md)).
2. Every migration through `neon/oversight_v10.sql` is applied, then:

   ```bash
   psql "$DIRECT_URL" -f neon/demo_v11.sql
   ```

3. The media signing Worker is deployed and `EXPO_PUBLIC_MEDIA_SIGN_URL` points at
   it.
4. You have an operator account in Neon Auth (your own account, with a real
   password). Do **not** use a demo account for uploads — demo accounts cannot
   sign in.

Server-side environment for the scripts (never commit these values):

```bash
DATABASE_URL=postgresql://...          # pooled or direct connection string
DIRECT_URL=postgresql://...            # direct connection string (migrations)
EXPO_PUBLIC_NEON_URL=https://...       # same value as the app
EXPO_PUBLIC_MEDIA_SIGN_URL=https://... # deployed Worker
DEMO_UPLOAD_EMAIL=you@example.com      # operator account e-mail
DEMO_UPLOAD_PASSWORD=...               # operator password, used only in memory
```

Optional: `DEMO_DATASET` overrides the dataset id (lowercase letters, digits and
underscores, 3–40 chars).

## 1. Generate demo media

```bash
npm run media:demo:upload -- --generate
```

This writes to `builds/demo-media/assets/` (gitignored):

| Folder | Contents |
| --- | --- |
| `posts/` | 90 abstract placeholder photos (1080×1350 PNG) + 10 short feed clips (720×1280 H.264 MP4) |
| `reelyx/` | 30 vertical clips (720×1280 H.264 MP4, 8–19 s, silent) |
| `posters/` | poster frames for every feed clip and Reelyx clip |
| `avatars/` | 8 avatars for the demo creators |

The images and videos are generated locally (ffmpeg for the clips), so there is
no third-party footage and no licensing restriction. Install ffmpeg with
`winget install --id Gyan.FFmpeg` or set `FFMPEG_PATH`. Without ffmpeg the images
are still generated, but the video feed stays empty.

You can instead drop your own licensed files into `posts/` (jpg/png/webp/mp4/
mov) and `reelyx/` (mp4/mov). Every video needs a poster with the same file stem
in `posters/`; Reelyx also accepts `posters/r<stem>.*`.

## 2. Upload the media through the Worker

```bash
npm run media:demo:upload
```

The script signs in as the operator, calls `POST /sign-upload` for each object,
uploads to object storage, then verifies a `POST /sign-download` URL with a `HEAD` request.
Objects land under `<operator-user-id>/demo/...`, which is the Worker's required
per-user prefix.

The result is `builds/demo-media/manifest.json`:

```json
{
  "version": 1,
  "dataset": "friends_v1",
  "posts": [{ "media_type": "photo", "media_key": "<id>/demo/posts/001.png", "thumbnail_key": null }],
  "reelyx": [{ "media_key": "<id>/demo/reelyx/001.mp4", "thumbnail_key": "<id>/demo/posters/r001.png" }],
  "avatars": { "demo_creator_atlas": "<id>/demo/avatars/demo_creator_atlas.png" }
}
```

If any upload is missing, the seeder stops instead of writing a database row
that points at nothing.

## 3. Seed

```bash
npm run seed:demo
# equivalent: node scripts/seed-demo.mjs seed
```

Use a different manifest with `--manifest <path>`; seed accounts only (no posts
or videos) with `--profiles-only`.

The local verification run creates:

| Entity | Rows |
| --- | --- |
| Demo profiles | 58 (8 creators, 48 members, 2 non-loginable staff) |
| Posts + Reelyx | 130 (90 photo posts, 10 video posts, 30 Reelyx clips) |
| Likes / comments / saves | 1,677 / 324 / 182 |
| Accepted follows / pending requests | 910 / dozens |
| Collections / playlists | 6 / 4 |
| Reports / support tickets / audit events | 12 / 6 / 20 |
| Notices / warnings / restrictions | 6 / 4 / 2 |
| Admin notifications / deletion requests | 5 / 2 |

Counts follow the manifest length: the seeder uses at most 100 feed items and 30
Reelyx clips. Two feed posts stay `pending` so the moderation queue has real
work; all other demo content is `safe`.

## 4. Check status and integrity

```bash
npm run seed:demo:status    # per-entity registry counts for the dataset
npm run seed:demo:verify    # integrity + safety assertions
```

`verify` fails if media keys are empty, a video lacks a poster, no content is
visible, demo accounts gained a password, or relationships are orphaned.

## Re-seed and cleanup

Re-running `npm run seed:demo` is safe: ids are deterministic UUIDs (UUIDv5-style
from the dataset id), inserts use `ON CONFLICT DO NOTHING`, and profile updates
only refresh display name, bio and avatar.

```bash
npm run seed:demo:cleanup                 # dry run: prints what would be deleted
node scripts/seed-demo.mjs cleanup --yes  # delete the demo dataset
```

Cleanup removes demo engagement, follows, reports, tickets, notices,
notifications, audit rows, collections/playlists and admin roles, then deletes
the demo auth users. Real accounts, posts and media rows are never selected.

Uploaded objects are **not** deleted automatically. After cleanup, remove
`<operator-user-id>/demo/` from the bucket with your normal storage tooling.

## Local verification (no hosted backend required)

```bash
# Linux/macOS with PostgreSQL binaries on PATH:
npm run verify:demo

# Windows with the portable PostgreSQL 17 binaries used in this workspace:
$env:PG_BIN="C:\Android\pg\pgsql\bin"; npm run verify:demo
```

`scripts/verify-demo-local.mjs` starts a throwaway PostgreSQL cluster, applies
every migration including `demo_v11.sql`, seeds through the real CLI, re-seeds to
prove idempotency, checks RLS visibility as a signed-in user, follows a private
creator, cleans up (dry run + real), confirms real rows survive, and re-seeds.
It never connects to Neon. The current result is **21/21 checks passing**.

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| `Demo registry tables are missing` | Apply `neon/demo_v11.sql` with `DIRECT_URL`. |
| `Media manifest not found` | Run `npm run media:demo:upload -- --generate`, then the upload. |
| `The manifest has no posts` | Add files to `posts/` (or use `--profiles-only`). |
| `sign-upload failed` | Check the Worker is deployed, `EXPO_PUBLIC_MEDIA_SIGN_URL` is correct, and the operator can sign in. |
| `neon_auth.user has NOT NULL columns…` | The Neon Auth schema changed; extend `seedAuthUsers` in `scripts/seed-demo.mjs` instead of bypassing the check. |
| `e-mail … already belongs to auth user` | Another dataset owns the reserved demo address. Run cleanup with that `DEMO_DATASET` first. |
| `permission denied for table …` | Enable Neon **Data API → Grant public schema access**. |
| ffmpeg not found | `winget install --id Gyan.FFmpeg`, restart the shell, or set `FFMPEG_PATH`. |

## Admin screens

Demo staff accounts (`demo_staff_aria`, `demo_staff_ravi`) have `admin_roles`
rows but **no credentials**, so nobody can sign in as them. To use the admin
workspace yourself, sign in with your own account and bootstrap it once:

```bash
DATABASE_URL=... npm run seed:super-admin
```

Never give testers a super admin. If they need to see the moderation queue, give
their own account a moderator role through the admin UI after they sign up.
