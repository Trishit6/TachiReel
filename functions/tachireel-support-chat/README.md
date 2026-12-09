# tachireel-support-chat

Server-side support assistant for TachiReel. The app never receives an AI key.
The function verifies the signed-in user's Neon Auth JWT, stores only that
user's messages, and writes replies itself.

## Setup

1. Apply `neon/schema.sql`, then `neon/admin_schema.sql`, then
   `neon/admin_rbac_v2.sql` so `public.support_chat_messages` exists.
2. Deploy this function to a Deno-compatible host (Deno Deploy, Vercel, or a
   Neon function). It needs these **server-only** secrets:

   ```bash
   DATABASE_URL=postgresql://...        # Neon Postgres connection string
   # Neon Auth JWKS endpoint (public URL; Neon injects it for Neon Functions):
   NEON_AUTH_JWKS_URL=https://<branch>.neonauth.<region>.aws.neon.tech/<db>/auth/.well-known/jwks.json
   SUPPORT_AI_API_KEY=your-server-side-key
   SUPPORT_AI_MODEL=gpt-4o-mini
   ```

   Never prefix these with `EXPO_PUBLIC_*`.
3. Set `EXPO_PUBLIC_SUPPORT_CHAT_URL` in the app's `.env` to the deployed
   function URL, then restart Expo.

## Verify JWT handling locally

```bash
npm run support:verify-jwt
```

The check reads `NEON_AUTH_JWKS_URL` from the shell or the repo `.env`, runs the
real handler with a dummy `DATABASE_URL`/AI Gateway env, and requires 401s for
no auth, a garbage bearer, and a forged EdDSA token carrying the branch's real
`kid` — plus an actual fetch of the branch JWKS. A spawned positive control then
serves a local JWKS and a correctly signed token and requires 400 for an empty
message (auth passed) and 401 for a non-UUID subject. If
`EXPO_PUBLIC_SUPPORT_CHAT_URL` is set, the deployed function is probed too. No
database, AI, or account credentials are used, and the module-level JWKS/env
reads are isolated per process.

## Behaviour

- Unauthenticated calls are rejected.
- The user id comes from the verified JWT, never from the request body.
- Chat context is the caller's own most recent messages.
- Requests are rate-limited to six user messages per minute.
- If the function or its secrets are missing, the app shows a setup message and
  falls back to the help articles and FAQ. No simulated replies are returned.
