import type { AuthConfig } from "convex/server";

/**
 * Clerk issues the session JWT (`convex` template) that the app sends to
 * Convex. `CLERK_JWT_ISSUER_DOMAIN` is the Clerk Frontend API URL set with
 * `npx convex env set CLERK_JWT_ISSUER_DOMAIN <frontend-api-url>`.
 */
export default {
  providers: [
    {
      domain: process.env.CLERK_JWT_ISSUER_DOMAIN!,
      applicationID: "convex",
    },
  ],
} satisfies AuthConfig;
