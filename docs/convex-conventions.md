# Convex port conventions (for all migration work)

Read this before touching any file. The stack: the backend is **Convex**
(`convex/`), auth is **@convex-dev/auth 2.1 username-password**. The old Neon
stack, `server/`, `workers/`, `functions/`, `drizzle/` are deleted.

## Server side (`convex/*.ts`)

- Import builders from `"./_generated/server"`, validators from
  `"convex/values"`, and `api`/`internal` from `"./_generated/api"`.
- Get the caller: `const user = await requireUser(ctx);` — implement
  `requireUser` in `convex/lib/guards.ts` as:
  `const id = await getAuthUserId(ctx, components.auth)` (import
  `getAuthUserId` from `@convex-dev/auth/server` and `components` from
  `"./_generated/api"`); throw `new ConvexError("UNAUTHENTICATED")` when null.
- The tables are defined in `convex/schema.ts`. Document `_id` is the id
  clients see; `_creationTime` is the timestamp (ms epoch).
- **RLS rules that lived in Postgres are now in functions:** queries only
  return posts with `sensitive_review_status === "safe"` (except when the
  caller is the author or a staff user); private profiles are hidden unless
  the viewer follows them (follows row with `status: "accepted"`); blocked
  pairs see nothing of each other; `is_minor` users never see
  `sensitive` content. Never loosen these.
- A "staff" user has `is_staff: true` on `users`. Admin permission checks:
  re-read `admin_role`/`is_staff` from `ctx.db.get(userId)` inside every
  admin mutation; never trust client args.
- Returning media: return `{ media_url, poster_url }` resolved from storage
  via `await ctx.storage.getUrl(storageId)`.

## Client side (`src/lib/*`)

- `src/lib/convex.ts` exports `backend` (the `ConvexReactClient` singleton or
  `null`), `isConvexConfigured`, `isDemoMode`, `api`, `BackendClient`,
  `requireBackend`, `isTeen`, `canViewSensitiveContent`.
- Every lib function keeps its **exact exported name and signature**, with
  `client: NeonClient` replaced by `client: BackendClient | null` (the
  first parameter stays the client). Screens must not need changes beyond
  the mechanical `neon` → `backend` import swap.
- Keep every demo-mode branch (`if (!client) ...` returning demo data)
  unchanged.
- Replace each Neon `.from(...)/.rpc(...)` call with
  `client.query(api.<module>.<fn>, args)` or
  `client.mutation(api.<module>.<fn>, args)`.
- The generated `api` types are `any` until `npx convex dev` regenerates
  `_generated/`; keep call sites simple so typed refs drop in.
- Shape-mapping helpers (e.g. `toVideo`, `mapVideoPost`) keep producing the
  same exported types (`FeedPost`, `ReelyxVideo`, ...). Map server rows to
  those types inside the lib function; `created_at` must be an ISO string
  (use `new Date(doc._creationTime).toISOString()`), ids are `doc._id`.
- Import storage URLs: `media.ts` uploads now go through
  `api.media.generateUploadUrl` + a plain `fetch` PUT of the ArrayBuffer
  (no more S3 presigner, no media Worker). Downloads use
  `api.media.getUrl` returning `{ url }` for a storage id.

## Files that are done and must not change

- `convex/schema.ts`, `convex/convex.config.ts`, `convex/auth.ts`,
  `src/lib/convex.ts`, `convex/_generated/*` (stubs; codegen will overwrite).
