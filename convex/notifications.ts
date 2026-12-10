import { mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { requireUser } from "./lib/guards";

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

    const notifications = await Promise.all(
      rows.map(async (row: any) => {
        let actor: any = null;
        if (row.actor_id) {
          const actorDoc = await ctx.db.get(row.actor_id);
          const avatar = actorDoc?.avatar_storage_id
            ? await ctx.storage.getUrl(actorDoc.avatar_storage_id)
            : actorDoc?.avatar_url ?? null;
          actor = {
            id: row.actor_id,
            username: actorDoc?.username ?? null,
            display_name: actorDoc?.display_name ?? null,
            avatar_url: avatar,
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
    const unread_count = rows.filter((row: any) => !row.read).length;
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
    const unread = await ctx.db
      .query("notifications")
      .withIndex("by_user", (q: any) => q.eq("user_id", user._id))
      .filter((q: any) => q.eq(q.field("read"), false))
      .collect();
    for (const row of unread) {
      await ctx.db.patch(row._id, { read: true });
    }
    return null;
  },
});
