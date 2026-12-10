# Convex migration status

Last updated: 2026-12-10

## Architecture

- Client: Expo SDK 58 / React Native 0.88, TypeScript only.
- Backend: Convex deployment `dev:colorful-bear-5`
  (`https://colorful-bear-5.ap-southeast-2.convex.cloud`).
- Auth: `@convex-dev/auth` username-password. `src/app/_layout.tsx` mounts
  `ConvexAuthProvider`; `src/lib/session.tsx` reads `api.users.me`.
- Media: Convex file storage. The client requests `api.media.generateUploadUrl`,
  uploads bytes in `src/lib/media.ts`, and resolves private URLs with
  `api.media.getUrl`. No storage secrets are present in the app.
- There is no Neon, PostgREST or Supabase client code, dependency or env var in
  `src/`.

## Done

- Auth screen (`src/app/auth.tsx`): sign-up (DOB, username, password),
  sign-in, sign-out, session restore, protected routing.
- Data layer modules ported to `api.*`: posts, likes, likes store,
  use-like-action, reelyx, search, messages, moderation, lifecycle, media,
  creator, support, session.
- Backend modules added: `comments`, `search`, `reelyx`, `support`, plus
  comment likes and support attachments tables.
- Screens migrated: home, discover, reelyx, profile, user profile, post detail,
  comments, create, edit-profile, settings, notifications, inbox/chat,
  follow-requests, guardian screens, support articles/tickets/new/chat, admin
  shell screens.
- Global like behaviour is implemented once in `src/lib/use-like-action.ts`
  (optimistic update, rollback, cross-instance sync).
- Build/config: `scripts/check-public-env.mjs` validates the Convex deployment
  and app origin; `scripts/build-android-apk.mjs` rejects DB URLs in
  `EXPO_PUBLIC_APP_URL`; stale Neon scripts removed.

## Staff admin

`convex/admin.ts` implements the staff workspace on Convex: `access`,
`dashboard`, `analytics`, user list/detail/edit/warn/notes/account state,
content list and moderation (approve, reject, flag, restore, feature, delete),
reports (resolve, dismiss, assign, priority, category, warn/suspend/remove),
tickets (reply, status, assign, priority, internal note), announcements,
deletion requests, help articles, audit list/export, community overview,
follow-request oversight. Every function re-reads `users.is_staff` and
`admin_role`, checks the permission, and appends an `audit_log` row with actor,
action, target and reason. `src/lib/admin.ts` maps its historical RPC names to
these functions.

Still unsupported (fails loudly): custom role creation/permission overrides,
admin settings persistence, notification templates, media bucket audit, and
`admin_get_user_lifecycle` restrictions.

## Remaining gaps (not READY)

1. **Creator Studio** — stats, own posts, caption edits, visibility, drafts,
   scheduling and pinned posts are stored on Convex. There is no collections or
   playlists UI in the client, so those tables were not added.
2. **Support chat assistant** — no Convex backend; the chat screen falls back to
   help articles and tickets.
3. **Email-based password reset** — username-password auth has no email
   provider configured. The reset screen explains changing the password from
   Settings.
4. **`EXPO_PUBLIC_APP_URL`** — must be the real deployed HTTPS web origin. It is
   deliberately unset, so `npm run check:env` and release builds fail until it
   is supplied. Do not use the Convex URL here.
5. Admin custom roles/templates/settings persistence and the bucket audit are
   not implemented on Convex; those screens report the gap instead of showing
   invented data.

## Verification

| Check | Result |
| --- | --- |
| `npx tsc --noEmit` | passes (0 errors) |
| `npm run lint` | 0 errors, warnings only (unused vars in generated/agent type files) |
| `npm test` | 13/13 pass |
| `npx expo export --platform android` | succeeds, bundle `dist/_expo/static/js/android/entry-*.hbc` (4.4 MB) |
| `npx convex run support:articles '{}'` | returns `[]` (deployment reachable) |
| `npm run check:env` | fails only on missing `EXPO_PUBLIC_APP_URL` |

The previous Metro failure `Unable to resolve module @neon/neon-js/supabase` is
resolved: `src/lib/neon.ts` and every import of it were removed.

## Android APK

Not built. The acceptance criteria are not met (admin backend and several
creator/support capabilities are unavailable), so producing an APK would
misrepresent the app as connected and complete. Once the gaps above are closed
and `EXPO_PUBLIC_APP_URL` is supplied, run `npm run build:android`.
