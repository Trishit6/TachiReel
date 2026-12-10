import { mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { requireUser } from "./lib/guards";

/**
 * Per-user settings. `playback_prefs` is stored as a JSON string (the client
 * normalizes it with `normalizePlaybackPrefs`).
 */

async function settingsFor(ctx: any, userId: string) {
  return await ctx.db
    .query("user_settings")
    .withIndex("by_user", (q: any) => q.eq("user_id", userId))
    .first();
}

/** Returns the raw playback prefs JSON string, or null when unset. */
export const get_playback_prefs = query({
  args: {},
  returns: v.object({ playback_prefs: v.union(v.string(), v.null()) }),
  handler: async (ctx) => {
    const user = await requireUser(ctx);
    const doc = await settingsFor(ctx, user._id);
    return { playback_prefs: doc?.playback_prefs ?? null };
  },
});

/** Upsert the playback prefs JSON string for the caller. */
export const set_playback_prefs = mutation({
  args: { prefs: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    const doc = await settingsFor(ctx, user._id);
    if (doc) {
      await ctx.db.patch(doc._id, { playback_prefs: args.prefs });
    } else {
      await ctx.db.insert("user_settings", {
        user_id: user._id,
        playback_prefs: args.prefs,
      });
    }
    return null;
  },
});
