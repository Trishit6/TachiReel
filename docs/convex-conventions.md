# Convex conventions

TachiReel uses Clerk for authentication, Convex for application data and
functions, and Backblaze B2 for object storage. Do not introduce Convex Auth or
another identity or database provider, and do not add a second storage provider.

## Server-side functions

- Import function builders from `./_generated/server` and validators from
  `convex/values`. Use generated `api` and `internal` references.
- Derive the caller from `ctx.auth.getUserIdentity()` and resolve the app user
  by its Clerk subject. Never trust a client-supplied user ID for an
  ownership-sensitive operation.
- Enforce account state, privacy, blocks, upload ownership, and admin
  permissions inside every query or mutation that needs them.
- Convex mutations are transactions. Use schema indexes and `ctx.db.get` or
  indexed reads for authorization and relationship checks.
- New posts remain pending moderation and must not be exposed until marked
  safe.

## File storage

- Uploads go to Backblaze B2 through `convex/b2.ts`. Signing and object I/O live
  in that `"use node"` action; database writes live in `convex/media.ts`.
- Every upload begins with an owner-bound `media_uploads` row (`provider: "b2"`,
  bucket, content type, size, object key) and is only usable after
  `confirmUpload` verifies the object with HEAD.
- Never trust an object key, MIME type, size or user id from the client. Re-check
  the upload record, bucket, owner, references and visibility server-side
  (`convex/lib/storage.ts`, `convex/lib/mediaPolicy.ts`).
- Reads go through the authenticated `/media` HTTP action, which repeats
  authorization and proxies a one-minute signed GET. Profile pictures are the
  only public objects.
- `ctx.storage.getUrl()` is only for legacy Convex-storage rows written before
  the B2 migration; do not add new calls.
- The app enforces 5 MiB for avatars, 10 MiB for support attachments and 50 MiB
  for post/Reelyx media; uploads have a two-minute request timeout.

## Client-side functions

- `src/lib/convex.ts` exports the shared `ConvexReactClient`, generated `api`,
  and configuration helpers.
- Use Convex queries/mutations or query subscriptions for application state.
  Keep the existing app profile mapping and public route helpers.
- `npm run typecheck` covers app and Convex code. `tests/` uses `node:test` and
  imports pure TypeScript modules directly.

## Generated files and installed SDK

- Regenerate API bindings with `npx convex codegen`; do not hand-edit
  `convex/_generated/`.
- Before using version-specific Convex APIs, read
  `node_modules/convex/docs/what-to-use-when.md` and the relevant installed
  guide. Do not assume older Convex APIs are still current.
