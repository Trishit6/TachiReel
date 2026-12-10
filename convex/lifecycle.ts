import { mutation, query } from "./_generated/server";
import { v, ConvexError } from "convex/values";
import { requireUser } from "./lib/guards";

/** Account lifecycle: deactivation, deletion grace period, notices. */

const DELETION_GRACE_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

async function openDeletionRequest(ctx: any, userId: string) {
  const rows = await ctx.db
    .query("deletion_requests")
    .withIndex("by_user", (q: any) => q.eq("user_id", userId))
    .order("desc")
    .collect();
  return rows.find((row: any) => !row.cancelled) ?? null;
}

function toDeletionRequest(row: any) {
  return {
    id: row._id,
    status: row.cancelled ? "cancelled" : "pending",
    reason: row.reason ?? "",
    requested_at: new Date(row._creationTime).toISOString(),
    scheduled_for: new Date(row.due_at).toISOString(),
    decision_note: null,
  };
}

/** Temporarily hide the account; the user stays signed in and can reactivate. */
export const deactivate_my_account = mutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const user = await requireUser(ctx);
    await ctx.db.patch(user._id, { account_status: "deactivated" });
    await ctx.db.insert("audit_log", {
      actor_id: user._id,
      event: "account.deactivated",
    });
    return null;
  },
});

/** Restore a self-deactivated account; blocked while a deletion is pending. */
export const reactivate_my_account = mutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const user = await requireUser(ctx);
    const pending = await openDeletionRequest(ctx, user._id);
    if (pending) throw new ConvexError("DELETION_PENDING");
    await ctx.db.patch(user._id, { account_status: "active" });
    await ctx.db.insert("audit_log", {
      actor_id: user._id,
      event: "account.reactivated",
    });
    return null;
  },
});

/** Start the 30-day deletion grace period; deactivates immediately. */
export const request_my_account_deletion = mutation({
  args: { reason: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    const pending = await openDeletionRequest(ctx, user._id);
    if (pending) throw new ConvexError("DELETION_ALREADY_REQUESTED");
    const due_at = Date.now() + DELETION_GRACE_DAYS * DAY_MS;
    const id = await ctx.db.insert("deletion_requests", {
      user_id: user._id,
      reason: (args.reason ?? "").trim().slice(0, 1000),
      due_at,
      cancelled: false,
    });
    await ctx.db.patch(user._id, { account_status: "deactivated" });
    await ctx.db.insert("audit_log", {
      actor_id: user._id,
      event: "account.deletion_requested",
      data: JSON.stringify({ deletion_request_id: id, due_at }),
    });
    const row = await ctx.db.get(id);
    return toDeletionRequest(row);
  },
});

export const cancel_my_account_deletion = mutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const user = await requireUser(ctx);
    const pending = await openDeletionRequest(ctx, user._id);
    if (!pending) throw new ConvexError("NO_DELETION_REQUEST");
    await ctx.db.patch(pending._id, { cancelled: true });
    await ctx.db.patch(user._id, { account_status: "active" });
    await ctx.db.insert("audit_log", {
      actor_id: user._id,
      event: "account.deletion_cancelled",
    });
    return null;
  },
});

export const get_my_deletion_request = query({
  args: {},
  handler: async (ctx) => {
    const user = await requireUser(ctx);
    const rows = await ctx.db
      .query("deletion_requests")
      .withIndex("by_user", (q: any) => q.eq("user_id", user._id))
      .order("desc")
      .collect();
    const row = rows[0];
    return row ? toDeletionRequest(row) : null;
  },
});

/** Account notices for the caller, newest first. */
export const get_my_notices = query({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    const limit = Math.min(Math.max(args.limit ?? 30, 1), 200);
    const rows = await ctx.db
      .query("account_notices")
      .withIndex("by_user", (q: any) => q.eq("user_id", user._id))
      .order("desc")
      .take(limit);
    return rows.map((row: any) => ({
      id: row._id,
      kind: "account" as const,
      title: row.title,
      body: row.body,
      created_at: new Date(row._creationTime).toISOString(),
      read_at: row.read ? new Date(row._creationTime).toISOString() : null,
    }));
  },
});

export const mark_my_notice_read = mutation({
  args: { notice_id: v.id("account_notices") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    const notice = await ctx.db.get(args.notice_id);
    if (!notice || notice.user_id !== user._id) throw new ConvexError("NOT_FOUND");
    if (!notice.read) await ctx.db.patch(args.notice_id, { read: true });
    return null;
  },
});
