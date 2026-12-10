import { mutation } from "./_generated/server";
import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import { components } from "./_generated/api";

/**
 * Creates the app user for a username-password sign-up. The signup mutation
 * itself only carries credentials, so the profile is completed right after
 * via `completeProfile`.
 */
export const createUserPassword = mutation({
  args: { method: v.object({ name: v.string(), profile: v.object({}) }) },
  returns: v.id("users"),
  handler: async (ctx, args) => {
    void args;
    return await ctx.db.insert("users", {
      account_status: "active",
      profile_visibility: "public",
      guardian_consent_status: "not_required",
      sensitive_content_opt_in: false,
      sensitive_content_reviewed: false,
      bio: "",
    });
  },
});

/** The signed-in user's own profile document. */
export const me = mutation({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx, components.auth);
    if (!userId) throw new Error("Not signed in.");
    return await ctx.db.get(userId as any);
  },
});
