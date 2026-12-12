import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { internal } from "../_generated/api";

type NewNotification = {
  user_id: Id<"users">;
  type: string;
  body: string;
  actor_id: Id<"users">;
  target_id: string;
  dedupe_key: string;
};

export async function insertNotification(ctx: MutationCtx, notification: NewNotification) {
  const existing = await ctx.db
    .query("notifications")
    .withIndex("by_user_dedupe_key", (q) =>
      q.eq("user_id", notification.user_id).eq("dedupe_key", notification.dedupe_key),
    )
    .first();
  if (existing) return existing._id;
  const id = await ctx.db.insert("notifications", { ...notification, read: false });
  // Push is schedule-only: the notification row commits even when Expo is
  // unreachable, and the action cleans up tokens Expo rejects.
  await ctx.scheduler.runAfter(0, internal.pushActions.sendExpoPush, {
    userId: notification.user_id,
    title: "TachiReel",
    body: notification.body,
    kind: notification.type,
    target: notification.target_id,
  });
  return id;
}
