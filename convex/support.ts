import { mutation, query } from "./_generated/server";
import { v, ConvexError } from "convex/values";
import { requireUser, iso } from "./lib/guards";
import { privateMediaReference, requireOwnedUpload } from "./lib/storage";
import { internal } from "./_generated/api";
import { renderEmail } from "./email";
import { can as hasAdminPermission } from "./admin";

/**
 * Support tickets. Users only ever see their own tickets; staff see all of
 * them through the admin module. Attachments use Convex storage IDs.
 */

const CATEGORY = v.union(
  v.literal("account"),
  v.literal("safety"),
  v.literal("content"),
  v.literal("reelyx"),
  v.literal("other"),
);

async function messagesFor(ctx: any, ticketId: any) {
  return await ctx.db
    .query("support_ticket_messages")
    .withIndex("by_ticket", (q: any) => q.eq("ticket_id", ticketId))
    .collect();
}

async function ownedTicket(ctx: any, ticketId: any, userId: any, staff: boolean) {
  const ticket = await ctx.db.get(ticketId);
  if (!ticket) throw new ConvexError("TICKET_NOT_FOUND");
  if (!staff && String(ticket.user_id) !== String(userId)) {
    throw new ConvexError("TICKET_NOT_FOUND");
  }
  return ticket;
}

/** The caller's tickets, newest activity first, with a last-message preview. */
export const myTickets = query({
  args: {},
  handler: async (ctx) => {
    const user = await requireUser(ctx);
    const tickets = await ctx.db
      .query("support_tickets")
      .withIndex("by_user", (q: any) => q.eq("user_id", user._id))
      .collect();
    tickets.sort((a: any, b: any) => b._creationTime - a._creationTime);

    return Promise.all(
      tickets.map(async (ticket: any) => {
        const messages = await messagesFor(ctx, ticket._id);
        messages.sort((a: any, b: any) => a._creationTime - b._creationTime);
        const last = messages[messages.length - 1];
        return {
          id: ticket._id,
          user_id: ticket.user_id,
          subject: ticket.subject,
          category: ticket.category ?? "other",
          status: ticket.status,
          created_at: iso(ticket._creationTime),
          updated_at: iso(last?._creationTime ?? ticket._creationTime),
          message_count: messages.length,
          last_message: last
            ? {
                body: last.body,
                created_at: iso(last._creationTime),
                author_role: last.author_role,
              }
            : null,
        };
      }),
    );
  },
});

/** Counts by status for the caller's tickets. */
export const myStats = query({
  args: {},
  handler: async (ctx) => {
    const user = await requireUser(ctx);
    const tickets = await ctx.db
      .query("support_tickets")
      .withIndex("by_user", (q: any) => q.eq("user_id", user._id))
      .collect();
    return {
      open: tickets.filter((row: any) => row.status === "open").length,
      pending: tickets.filter((row: any) => row.status === "pending").length,
      resolved: tickets.filter((row: any) => row.status === "resolved").length,
      closed: tickets.filter((row: any) => row.status === "closed").length,
      total: tickets.length,
    };
  },
});

/** Create a ticket with its first message. */
export const createTicket = mutation({
  args: { subject: v.string(), category: CATEGORY, body: v.string() },
  returns: v.id("support_tickets"),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    const subject = args.subject.trim();
    const body = args.body.trim();
    if (subject.length < 3 || subject.length > 140) {
      throw new ConvexError("Use a subject between 3 and 140 characters.");
    }
    if (body.length < 10 || body.length > 4000) {
      throw new ConvexError("Describe the problem in 10 to 4,000 characters.");
    }
    const ticketId = await ctx.db.insert("support_tickets", {
      user_id: user._id,
      subject,
      category: args.category,
      status: "open",
    });
    await ctx.db.insert("support_ticket_messages", {
      ticket_id: ticketId,
      author_id: user._id,
      author_role: "user",
      body,
    });
    if (user.email) {
      await ctx.scheduler.runAfter(0, internal.email.send, {
        to: user.email,
        subject: `We received your ticket: ${subject}`,
        html: renderEmail({
          heading: "Your support ticket was received",
          body: `<p>Subject: ${subject.replace(/</g, "&lt;")}</p><p>We will reply as soon as we can. Reference: ${ticketId}.</p>`,
        }),
      });
    }
    return ticketId;
  },
});

/** One ticket with its messages and attachment URLs. */
export const ticketDetail = query({
  args: { ticketId: v.id("support_tickets") },
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    const ticket = await ownedTicket(ctx, args.ticketId, user._id, hasAdminPermission(user, "tickets.view"));
    const messages = await messagesFor(ctx, ticket._id);
    messages.sort((a: any, b: any) => a._creationTime - b._creationTime);

    const rows = await Promise.all(
      messages.map(async (message: any) => {
        const author = message.author_id ? await ctx.db.get(message.author_id) : null;
        return {
          id: message._id,
          ticket_id: message.ticket_id,
          author_id: message.author_id ?? null,
          author_role: message.author_role,
          body: message.body,
          created_at: iso(message._creationTime),
          author: author
            ? {
                display_name: (author as any).display_name ?? "",
                username: (author as any).username ?? "",
              }
            : null,
        };
      }),
    );

    const attachmentRows = await ctx.db
      .query("support_ticket_attachments")
      .withIndex("by_ticket", (q: any) => q.eq("ticket_id", args.ticketId))
      .collect();
    const attachments = await Promise.all(
      attachmentRows.map(async (row: any) => ({
        id: row._id,
        ticket_id: row.ticket_id,
        file_name: row.name ?? "attachment",
        content_type: row.content_type ?? "application/octet-stream",
        byte_size: row.size ?? 0,
        created_at: iso(row._creationTime),
        storage_path: row.storage_id,
        signed_url: privateMediaReference(row.storage_id),
      })),
    );

    return {
      ticket: {
        id: ticket._id,
        user_id: ticket.user_id,
        subject: ticket.subject,
        category: ticket.category ?? "other",
        status: ticket.status,
        created_at: iso(ticket._creationTime),
        updated_at: iso(ticket._creationTime),
      },
      messages: rows,
      attachments,
    };
  },
});

/** Add a reply to one of the caller's tickets. */
export const addReply = mutation({
  args: { ticketId: v.id("support_tickets"), body: v.string() },
  returns: v.id("support_ticket_messages"),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    await ownedTicket(ctx, args.ticketId, user._id, false);
    const body = args.body.trim();
    if (body.length < 1 || body.length > 4000) {
      throw new ConvexError("Replies must be between 1 and 4,000 characters.");
    }
    return await ctx.db.insert("support_ticket_messages", {
      ticket_id: args.ticketId,
      author_id: user._id,
      author_role: "user",
      body,
    });
  },
});

/** Close or reopen the caller's own ticket. */
export const setStatus = mutation({
  args: {
    ticketId: v.id("support_tickets"),
    status: v.union(v.literal("open"), v.literal("resolved"), v.literal("closed")),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    await ownedTicket(ctx, args.ticketId, user._id, false);
    await ctx.db.patch(args.ticketId, {
      status: args.status,
      ...(args.status === "resolved" ? { resolved_at: Date.now() } : {}),
    });
    return null;
  },
});

/** Attach an already-uploaded file to one of the caller's tickets. */
export const addAttachment = mutation({
  args: {
    ticketId: v.id("support_tickets"),
    storageId: v.id("_storage"),
    name: v.optional(v.string()),
    content_type: v.optional(v.string()),
    size: v.optional(v.number()),
  },
  returns: v.id("support_ticket_attachments"),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    await ownedTicket(ctx, args.ticketId, user._id, false);
    const upload = await requireOwnedUpload(ctx, user, args.storageId, "support-attachments");
    return await ctx.db.insert("support_ticket_attachments", {
      ticket_id: args.ticketId,
      storage_id: upload.storageId,
      name: args.name,
      content_type: args.content_type,
      size: args.size,
    });
  },
});

/** Published help articles, or one by slug. */
export const articles = query({
  args: { slug: v.optional(v.string()) },
  handler: async (ctx, args) => {
    if (args.slug) {
      const row = await ctx.db
        .query("help_articles")
        .withIndex("by_slug", (q: any) => q.eq("slug", args.slug))
        .first();
      if (!row || !row.published) return null;
      return {
        id: row._id,
        slug: row.slug,
        title: row.title,
        body: row.body,
        category: row.category ?? null,
      };
    }
    const rows = await ctx.db.query("help_articles").collect();
    return rows
      .filter((row: any) => row.published)
      .map((row: any) => ({
        id: row._id,
        slug: row.slug,
        title: row.title,
        body: row.body,
        category: row.category ?? null,
      }));
  },
});
