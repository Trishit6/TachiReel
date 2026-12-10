# Preview mode

When Convex or Clerk public configuration is missing, TachiReel can show
in-memory Preview fixtures from `src/lib/demo-data.ts`. Preview data is local to
the app session and is not saved to Convex; it must never be treated as a real
account or grant staff access.

Uploads, follow requests, notifications, and messages that need persistence
require a connected Clerk session and Convex deployment. Configure the public
variables documented in `.env.example` before exercising those flows.
