import { defineConfig } from "@neon/config/v1";

export default defineConfig({
  // The production branch already runs these services, so declare them here.
  // Leaving a service out of neon.ts does not disable it, but declaring the live
  // state keeps `neon deploy` from drifting: the Expo client needs Data API +
  // Neon Auth, the support assistant needs the AI Gateway, and the two
  // functions below are what the app calls.
  auth: true,
  dataApi: true,
  aiGateway: true,

  // Private media buckets, served through workers/media/ with presigned URLs.
  // Declaring them here makes new branches inherit the same bucket layout.
  buckets: {
    avatars: {},
    'post-media': {},
    'support-attachments': {},
  },

  functions: {
    // Public https origin for the Android app (Neon Auth trusted origin) and the
    // bridge from auth email links into the app's looply:// deep links.
    tachireelsite: {
      name: "TachiReel web origin",
      source: "./functions/tachireel-site/index.ts",
    },
    // Support assistant: verifies the caller's Neon Auth JWT, stores chat in
    // public.support_chat_messages, and answers through the branch AI Gateway.
    // No extra secrets: DATABASE_URL, NEON_AUTH_JWKS_URL and the gateway
    // credentials are injected by Neon.
    supportchat: {
      name: "TachiReel support chat",
      source: "./functions/tachireel-support-chat/index.ts",
    },
  },

  // Branch policy: per-branch tuning
  branch: (branch) => {
    if (branch.isDefault) {
      // Default branch: no overrides, uses project defaults
      return {};
    }
    if (!branch.exists) {
      // New non-default branches: auto-expire
      // Run `neon checkout <name>` to create a new branch with these settings
      return { ttl: "7d" };
    }
    // Existing branch: no changes
    return {};
  },
});
