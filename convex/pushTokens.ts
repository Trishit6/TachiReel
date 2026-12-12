import { internalMutation, internalQuery, mutation } from "./_generated/server";
import { v } from "convex/values";
import { requireUser } from "./lib/guards";

/**
 * Expo push token registry.
 *
 * Tokens are derived from the signed-in identity, never from a client-supplied
 * user id. Expo tokens are per-install (not per-account), so installing an app
 * after switching accounts reuses the same token; registering it again moves
 * the row to the current user instead of leaving a stale recipient behind.
 */

const MAX_TOKEN_LENGTH = 512;
const MAX_DEVICE_ID_LENGTH = 200;

function normalizeToken(raw: string): string {
  const token = raw.trim();
  if (token.length < 10 || token.length > MAX_TOKEN_LENGTH || /\s/.test(token)) {
    throw new Error("INVALID_PUSH_TOKEN");
  }
  return token;
}

function normalizeDeviceId(raw: string | undefined): string | undefined {
  const deviceId = raw?.trim();
  if (!deviceId) return undefined;
  return deviceId.slice(0, MAX_DEVICE_ID_LENGTH);
}

/** Save the caller's current device token, replacing any previous owner. */
export const registerPushToken = mutation({
  args: {
    token: v.string(),
    platform: v.union(v.literal("ios"), v.literal("android")),
    deviceId: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    const token = normalizeToken(args.token);
    const deviceId = normalizeDeviceId(args.deviceId);
    const now = Date.now();

    const existing = await ctx.db
      .query("push_tokens")
      .withIndex("by_token", (q) => q.eq("token", token))
      .first();

    if (existing) {
      if (String(existing.userId) === String(user._id)) {
        await ctx.db.patch(existing._id, {
          platform: args.platform,
          deviceId,
          updatedAt: now,
        });
        return null;
      }
      // The device changed accounts; never keep delivering the old user's
      // notifications to it.
      await ctx.db.delete(existing._id);
    }

    if (deviceId) {
      const ownTokens = await ctx.db
        .query("push_tokens")
        .withIndex("by_user", (q) => q.eq("userId", user._id))
        .collect();
      for (const row of ownTokens) {
        if (row.deviceId === deviceId) await ctx.db.delete(row._id);
      }
    }

    await ctx.db.insert("push_tokens", {
      userId: user._id,
      token,
      platform: args.platform,
      ...(deviceId ? { deviceId } : {}),
      updatedAt: now,
    });
    return null;
  },
});

/** Remove the caller's token (called on sign-out and permission revocation). */
export const removePushToken = mutation({
  args: { token: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    const token = args.token.trim();
    if (!token) return null;
    const existing = await ctx.db
      .query("push_tokens")
      .withIndex("by_token", (q) => q.eq("token", token))
      .first();
    if (existing && String(existing.userId) === String(user._id)) {
      await ctx.db.delete(existing._id);
    }
    return null;
  },
});

/** Tokens for one recipient; used by the internal push action only. */
export const tokensForUser = internalQuery({
  args: { userId: v.id("users") },
  returns: v.array(v.string()),
  handler: async (ctx, args) => {
    const rows = await ctx.db
      .query("push_tokens")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .collect();
    return rows.map((row) => row.token);
  },
});

/** Drop a token Expo reports as unregistered, but only for that same user. */
export const deleteInvalidToken = internalMutation({
  args: { userId: v.id("users"), token: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("push_tokens")
      .withIndex("by_token", (q) => q.eq("token", args.token))
      .first();
    if (existing && String(existing.userId) === String(args.userId)) {
      await ctx.db.delete(existing._id);
    }
    return null;
  },
});
