# Convex conventions

TachiReel uses Clerk for authentication and Convex for application data,
functions, and file storage. Do not introduce Convex Auth or another identity,
database, or storage provider.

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

- Generate uploads with `ctx.storage.generateUploadUrl()`. The client POSTs
  file bytes and then registers the returned storage ID through an authenticated
  mutation.
- New profile, post, thumbnail, and support attachment references use
  `Id<"_storage">` and `v.id("_storage")`.
- Check MIME type, size, uploader, and references before saving or deleting
  storage IDs.
- `ctx.storage.getUrl()` returns a bearer-accessible URL. Use it for public
  profile pictures only. Private posts and support attachments must be served by
  the authenticated `/media` HTTP action, which repeats authorization checks.
- The app enforces a 5 MiB avatar limit and a 50 MiB post/Reelyx limit; uploads
  have a two-minute request timeout.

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
