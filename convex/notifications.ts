import { mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { requireUser, avatarUrlFor, areBlocked } from "./lib/guards";

// Notification types that should appear in the bell/activity feed (NOT direct messages)
const SOCIAL_NOTIFICATION_TYPES = new Set([
  "follow",
  "follow_request",
  "follow_accepted",
  "like",
  "comment",
  "shared_reel",
  "shared_post",
  "admin_notice",
  "system",
]);

function isSocialNotification(type: string): boolean {
  return SOCIAL_NOTIFICATION_TYPES.has(type);
}

/** The caller's notifications, newest first, plus the unread count. */
export const get_my_notifications = query({
  args: {},
  handler: async (ctx) => {
    const user = await requireUser(ctx);
    const rows = await ctx.db
      .query("notifications")
      .withIndex("by_user", (q: any) => q.eq("user_id", user._id))
      .order("desc")
      .collect();

    const visibleRows = [];
    for (const row of rows) {
      // Filter out direct message notifications entirely
      if (!isSocialNotification(row.type)) continue;
      
      if (!row.actor_id) {
        visibleRows.push(row);
        continue;
      }
      const actorDoc = await ctx.db.get(row.actor_id);
      if (!actorDoc || actorDoc.account_status !== "active") continue;
      if (await areBlocked(ctx, user._id, actorDoc._id)) continue;
      visibleRows.push(row);
    }

    const notifications = await Promise.all(
      visibleRows.map(async (row: any) => {
        let actor: any = null;
        if (row.actor_id) {
          const actorDoc = (await ctx.db.get(row.actor_id)) as any;
          actor = {
            id: row.actor_id,
            username: actorDoc?.username ?? null,
            display_name: actorDoc?.display_name ?? null,
            avatar_url: actorDoc ? await avatarUrlFor(ctx, actorDoc) : null,
          };
        }
        return {
          id: row._id,
          type: row.type,
          body: row.body ?? null,
          actor,
          target_id: row.target_id ?? null,
          read: Boolean(row.read),
          created_at: new Date(row._creationTime).toISOString(),
        };
      }),
    );
    const unread_count = visibleRows.filter((row: any) => !row.read).length;
    return { notifications, unread_count };
  },
});

/** Mark the given notifications (or, when omitted, all) as read. */
export const mark_notifications_read = mutation({
  args: { notification_ids: v.optional(v.array(v.id("notifications"))) },
  returns: v.null(),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    if (args.notification_ids && args.notification_ids.length > 0) {
      for (const id of args.notification_ids) {
        const row = await ctx.db.get(id);
        if (row && row.user_id === user._id && !row.read) {
          await ctx.db.patch(id, { read: true });
        }
      }
      return null;
    }
    const rows = await ctx.db
      .query("notifications")
      .withIndex("by_user", (q: any) => q.eq("user_id", user._id))
      .collect();
    for (const row of rows) {
      if (!row.read) await ctx.db.patch(row._id, { read: true });
    }
    return null;
  },
});

/** Delete one or more notifications permanently (user can remove any notification). */
export const delete_notifications = mutation({
  args: { notification_ids: v.array(v.id("notifications")) },
  returns: v.null(),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    for (const id of args.notification_ids) {
      const row = await ctx.db.get(id);
      if (row && row.user_id === user._id) {
        await ctx.db.delete(id);
      }
    }
    return null;
  },
});

/** Clean up legacy "message" type notifications (one-time migration). */
export const cleanup_legacy_message_notifications = mutation({
  args: {},
  returns: v.number(),
  handler: async (ctx) => {
    const rows = await ctx.db
      .query("notifications")
      .filter((q) => q.eq(q.field("type"), "message"))
      .collect();
    for (const row of rows) {
      await ctx.db.delete(row._id);
    }
    return rows.length;
  },
});
