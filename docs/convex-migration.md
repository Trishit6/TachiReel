# Convex migration plan

Status: **planned — not started**. This document is the agreed roadmap for
replacing the Neon (Data API + Neon Auth + Object Storage) backend with Convex.
The Neon stack stays live and untouched until stage 5 completes.

## Why this is staged, not a swap

- 42 files import the Neon client (`src/lib/neon.ts`); 16 of 33 `src/lib`
  modules depend on it.
- 46 `.rpc()` calls (Postgres functions) and 32 table-select call sites need
  Convex equivalents.
- Row-level security does not exist in Convex. Every RLS policy in
  `neon/*.sql` (minor safety, private follows, post review gating, private
  media) must become explicit `ctx.auth` checks inside each query/mutation.
- Neon Auth is replaced by Convex Auth (or Better Auth with the Convex
  adapter). The SecureStore cookie-jar fetch in `src/lib/neon.ts` and the
  web-crypto polyfill chain exist only for Neon Auth and are deleted with it.

## Inventory → Convex mapping

| Today (Neon) | Convex counterpart |
| --- | --- |
| `src/lib/neon.ts` client + cookie persistence | `convex/react` `ConvexReactClient` + `useQuery`/`useMutation`; token handled by `convex/react` |
| Neon Auth (`signInWithPassword` etc.) | Convex Auth application layer (`convex/auth.ts`) |
| `neon/schema.sql` … `oversight_v10.sql` migrations | `convex/schema.ts` (tables: `profiles`, `posts`, `post_media`, `comments`, `reelyx_clips`, `follows`, `follow_requests`, `messages`, `conversations`, `notifications`, `likes`, `reports`, `support_*`, `admin_*`, `demo_registry`) |
| 46 Postgres RPCs (`create_profile`, `follow_user`, `start_conversation`, `admin_*`, …) | One Convex mutation/action per RPC in `convex/` modules, with the RLS rules inlined as guards |
| `workers/media` presign Worker | Convex file storage (`ctx.storage`) + `storage.getUrl`; delete the Cloudflare Worker |
| `functions/tachireel-support-chat` (Deno) | Convex action calling the LLM provider with `fetch`; secrets via Convex env |
| `server/` Hono API (unused by the app) | Delete; Convex functions replace it |
| `EXPO_PUBLIC_NEON_URL` env | `EXPO_PUBLIC_CONVEX_URL` |
| Demo mode (no-Neon fallback) | Keep: gate on `EXPO_PUBLIC_CONVEX_URL` absence |

## Stages

Each stage ends with `npm run lint && npm run typecheck && npm test` green.

1. **Scaffold.** `npx expo install convex`; `npx convex dev` init; write
   `convex/schema.ts` covering the full table set above; add
   `EXPO_PUBLIC_CONVEX_URL` to `.env.example`; Convex Auth application
   function. No app code changes.
2. **Auth.** Replace `src/lib/session.tsx` + `src/lib/auth.ts` with Convex
   Auth; delete the cookie-jar fetch, `web-crypto-polyfill` import chain
   (keep the polyfill file only if still referenced), SecureStore cookie
   persistence. Screens: login, signup, reset.
3. **Profiles + minor safety.** Port `create_profile`,
   `protect_profile_safety_fields`, guardian-consent RPCs as mutations with
   server-side DOB/`is_minor` derivation. Port `set_my_privacy`,
   follow/follow-request RPCs.
4. **Content.** Posts, Reelyx, comments, likes, notifications, search,
   messages (inbox + `start_conversation`). Keep the "invisible until
   reviewed" rule: queries filter `sensitive_review_status === 'safe'`.
5. **Admin + support.** Port the admin permission matrix
   (`admin_permissions_for_role`) to a `roles.ts` helper; every admin
   mutation re-checks permissions. Port support tickets; replace the Deno
   function with a Convex action. Migrate media to `ctx.storage`, then
   delete `workers/`, `server/`, `neon/`, `drizzle/`, and the
   Supabase→Neon migration script.
6. **Demo data + release.** Re-point `scripts/seed-demo` pipeline at the
   Convex data set; update AGENTS.md, README, docs/NEON.md; full regression
   (both web and Android layouts).

## Open decisions

- Convex Auth vs Better Auth on Convex (affects stage 2 API shape).
- Deployment target for the support LLM action.
- Whether demo dataset is regenerated in Convex or dropped.
