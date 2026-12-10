import { mutation, query } from "./_generated/server";
import { v, ConvexError } from "convex/values";
import { requireUser, avatarUrlFor } from "./lib/guards";

/**
 * User-level safety: blocks and reports. Blocked pairs must never see each
 * other's content, so every social query must consult `blocks` (the
 * equivalents live in the relevant modules).
 */

async function blockRow(ctx: any, blockerId: string, blockedId: string) {
  return await ctx.db
    .query("blocks")
    .withIndex("by_blocker", (q: any) =>
      q.eq("blocker_id", blockerId).eq("blocked_id", blockedId),
    )
    .first();
}

/** 'blocked' = caller blocked them, 'blocked_by' = they blocked the caller. */
export const get_block_state = query({
  args: { user_id: v.id("users") },
  returns: v.union(
    v.literal("blocked"),
    v.literal("blocked_by"),
    v.literal("none"),
  ),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    const outgoing = await blockRow(ctx, user._id, args.user_id);
    if (outgoing) return "blocked";
    const incoming = await blockRow(ctx, args.user_id, user._id);
    if (incoming) return "blocked_by";
    return "none";
  },
});

export const block_user = mutation({
  args: { user_id: v.id("users") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    if (args.user_id === user._id) throw new ConvexError("CANNOT_BLOCK_SELF");
    const peer = await ctx.db.get(args.user_id);
    if (!peer) throw new ConvexError("NOT_FOUND");
    const existing = await blockRow(ctx, user._id, args.user_id);
    if (!existing) {
      await ctx.db.insert("blocks", {
        blocker_id: user._id,
        blocked_id: args.user_id,
      });
    }
    const relationships = await ctx.db
      .query("follows")
      .withIndex("by_follower", (q: any) => q.eq("follower_id", user._id).eq("followed_id", args.user_id))
      .first();
    const reverse = await ctx.db
      .query("follows")
      .withIndex("by_follower", (q: any) => q.eq("follower_id", args.user_id).eq("followed_id", user._id))
      .first();
    if (relationships) await ctx.db.delete(relationships._id);
    if (reverse) await ctx.db.delete(reverse._id);
    return null;
  },
});

export const unblock_user = mutation({
  args: { user_id: v.id("users") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    const existing = await blockRow(ctx, user._id, args.user_id);
    if (existing) await ctx.db.delete(existing._id);
    return null;
  },
});

/** Profiles the caller has blocked, most recent first. */
export const get_my_blocked_users = query({
  args: {},
  handler: async (ctx) => {
    const user = await requireUser(ctx);
    const rows = await ctx.db
      .query("blocks")
      .withIndex("by_blocker", (q: any) => q.eq("blocker_id", user._id))
      .order("desc")
      .collect();

    return await Promise.all(
      rows.map(async (row: any) => {
        const blocked = (await ctx.db.get(row.blocked_id)) as any;
        return {
          id: row.blocked_id,
          username: blocked?.username ?? null,
          display_name: blocked?.display_name ?? null,
          avatar_url: blocked ? await avatarUrlFor(ctx, blocked) : null,
          blocked_at: new Date(row._creationTime).toISOString(),
        };
      }),
    );
  },
});

/** File a report about a user, post, or comment. */
export const report_user = mutation({
  args: {
    kind: v.union(v.literal("user"), v.literal("post"), v.literal("comment")),
    target_id: v.string(),
    category: v.string(),
    details: v.optional(v.string()),
  },
  returns: v.id("reports"),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    return await ctx.db.insert("reports", {
      reporter_id: user._id,
      kind: args.kind,
      target_id: args.target_id,
      category: args.category,
      details: args.details,
      status: "open",
    });
  },
});
