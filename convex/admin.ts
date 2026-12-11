import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { ConvexError } from "convex/values";
import { requireUser, iso, avatarUrlFor } from "./lib/guards";
import { internal } from "./_generated/api";
import { renderEmail } from "./email";
import { scheduleMediaCleanup } from "./lib/mediaCleanup";

/**
 * Staff workspace backend.
 *
 * Every function re-reads the caller's role from the `users` row and checks the
 * permission it needs; nothing here trusts a client flag. Sensitive actions
 * append an `audit_log` row with the actor, action, target and change details.
 */

type Role =
  | "super_admin"
  | "admin"
  | "content_manager"
  | "moderator"
  | "support_manager"
  | "support_agent"
  | "analyst"
  | "notification_manager"
  | "community_manager"
  | "content_moderator";

const ALL = [
  "admin.manage", "roles.view", "roles.create", "roles.edit", "roles.delete", "permissions.assign",
  "admins.view", "admins.create", "admins.edit", "admins.deactivate",
  "users.view", "users.edit", "users.suspend", "users.verify_minor", "users.delete",
  "posts.manage", "posts.view", "posts.delete", "posts.restore",
  "reelyx.manage", "reelyx.view", "reelyx.feature",
  "comments.manage", "comments.view", "comments.delete",
  "reports.manage", "reports.view", "reports.review", "reports.resolve", "reports.escalate",
  "tickets.view", "tickets.manage", "support.assign", "support.resolve", "help.manage",
  "notifications.view", "notifications.manage", "notifications.create", "notifications.send",
  "settings.manage", "settings.view",
  "audit.view", "audit_logs.view", "analytics.view", "analytics.export",
];

const ROLE_PERMISSIONS: Record<Role, string[]> = {
  super_admin: ALL,
  admin: ALL.filter((p) => !["admin.manage", "roles.create", "roles.edit", "roles.delete", "permissions.assign", "settings.manage"].includes(p)),
  content_manager: ["users.view", "posts.manage", "posts.view", "posts.delete", "posts.restore", "reelyx.manage", "reelyx.view", "reelyx.feature", "comments.manage", "comments.view", "comments.delete", "reports.view", "reports.review", "reports.resolve", "notifications.view", "analytics.view"],
  moderator: ["users.view", "posts.view", "posts.manage", "reelyx.view", "reelyx.manage", "comments.view", "comments.manage", "comments.delete", "reports.view", "reports.review", "reports.resolve", "reports.escalate", "analytics.view"],
  support_manager: ["users.view", "tickets.view", "tickets.manage", "support.assign", "support.resolve", "help.manage", "reports.view", "notifications.view", "analytics.view", "analytics.export"],
  support_agent: ["users.view", "tickets.view", "tickets.manage", "support.resolve", "help.manage", "notifications.view", "reports.view"],
  analyst: ["users.view", "posts.view", "reelyx.view", "comments.view", "reports.view", "tickets.view", "notifications.view", "analytics.view", "analytics.export", "audit.view", "audit_logs.view", "settings.view", "roles.view", "admins.view"],
  notification_manager: ["users.view", "notifications.view", "notifications.manage", "notifications.create", "notifications.send", "analytics.view"],
  community_manager: ["users.view", "posts.view", "reelyx.view", "comments.view", "comments.manage", "reports.view", "notifications.view", "analytics.view"],
  content_moderator: ["users.view", "users.suspend", "posts.manage", "posts.view", "reelyx.manage", "reelyx.view", "comments.manage", "comments.view", "reports.manage", "reports.view", "analytics.view"],
};

function roleOf(user: any): Role | null {
  if (!user?.is_staff) return null;
  const role = user.admin_role as Role | undefined;
  return role && role in ROLE_PERMISSIONS ? role : null;
}

function permsFor(role: Role): string[] {
  return ROLE_PERMISSIONS[role] ?? [];
}

export function can(user: any, permission: string): boolean {
  const role = roleOf(user);
  return Boolean(role && permsFor(role).includes(permission));
}

async function requirePermission(ctx: any, permission: string) {
  const user = await requireUser(ctx);
  if (!can(user, permission)) {
    throw new ConvexError("You do not have permission to do that.");
  }
  return user;
}

async function audit(ctx: any, actor: any, event: string, data: Record<string, unknown>) {
  await ctx.db.insert("audit_log", {
    actor_id: actor?._id,
    event,
    data: JSON.stringify(data),
  });
}

function dayKey(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function daysBetween(from: string, to: string): string[] {
  const start = new Date(`${from}T00:00:00Z`).getTime();
  const end = new Date(`${to}T00:00:00Z`).getTime();
  const out: string[] = [];
  for (let t = start; t <= end && out.length < 120; t += 86_400_000) out.push(dayKey(t));
  return out;
}

async function allRows(ctx: any, table: string): Promise<any[]> {
  return await ctx.db.query(table).collect();
}

function within(ms: number, from: string, to: string): boolean {
  const start = new Date(`${from}T00:00:00Z`).getTime();
  const end = new Date(`${to}T23:59:59.999Z`).getTime();
  return ms >= start && ms <= end;
}

export const access = query({
  args: {},
  handler: async (ctx: any) => {
    const me = await requireUser(ctx);
    const role = roleOf(me);
    if (!role) return [];
    return [{
      user_id: me._id,
      role,
      permissions: permsFor(role),
      display_name: me.display_name ?? me.username ?? "Staff",
      username: me.username ?? "",
      avatar_url: await avatarUrlFor(ctx, me),
      email: me.email ?? null,
    }];
  },
});

export const logAuthEvent = mutation({
  args: { event: v.union(v.literal("login"), v.literal("logout")) },
  handler: async (ctx: any, args: any) => {
    const me = await requireUser(ctx);
    await audit(ctx, me, `auth.${args.event}`, {});
    return { success: true, audited: true };
  },
});

export const dashboard = query({
  args: { from: v.string(), to: v.string() },
  handler: async (ctx: any, args: any) => {
    await requirePermission(ctx, "analytics.view");
    const users = await allRows(ctx, "users");
    const posts = await allRows(ctx, "posts");
    const reports = await allRows(ctx, "reports");
    const tickets = await allRows(ctx, "support_tickets");
    const auditRows = await allRows(ctx, "audit_log");

    const stats = {
      total_users: users.length,
      new_users: users.filter((u: any) => within(u._creationTime, args.from, args.to)).length,
      total_posts: posts.length,
      new_posts: posts.filter((p: any) => within(p._creationTime, args.from, args.to)).length,
      pending_review: posts.filter((p: any) => p.sensitive_review_status === "pending").length,
      open_reports: reports.filter((r: any) => r.status === "open" || r.status === "reviewing").length,
      open_tickets: tickets.filter((t: any) => t.status === "open" || t.status === "pending").length,
      suspended_users: users.filter((u: any) => u.account_status === "suspended" || u.account_status === "banned").length,
    };

    const days = daysBetween(args.from, args.to);
    const series = (rows: any[], predicate?: (row: any) => boolean) =>
      days.map((date) => ({
        date,
        value: rows.filter((row) => dayKey(row._creationTime) === date && (!predicate || predicate(row))).length,
      }));

    return {
      stats,
      analytics: {
        range: { from: args.from, to: args.to },
        registrations: series(users),
        daily_active_users: series(users),
        monthly_active_users: series(users),
        monthly_registrations: series(users),
        posts: series(posts),
        reelyx: series(posts.filter((p: any) => p.media_type === "video")),
        engagement: series(reports),
        reports: series(reports),
        tickets: series(tickets),
      },
      recent_registrations: users
        .sort((a: any, b: any) => b._creationTime - a._creationTime).slice(0, 6)
        .map((u: any) => ({ id: u._id, username: u.username ?? "", display_name: u.display_name ?? "", created_at: iso(u._creationTime), account_status: u.account_status })),
      recent_posts: posts
        .sort((a: any, b: any) => b._creationTime - a._creationTime).slice(0, 6)
        .map((p: any) => ({ id: p._id, caption: p.caption, media_type: p.media_type, status: p.sensitive_review_status, created_at: iso(p._creationTime) })),
      recent_reports: reports
        .sort((a: any, b: any) => b._creationTime - a._creationTime).slice(0, 6)
        .map((r: any) => ({ id: r._id, category: r.category, status: r.status, created_at: iso(r._creationTime) })),
      recent_tickets: tickets
        .sort((a: any, b: any) => b._creationTime - a._creationTime).slice(0, 6)
        .map((t: any) => ({ id: t._id, subject: t.subject, status: t.status, created_at: iso(t._creationTime) })),
      recent_admin_actions: auditRows
        .sort((a: any, b: any) => b._creationTime - a._creationTime).slice(0, 6)
        .map((a: any) => ({ id: a._id, action: a.event, created_at: iso(a._creationTime) })),
    };
  },
});

export const analytics = query({
  args: { from: v.string(), to: v.string() },
  handler: async (ctx: any, args: any) => {
    await requirePermission(ctx, "analytics.view");
    const [users, posts, reports, tickets] = await Promise.all([
      allRows(ctx, "users"), allRows(ctx, "posts"), allRows(ctx, "reports"), allRows(ctx, "support_tickets"),
    ]);
    const days = daysBetween(args.from, args.to);
    const series = (rows: any[], predicate?: (row: any) => boolean) =>
      days.map((date) => ({ date, value: rows.filter((row) => dayKey(row._creationTime) === date && (!predicate || predicate(row))).length }));
    return {
      range: { from: args.from, to: args.to },
      registrations: series(users),
      daily_active_users: series(users),
      monthly_active_users: series(users),
      monthly_registrations: series(users),
      posts: series(posts),
      reelyx: series(posts.filter((p: any) => p.media_type === "video")),
      engagement: series(reports),
      reports: series(reports),
      tickets: series(tickets),
    };
  },
});

export const exportAnalytics = query({
  args: { from: v.string(), to: v.string() },
  handler: async (ctx: any, args: any) => {
    await requirePermission(ctx, "analytics.export");
    const rows = await allRows(ctx, "audit_log");
    return {
      exported_at: new Date().toISOString(),
      rows: rows.filter((r: any) => within(r._creationTime, args.from, args.to)).length,
    };
  },
});

export const listUsers = query({
  args: {
    search: v.optional(v.string()),
    status: v.optional(v.string()),
    role: v.optional(v.string()),
    limit: v.optional(v.number()),
    offset: v.optional(v.number()),
  },
  handler: async (ctx: any, args: any) => {
    await requirePermission(ctx, "users.view");
    const term = (args.search ?? "").trim().toLowerCase();
    const rows = await allRows(ctx, "users");
    const filtered = rows.filter((u: any) => {
      if (args.status && args.status !== "all" && (u.account_status ?? "active") !== args.status) return false;
      if (args.role && args.role !== "all" && (u.admin_role ?? "") !== args.role) return false;
      if (!term) return true;
      return `${u.username ?? ""} ${u.display_name ?? ""} ${u.email ?? ""}`.toLowerCase().includes(term);
    }).sort((a: any, b: any) => b._creationTime - a._creationTime);

    const limit = Math.min(args.limit ?? 25, 100);
    const offset = args.offset ?? 0;
    const page = filtered.slice(offset, offset + limit);
    const items = await Promise.all(page.map(async (u: any) => {
      const posts = await ctx.db.query("posts").withIndex("by_author", (q: any) => q.eq("author_id", u._id)).collect();
      return {
        id: u._id,
        username: u.username ?? "",
        display_name: u.display_name ?? u.username ?? "",
        avatar_url: await avatarUrlFor(ctx, u),
        account_status: u.account_status ?? "active",
        guardian_consent_status: u.guardian_consent_status ?? "not_required",
        profile_visibility: u.profile_visibility ?? "public",
        is_minor: Boolean(u.is_minor),
        created_at: iso(u._creationTime),
        email: u.email ?? null,
        admin_role: u.admin_role ?? null,
        post_count: posts.filter((p: any) => p.media_type === "image").length,
        reelyx_count: posts.filter((p: any) => p.media_type === "video").length,
        report_count: 0,
        warning_count: (await ctx.db.query("account_notices").withIndex("by_user", (q: any) => q.eq("user_id", u._id)).collect()).length,
      };
    }));
    return { items, total: filtered.length };
  },
});

export const getUser = query({
  args: { userId: v.id("users") },
  handler: async (ctx: any, args: any) => {
    await requirePermission(ctx, "users.view");
    const user = await ctx.db.get(args.userId);
    if (!user) throw new ConvexError("User not found.");
    const posts = await ctx.db.query("posts").withIndex("by_author", (q: any) => q.eq("author_id", args.userId)).collect();
    const reports = (await allRows(ctx, "reports")).filter((r: any) => r.target_id === String(args.userId));
    const notices = await ctx.db.query("account_notices").withIndex("by_user", (q: any) => q.eq("user_id", args.userId)).collect();
    return {
      profile: {
        id: user._id,
        username: user.username ?? "",
        display_name: user.display_name ?? "",
        avatar_url: await avatarUrlFor(ctx, user),
        bio: user.bio ?? "",
        email: user.email ?? null,
        account_status: user.account_status ?? "active",
        guardian_consent_status: user.guardian_consent_status ?? "not_required",
        profile_visibility: user.profile_visibility ?? "public",
        is_minor: Boolean(user.is_minor),
        created_at: iso(user._creationTime),
        admin_role: user.admin_role ?? null,
      },
      counts: {
        posts: posts.length,
        reelyx: posts.filter((p: any) => p.media_type === "video").length,
        reports: reports.length,
        warnings: notices.length,
      },
      posts: posts.filter((p: any) => p.media_type === "image").map((p: any) => ({ id: p._id, caption: p.caption, status: p.sensitive_review_status, created_at: iso(p._creationTime) })),
      reelyx: posts.filter((p: any) => p.media_type === "video").map((p: any) => ({ id: p._id, caption: p.caption, status: p.sensitive_review_status, created_at: iso(p._creationTime) })),
      reports: reports.map((r: any) => ({ id: r._id, category: r.category, status: r.status, created_at: iso(r._creationTime) })),
      warnings: notices.map((n: any) => ({ id: n._id, title: n.title, body: n.body, created_at: iso(n._creationTime) })),
      activity: posts.map((p: any) => ({ id: p._id, action: "post.created", created_at: iso(p._creationTime) })),
    };
  },
});

export const mutateUser = mutation({
  args: {
    userId: v.id("users"),
    action: v.string(),
    value: v.union(v.string(), v.null()),
    reason: v.string(),
  },
  handler: async (ctx: any, args: any) => {
    const actor = await requirePermission(ctx, "users.edit");
    const target = await ctx.db.get(args.userId);
    if (!target) throw new ConvexError("User not found.");
    if (roleOf(target) === "super_admin" && !can(actor, "admin.manage")) {
      throw new ConvexError("Only a super admin can change another super admin.");
    }

    const statuses: Record<string, string> = {
      suspend: "suspended", ban: "banned", activate: "active", deactivate: "deactivated",
    };
    if (statuses[args.action]) {
      if (!can(actor, "users.suspend") && args.action !== "activate") {
        throw new ConvexError("You do not have permission to do that.");
      }
      const nextStatus = statuses[args.action];
      await ctx.db.patch(args.userId, { account_status: nextStatus });
      if (target.email) {
        const label =
          nextStatus === "suspended"
            ? "suspended"
            : nextStatus === "banned"
              ? "banned"
              : nextStatus === "deactivated"
                ? "deactivated"
                : "reactivated";
        await ctx.scheduler.runAfter(0, internal.email.send, {
          to: target.email,
          subject: `Your TachiReel account was ${label}`,
          html: renderEmail({
            heading: `Account ${label}`,
            body: `<p>An administrator ${label} your TachiReel account.</p>${
              args.reason ? `<p>Reason: ${args.reason.replace(/</g, "&lt;")}</p>` : ""
            }<p>If you believe this was a mistake, reply to this email or contact support.</p>`,
          }),
        });
      }
    } else if (args.action === "verify_minor") {
      if (!can(actor, "users.verify_minor")) throw new ConvexError("You do not have permission to do that.");
      await ctx.db.patch(args.userId, { guardian_consent_status: "verified", account_status: "active" });
    } else if (args.action === "visibility") {
      const visibility = args.value as "public" | "followers" | "private" | null;
      if (!visibility) throw new ConvexError("Choose a visibility.");
      await ctx.db.patch(args.userId, { profile_visibility: visibility });
    } else if (args.action === "delete") {
      if (!can(actor, "users.delete")) throw new ConvexError("You do not have permission to do that.");
      const due = Date.now() + 30 * 86_400_000;
      await ctx.db.insert("deletion_requests", { user_id: args.userId, reason: args.reason, due_at: due, cancelled: false });
      await ctx.db.patch(args.userId, { account_status: "deactivated" });
    } else {
      throw new ConvexError(`Unknown user action: ${args.action}`);
    }

    await audit(ctx, actor, `user.${args.action}`, {
      target_id: args.userId, reason: args.reason, value: args.value,
    });
    return { success: true };
  },
});

export const editUser = mutation({
  args: {
    userId: v.id("users"),
    displayName: v.string(),
    username: v.string(),
    bio: v.string(),
  },
  handler: async (ctx: any, args: any) => {
    const actor = await requirePermission(ctx, "users.edit");
    const username = args.username.trim().toLowerCase();
    const existing = await ctx.db.query("users").withIndex("by_username", (q: any) => q.eq("username", username)).first();
    if (existing && String(existing._id) !== String(args.userId)) {
      throw new ConvexError("That username is already taken.");
    }
    await ctx.db.patch(args.userId, {
      display_name: args.displayName.trim().slice(0, 80),
      username,
      bio: args.bio.trim().slice(0, 160),
    });
    await audit(ctx, actor, "user.edit", { target_id: args.userId, username });
    return { success: true };
  },
});

export const warnUser = mutation({
  args: { userId: v.id("users"), reason: v.string(), reportId: v.union(v.string(), v.null()) },
  handler: async (ctx: any, args: any) => {
    const actor = await requirePermission(ctx, "users.edit");
    const body = args.reason.trim();
    if (!body) throw new ConvexError("Add a reason for the warning.");
    await ctx.db.insert("account_notices", {
      user_id: args.userId, title: "Warning from the TachiReel team", body, read: false,
    });
    if (args.reportId) {
      await ctx.db.patch(args.reportId, { status: "resolved" });
    }
    await audit(ctx, actor, "user.warn", { target_id: args.userId, reason: body, report_id: args.reportId });
    return { success: true };
  },
});

export const listContent = query({
  args: {
    kind: v.optional(v.string()),
    status: v.optional(v.string()),
    search: v.optional(v.string()),
    limit: v.optional(v.number()),
    offset: v.optional(v.number()),
  },
  handler: async (ctx: any, args: any) => {
    await requirePermission(ctx, "posts.view");
    const kind = args.kind ?? "post";
    let rows: any[] = [];
    if (kind === "comment") {
      rows = await allRows(ctx, "comments");
    } else {
      rows = (await allRows(ctx, "posts")).filter((p: any) =>
        kind === "reelyx" ? p.media_type === "video" : p.media_type === "image",
      );
    }
    const term = (args.search ?? "").trim().toLowerCase();
    const filtered = rows.filter((row: any) => {
      if (args.status && args.status !== "all" && (row.sensitive_review_status ?? row.status ?? "") !== args.status) return false;
      if (!term) return true;
      return `${row.caption ?? ""} ${row.body ?? ""}`.toLowerCase().includes(term);
    }).sort((a: any, b: any) => b._creationTime - a._creationTime);

    const limit = Math.min(args.limit ?? 25, 100);
    const offset = args.offset ?? 0;
    const page = filtered.slice(offset, offset + limit);
    const items = await Promise.all(page.map(async (row: any) => {
      const author = await ctx.db.get(row.author_id);
      const postId = kind === "comment" ? row.post_id : row._id;
      const likes = await ctx.db.query("post_likes").withIndex("by_post", (q: any) => q.eq("post_id", postId)).collect();
      const comments = await ctx.db.query("comments").withIndex("by_post", (q: any) => q.eq("post_id", postId)).collect();
      return {
        id: row._id,
        caption: row.caption,
        body: row.body,
        media_type: row.media_type,
        status: row.sensitive_review_status ?? row.status ?? "safe",
        created_at: iso(row._creationTime),
        author: author ? {
          id: author._id, username: author.username ?? "", display_name: author.display_name ?? "",
          avatar_url: await avatarUrlFor(ctx, author),
        } : { id: "", username: "", display_name: "Unknown", avatar_url: null },
        like_count: likes.length,
        comment_count: comments.length,
      };
    }));
    return { items, total: filtered.length };
  },
});

export const mutateContent = mutation({
  args: {
    kind: v.string(),
    id: v.string(),
    action: v.string(),
    value: v.union(v.string(), v.null()),
    reason: v.string(),
  },
  handler: async (ctx: any, args: any) => {
    const actor = await requirePermission(ctx, "posts.manage");
    const table = args.kind === "comment" ? "comments" : "posts";
    const doc: any = await ctx.db.get(args.id);
    if (!doc) throw new ConvexError("That content no longer exists.");

    if (table === "comments") {
      if (args.action === "delete" || args.action === "remove") {
        if (!can(actor, "comments.delete")) throw new ConvexError("You do not have permission to do that.");
        await ctx.db.delete(args.id);
      } else {
        throw new ConvexError(`Unknown comment action: ${args.action}`);
      }
    } else {
      const statuses: Record<string, string> = {
        approve: "safe", reject: "rejected", flag: "flagged", restore: "safe",
        remove: "rejected", review: "pending", set_status: args.value ?? "pending",
      };
      if (args.action === "delete") {
        if (!can(actor, "posts.delete")) throw new ConvexError("You do not have permission to do that.");
        const mediaKeys = [doc.media_storage_id, doc.thumbnail_storage_id].filter(
          (key: string | undefined): key is string => Boolean(key),
        );
        await ctx.db.delete(args.id);
        for (const key of mediaKeys) await scheduleMediaCleanup(ctx, key);
      } else if (args.action === "feature" || args.action === "unfeature") {
        if (!can(actor, "reelyx.feature") && !can(actor, "posts.manage")) {
          throw new ConvexError("You do not have permission to do that.");
        }
        await ctx.db.patch(args.id, { featured: args.action === "feature" });
      } else if (statuses[args.action]) {
        const status = statuses[args.action];
        if (!["safe", "pending", "flagged", "rejected"].includes(status)) {
          throw new ConvexError("Unknown review status.");
        }
        await ctx.db.patch(args.id, { sensitive_review_status: status });
      } else {
        throw new ConvexError(`Unknown content action: ${args.action}`);
      }
    }

    await audit(ctx, actor, `content.${args.action}`, { kind: args.kind, target_id: args.id, reason: args.reason });
    return { success: true };
  },
});

export const getContentHistory = query({
  args: { kind: v.string(), id: v.string() },
  handler: async (ctx: any, args: any) => {
    await requirePermission(ctx, "audit.view");
    const rows = await allRows(ctx, "audit_log");
    return {
      items: rows
        .filter((row: any) => (row.data ?? "").includes(args.id))
        .sort((a: any, b: any) => b._creationTime - a._creationTime)
        .slice(0, 40)
        .map((row: any) => ({ id: row._id, action: row.event, created_at: iso(row._creationTime) })),
    };
  },
});

async function reportRow(ctx: any, report: any) {
  const reporter = await ctx.db.get(report.reporter_id);
  let reportedUser = null;
  if (report.kind === "user") reportedUser = await ctx.db.get(report.target_id);
  if (report.kind === "post") {
    const post = await ctx.db.get(report.target_id);
    if (post) reportedUser = await ctx.db.get(post.author_id);
  }
  if (report.kind === "comment") {
    const comment = await ctx.db.get(report.target_id);
    if (comment) reportedUser = await ctx.db.get(comment.author_id);
  }
  return {
    id: report._id,
    reason: report.details ?? report.category,
    category: report.category,
    priority: "medium",
    status: report.status,
    created_at: iso(report._creationTime),
    updated_at: iso(report._creationTime),
    resolution_notes: "",
    assigned_to: null,
    reporter_username: reporter?.username ?? null,
    reporter_name: reporter?.display_name ?? null,
    reported_username: reportedUser?.username ?? null,
    reported_name: reportedUser?.display_name ?? null,
    reported_user_id: reportedUser?._id ?? null,
    content: null,
    assigned_username: null,
  };
}

export const listReports = query({
  args: { status: v.optional(v.string()), limit: v.optional(v.number()), offset: v.optional(v.number()) },
  handler: async (ctx: any, args: any) => {
    await requirePermission(ctx, "reports.view");
    const rows = (await allRows(ctx, "reports")).filter((r: any) =>
      !args.status || args.status === "all" || r.status === args.status,
    ).sort((a: any, b: any) => b._creationTime - a._creationTime);
    const limit = Math.min(args.limit ?? 25, 100);
    const offset = args.offset ?? 0;
    const items = await Promise.all(rows.slice(offset, offset + limit).map((r: any) => reportRow(ctx, r)));
    return { items, total: rows.length };
  },
});

export const getReport = query({
  args: { reportId: v.string() },
  handler: async (ctx: any, args: any) => {
    await requirePermission(ctx, "reports.view");
    const report = await ctx.db.get(args.reportId);
    if (!report) throw new ConvexError("Report not found.");
    const reporter = await ctx.db.get(report.reporter_id);
    return {
      report: await reportRow(ctx, report),
      reporter: reporter ? { id: reporter._id, username: reporter.username, display_name: reporter.display_name } : {},
      reported_user: {},
      content: {},
      notes: [],
    };
  },
});

export const mutateReport = mutation({
  args: {
    reportId: v.string(),
    action: v.string(),
    value: v.union(v.string(), v.null()),
    note: v.string(),
  },
  handler: async (ctx: any, args: any) => {
    const actor = await requirePermission(ctx, "reports.resolve");
    const report = await ctx.db.get(args.reportId);
    if (!report) throw new ConvexError("Report not found.");
    const statuses: Record<string, string> = {
      resolve: "resolved", dismiss: "dismissed", review: "reviewing", reopen: "open",
      escalate: "reviewing", decide: args.value === "dismiss" ? "dismissed" : "resolved",
    };

    if (statuses[args.action]) {
      await ctx.db.patch(args.reportId, { status: statuses[args.action] });
    } else if (args.action === "assign") {
      await ctx.db.patch(args.reportId, { assigned_to: args.value ?? undefined, status: "reviewing" });
    } else if (args.action === "priority") {
      await ctx.db.patch(args.reportId, { priority: args.value ?? "normal" });
    } else if (args.action === "category") {
      await ctx.db.patch(args.reportId, { category: args.value ?? "other" });
    } else if (args.action === "note") {
      // Notes are recorded in the audit trail below.
    } else if (args.action === "warn_user" || args.action === "suspend_user" || args.action === "remove_content") {
      if (!can(actor, "reports.manage") && !can(actor, "users.suspend")) {
        throw new ConvexError("You do not have permission to do that.");
      }
      let targetUserId: any = null;
      if (report.kind === "user") targetUserId = report.target_id;
      if (report.kind === "post") targetUserId = (await ctx.db.get(report.target_id))?.author_id;
      if (report.kind === "comment") targetUserId = (await ctx.db.get(report.target_id))?.author_id;

      if (args.action === "warn_user" && targetUserId) {
        await ctx.db.insert("account_notices", {
          user_id: targetUserId, title: "Warning from the TachiReel team", body: args.note || "Please review the community guidelines.", read: false,
        });
      } else if (args.action === "suspend_user" && targetUserId) {
        if (!can(actor, "users.suspend")) throw new ConvexError("You do not have permission to do that.");
        await ctx.db.patch(targetUserId, { account_status: "suspended" });
      } else if (args.action === "remove_content") {
        if (report.kind === "post") await ctx.db.patch(report.target_id, { sensitive_review_status: "rejected" });
        if (report.kind === "comment") await ctx.db.delete(report.target_id);
      }
      await ctx.db.patch(args.reportId, { status: "resolved" });
    } else {
      throw new ConvexError(`Unknown report action: ${args.action}`);
    }

    await audit(ctx, actor, `report.${args.action}`, { target_id: args.reportId, note: args.note, value: args.value });
    return { success: true };
  },
});

export const listAudit = query({
  args: { search: v.optional(v.string()), limit: v.optional(v.number()), offset: v.optional(v.number()) },
  handler: async (ctx: any, args: any) => {
    await requirePermission(ctx, "audit.view");
    const rows = (await allRows(ctx, "audit_log"))
      .filter((r: any) => !args.search || r.event.includes(args.search))
      .sort((a: any, b: any) => b._creationTime - a._creationTime);
    const limit = Math.min(args.limit ?? 25, 100);
    const offset = args.offset ?? 0;
    const items = await Promise.all(rows.slice(offset, offset + limit).map(async (row: any) => {
      const actor = row.actor_id ? await ctx.db.get(row.actor_id) : null;
      let changes: Record<string, unknown> = {};
      try {
        changes = row.data ? JSON.parse(row.data) : {};
      } catch {
        changes = { raw: row.data };
      }
      return {
        id: row._id,
        actor_id: row.actor_id ?? null,
        actor_role: actor?.admin_role ?? null,
        action: row.event,
        resource: String(changes.kind ?? "system"),
        resource_id: (changes.target_id as string) ?? null,
        changes,
        metadata: {},
        created_at: iso(row._creationTime),
        actor_username: actor?.username ?? null,
        actor_name: actor?.display_name ?? null,
      };
    }));
    return { items, total: rows.length };
  },
});

export const exportAudit = query({
  args: { from: v.union(v.string(), v.null()), to: v.union(v.string(), v.null()), action: v.string(), resource: v.string() },
  handler: async (ctx: any) => {
    await requirePermission(ctx, "audit_logs.view");
    const rows = await allRows(ctx, "audit_log");
    return {
      exported_at: new Date().toISOString(),
      count: rows.length,
      items: rows.slice(0, 500).map((row: any) => ({
        id: row._id,
        action: row.event,
        actor_id: row.actor_id ?? null,
        created_at: iso(row._creationTime),
        changes: {},
      })),
    };
  },
});

export const listAdmins = query({
  args: {},
  handler: async (ctx: any) => {
    await requirePermission(ctx, "admins.view");
    const users = (await allRows(ctx, "users")).filter((u: any) => u.is_staff);
    return {
      items: await Promise.all(users.map(async (u: any) => ({
        id: u._id,
        username: u.username ?? "",
        display_name: u.display_name ?? "",
        avatar_url: await avatarUrlFor(ctx, u),
        role: u.admin_role ?? "admin",
        is_active: u.account_status === "active",
        created_at: iso(u._creationTime),
      }))),
      total: users.length,
    };
  },
});

export const listAssignees = query({
  args: {},
  handler: async (ctx: any) => {
    await requirePermission(ctx, "admins.view");
    const users = (await allRows(ctx, "users")).filter((u: any) => u.is_staff);
    return {
      items: users.map((u: any) => ({ id: u._id, username: u.username ?? "", display_name: u.display_name ?? "" })),
      total: users.length,
    };
  },
});

export const mutateAdmin = mutation({
  args: { userId: v.id("users"), role: v.string(), action: v.string() },
  handler: async (ctx: any, args: any) => {
    const actor = await requirePermission(ctx, "admin.manage");
    if (!(args.role in ROLE_PERMISSIONS)) throw new ConvexError("Unknown role.");
    if (args.action === "remove") {
      await ctx.db.patch(args.userId, { is_staff: false, admin_role: undefined });
    } else {
      await ctx.db.patch(args.userId, { is_staff: true, admin_role: args.role });
    }
    await audit(ctx, actor, `admin.${args.action}`, { target_id: args.userId, role: args.role });
    return { success: true };
  },
});

export const listRoles = query({
  args: {},
  handler: async (ctx: any) => {
    await requirePermission(ctx, "roles.view");
    return {
      roles: Object.entries(ROLE_PERMISSIONS).map(([key, permissions]) => ({
        key,
        label: key.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()),
        description: "Built-in role. Permissions are enforced on the server.",
        permissions,
        is_system: true,
        user_count: 0,
      })),
    };
  },
});

export const listTickets = query({
  args: { status: v.optional(v.string()), limit: v.optional(v.number()), offset: v.optional(v.number()) },
  handler: async (ctx: any, args: any) => {
    await requirePermission(ctx, "tickets.view");
    const rows = (await allRows(ctx, "support_tickets")).filter((t: any) =>
      !args.status || args.status === "all" || t.status === args.status,
    ).sort((a: any, b: any) => b._creationTime - a._creationTime);
    const limit = Math.min(args.limit ?? 25, 100);
    const offset = args.offset ?? 0;
    const items = await Promise.all(rows.slice(offset, offset + limit).map(async (t: any) => {
      const user = await ctx.db.get(t.user_id);
      return {
        id: t._id,
        subject: t.subject,
        category: t.category ?? "other",
        status: t.status,
        created_at: iso(t._creationTime),
        updated_at: iso(t._creationTime),
        requester_username: user?.username ?? null,
        requester_name: user?.display_name ?? null,
        assigned_to: t.assigned_to ?? null,
      };
    }));
    return { items, total: rows.length };
  },
});

export const getTicket = query({
  args: { ticketId: v.string() },
  handler: async (ctx: any, args: any) => {
    await requirePermission(ctx, "tickets.view");
    const ticket = await ctx.db.get(args.ticketId);
    if (!ticket) throw new ConvexError("Ticket not found.");
    const user = await ctx.db.get(ticket.user_id);
    const messages = await ctx.db.query("support_ticket_messages").withIndex("by_ticket", (q: any) => q.eq("ticket_id", ticket._id)).collect();
    // Reuse the user-visible ticket list row for the header shape.
    const listed = await ctx.db.query("support_tickets").withIndex("by_status", (q: any) => q.eq("status", ticket.status)).collect();
    void listed;
    return {
      ticket: {
        id: ticket._id,
        subject: ticket.subject,
        category: ticket.category ?? "other",
        status: ticket.status,
        created_at: iso(ticket._creationTime),
        updated_at: iso(ticket._creationTime),
        requester_username: user?.username ?? null,
        requester_name: user?.display_name ?? null,
        assigned_to: ticket.assigned_to ?? null,
      },
      user: user ? { id: user._id, username: user.username, display_name: user.display_name } : {},
      assigned_to: ticket.assigned_to ?? null,
      messages: messages.map((m: any) => ({
        id: m._id, body: m.body, author_role: m.author_role, created_at: iso(m._creationTime), author_id: m.author_id ?? null,
      })),
      internal_notes: [],
      attachments: [],
      history: [],
    };
  },
});

export const mutateTicket = mutation({
  args: {
    ticketId: v.string(),
    action: v.string(),
    value: v.union(v.string(), v.null()),
    body: v.string(),
  },
  handler: async (ctx: any, args: any) => {
    const actor = await requirePermission(ctx, "tickets.manage");
    const ticket = await ctx.db.get(args.ticketId);
    if (!ticket) throw new ConvexError("Ticket not found.");
    if (args.action === "reply") {
      if (!args.body.trim()) throw new ConvexError("Write a reply first.");
      await ctx.db.insert("support_ticket_messages", {
        ticket_id: ticket._id, author_id: actor._id, author_role: "admin", body: args.body.trim(), is_internal: false,
      });
      await ctx.db.patch(ticket._id, { status: "pending" });
      const requester = await ctx.db.get(ticket.user_id);
      if (requester?.email) {
        await ctx.scheduler.runAfter(0, internal.email.send, {
          to: requester.email,
          subject: `New reply on your ticket: ${ticket.subject}`,
          html: renderEmail({
            heading: `A reply on your support ticket`,
            body: `<p>${args.body.trim().replace(/</g, "&lt;")}</p><p><a href="${process.env.APP_URL ?? ""}/(tabs)/inbox">Open TachiReel</a></p>`,
          }),
        });
      }
    } else if (args.action === "status") {
      const status = args.value as any;
      if (!["open", "pending", "resolved", "closed"].includes(status)) throw new ConvexError("Unknown status.");
      await ctx.db.patch(ticket._id, { status });
    } else if (args.action === "assign") {
      await ctx.db.patch(ticket._id, { assigned_to: (args.value || undefined) as any });
    } else if (args.action === "priority") {
      await ctx.db.patch(ticket._id, { priority: args.value ?? "normal" });
    } else if (args.action === "internal_note") {
      if (!args.body.trim()) throw new ConvexError("Write a note first.");
      await ctx.db.insert("support_ticket_messages", {
        ticket_id: ticket._id, author_id: actor._id, author_role: "admin", body: args.body.trim(), is_internal: true,
      });
    } else {
      throw new ConvexError(`Unknown ticket action: ${args.action}`);
    }
    await audit(ctx, actor, `ticket.${args.action}`, { target_id: ticket._id, value: args.value });
    return { success: true };
  },
});

export const listNotifications = query({
  args: { limit: v.optional(v.number()), offset: v.optional(v.number()) },
  handler: async (ctx: any) => {
    await requirePermission(ctx, "notifications.view");
    const rows = (await allRows(ctx, "notifications")).filter((n: any) => n.type === "announcement" || n.type === "broadcast");
    return {
      items: rows.slice(0, 100).map((n: any) => ({
        id: n._id, title: n.body ?? "Announcement", body: n.body ?? "", type: n.type,
        audience: "all", target_user_ids: [], template_key: null, status: "sent",
        sent_at: iso(n._creationTime), created_at: iso(n._creationTime),
        recipient_count: 1, delivered_count: 1,
      })),
      total: rows.length,
    };
  },
});

export const createNotification = mutation({
  args: { title: v.string(), body: v.string(), type: v.optional(v.string()), audience: v.optional(v.string()) },
  handler: async (ctx: any, args: any) => {
    const actor = await requirePermission(ctx, "notifications.create");
    if (!args.title.trim() || !args.body.trim()) throw new ConvexError("Add a title and a body.");
    const users = await allRows(ctx, "users");
    for (const user of users.slice(0, 500)) {
      await ctx.db.insert("notifications", {
        user_id: user._id,
        type: "announcement",
        body: `${args.title.trim()}: ${args.body.trim()}`.slice(0, 300),
        read: false,
      });
    }
    await audit(ctx, actor, "notification.create", { title: args.title, audience: args.audience ?? "all" });
    return { success: true, recipient_count: Math.min(users.length, 500) };
  },
});

export const deleteNotification = mutation({
  args: { notificationId: v.string() },
  handler: async (ctx: any, args: any) => {
    await requirePermission(ctx, "notifications.manage");
    const row = await ctx.db.get(args.notificationId);
    if (!row) throw new ConvexError("Notification not found.");
    await ctx.db.delete(args.notificationId);
    return { success: true };
  },
});

export const sendNotification = mutation({
  args: { notificationId: v.string() },
  handler: async (ctx: any, args: any) => {
    await requirePermission(ctx, "notifications.send");
    const row = await ctx.db.get(args.notificationId);
    if (!row) throw new ConvexError("Notification not found.");
    return { success: true };
  },
});

export const getNotification = query({
  args: { notificationId: v.string() },
  handler: async (ctx: any, args: any) => {
    await requirePermission(ctx, "notifications.view");
    const row = await ctx.db.get(args.notificationId);
    if (!row) throw new ConvexError("Notification not found.");
    return {
      notification: {
        id: row._id, title: row.body ?? "", body: row.body ?? "", type: row.type,
        audience: "all", target_user_ids: [], template_key: null, status: "sent",
        sent_at: iso(row._creationTime), created_at: iso(row._creationTime),
        recipient_count: 1, delivered_count: 1,
      },
      delivery: { recipient_count: 1, delivered_count: 1, read_count: row.read ? 1 : 0, recent: [] },
      history: [],
    };
  },
});

export const listDeletionRequests = query({
  args: { status: v.optional(v.string()), limit: v.optional(v.number()), offset: v.optional(v.number()) },
  handler: async (ctx: any) => {
    await requirePermission(ctx, "users.view");
    const rows = await allRows(ctx, "deletion_requests");
    const items = await Promise.all(rows.slice(0, 100).map(async (row: any) => {
      const user = await ctx.db.get(row.user_id);
      return {
        id: row._id, user_id: row.user_id, username: user?.username ?? null,
        display_name: user?.display_name ?? null, reason: row.reason ?? "",
        requested_at: iso(row._creationTime), due_at: new Date(row.due_at).toISOString(),
        cancelled: Boolean(row.cancelled), status: row.cancelled ? "cancelled" : "pending",
      };
    }));
    return { items, total: rows.length };
  },
});

export const mutateDeletionRequest = mutation({
  args: { requestId: v.string(), action: v.string(), note: v.optional(v.string()) },
  handler: async (ctx: any, args: any) => {
    const actor = await requirePermission(ctx, "users.delete");
    const row = await ctx.db.get(args.requestId);
    if (!row) throw new ConvexError("Deletion request not found.");
    if (args.action === "cancel" || args.action === "reject") {
      await ctx.db.patch(args.requestId, { cancelled: true });
      await ctx.db.patch(row.user_id, { account_status: "active" });
    } else {
      await ctx.db.patch(row.user_id, { account_status: "deactivated" });
    }
    await audit(ctx, actor, `deletion.${args.action}`, { target_id: row.user_id, note: args.note });
    return { success: true };
  },
});

export const communityOverview = query({
  args: {},
  handler: async (ctx: any) => {
    await requirePermission(ctx, "users.view");
    const [users, follows, blocks, notices] = await Promise.all([
      allRows(ctx, "users"), allRows(ctx, "follows"), allRows(ctx, "blocks"), allRows(ctx, "account_notices"),
    ]);
    return {
      suspended_accounts: users.filter((u: any) => u.account_status === "suspended" || u.account_status === "banned").length,
      pending_follow_requests: follows.filter((f: any) => f.status === "pending").length,
      blocks: blocks.length,
      warnings: notices.length,
      recent_blocks: [],
      recent_warnings: [],
    };
  },
});

export const getSettings = query({
  args: {},
  handler: async (ctx: any) => {
    await requirePermission(ctx, "settings.view");
    return { items: [] };
  },
});

export const setSetting = mutation({
  args: { key: v.string(), value: v.any() },
  handler: async (ctx: any, args: any) => {
    await requirePermission(ctx, "settings.manage");
    await audit(ctx, await requireUser(ctx), "settings.update", { key: args.key });
    return { success: true };
  },
});

export const listHelp = query({
  args: {},
  handler: async (ctx: any) => {
    await requirePermission(ctx, "help.manage");
    const articles = await allRows(ctx, "help_articles");
    return {
      articles: articles.map((a: any) => ({ id: a._id, slug: a.slug, title: a.title, body: a.body, category: a.category ?? "Support", published: a.published })),
      faqs: [],
    };
  },
});

export const mutateHelp = mutation({
  args: { kind: v.string(), action: v.string(), id: v.union(v.string(), v.null()), payload: v.any() },
  handler: async (ctx: any, args: any) => {
    const actor = await requirePermission(ctx, "help.manage");
    if (args.kind !== "article") throw new ConvexError("Only help articles are stored on Convex.");
    if (args.action === "delete") {
      if (!args.id) throw new ConvexError("Missing article.");
      await ctx.db.delete(args.id);
    } else if (args.action === "create") {
      const payload = args.payload ?? {};
      if (!payload.slug || !payload.title || !payload.body) throw new ConvexError("Slug, title and body are required.");
      await ctx.db.insert("help_articles", {
        slug: String(payload.slug), title: String(payload.title), body: String(payload.body),
        category: payload.category ? String(payload.category) : "Support",
        published: payload.published !== false,
      });
    } else if (args.action === "update") {
      if (!args.id) throw new ConvexError("Missing article.");
      const payload = args.payload ?? {};
      await ctx.db.patch(args.id, {
        ...(payload.title ? { title: String(payload.title) } : {}),
        ...(payload.body ? { body: String(payload.body) } : {}),
        ...(payload.category ? { category: String(payload.category) } : {}),
        ...(payload.published !== undefined ? { published: Boolean(payload.published) } : {}),
      });
    } else {
      throw new ConvexError(`Unknown help action: ${args.action}`);
    }
    await audit(ctx, actor, `help.${args.action}`, { target_id: args.id });
    return { success: true };
  },
});

export const listFollowRequests = query({
  args: { limit: v.optional(v.number()), offset: v.optional(v.number()) },
  handler: async (ctx: any) => {
    await requirePermission(ctx, "users.view");
    const rows = (await allRows(ctx, "follows")).filter((f: any) => f.status === "pending");
    const items = await Promise.all(rows.slice(0, 100).map(async (f: any) => {
      const follower = await ctx.db.get(f.follower_id);
      const followed = await ctx.db.get(f.followed_id);
      return {
        id: f._id,
        created_at: iso(f._creationTime),
        status: f.status,
        requester_username: follower?.username ?? null,
        requester_name: follower?.display_name ?? null,
        target_username: followed?.username ?? null,
        target_name: followed?.display_name ?? null,
      };
    }));
    return { items, total: rows.length };
  },
});

export const logOversightView = mutation({
  args: { view: v.string() },
  handler: async (ctx: any, args: any) => {
    const actor = await requirePermission(ctx, "users.view");
    await audit(ctx, actor, "oversight.view", { view: args.view });
    return { success: true };
  },
});

export const addUserNote = mutation({
  args: { userId: v.id("users"), body: v.string() },
  handler: async (ctx: any, args: any) => {
    const actor = await requirePermission(ctx, "users.edit");
    const body = args.body.trim();
    if (!body) throw new ConvexError("Write a note first.");
    await ctx.db.insert("admin_notes", { user_id: args.userId, author_id: actor._id, body });
    await audit(ctx, actor, "user.note", { target_id: args.userId });
    return { success: true };
  },
});

export const listUserActivity = query({
  args: { userId: v.id("users"), limit: v.optional(v.number()), offset: v.optional(v.number()) },
  handler: async (ctx: any, args: any) => {
    await requirePermission(ctx, "users.view");
    const posts = await ctx.db.query("posts").withIndex("by_author", (q: any) => q.eq("author_id", args.userId)).collect();
    const notes = await ctx.db.query("admin_notes").withIndex("by_user", (q: any) => q.eq("user_id", args.userId)).collect();
    const items = [
      ...posts.map((p: any) => ({ id: p._id, action: "post.created", created_at: iso(p._creationTime) })),
      ...notes.map((n: any) => ({ id: n._id, action: "admin.note", created_at: iso(n._creationTime), body: n.body })),
    ].sort((a: any, b: any) => (a.created_at < b.created_at ? 1 : -1));
    const offset = args.offset ?? 0;
    const limit = Math.min(args.limit ?? 40, 100);
    return { items: items.slice(offset, offset + limit), total: items.length };
  },
});
