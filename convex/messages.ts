import { mutation, query } from "./_generated/server";
import { v, ConvexError } from "convex/values";
import { requireUser, areBlocked, avatarUrlFor } from "./lib/guards";
import { insertNotification } from "./lib/notifications";
import type { Id } from "./_generated/dataModel";

/**
 * Direct messages. Conversations are always exactly two members stored as a
 * sorted pair in `member_ids`; membership is re-verified in every function
 * (the RLS rules that lived in Postgres live here now).
 */

const PREVIEW_LENGTH = 120;

/** A minor whose guardian consent is still outstanding. */
function isPendingGuardianMinor(user: any): boolean {
  return Boolean(user?.is_minor) && user?.account_status === "pending_guardian";
}

async function assertCanConverse(ctx: any, caller: any, peer: any) {
  if (String(caller._id) === String(peer._id)) throw new ConvexError("CANNOT_MESSAGE_SELF");
  if (peer.account_status !== "active") throw new ConvexError("PEER_UNAVAILABLE");
  if (isPendingGuardianMinor(caller)) throw new ConvexError("GUARDIAN_CONSENT_REQUIRED");
  if (isPendingGuardianMinor(peer)) throw new ConvexError("PEER_PENDING_GUARDIAN");
  if (await areBlocked(ctx, caller._id, peer._id)) {
    throw new ConvexError("BLOCKED");
  }
}

function memberPair(a: string, b: string): string[] {
  return [a, b].sort();
}

async function isMember(ctx: any, conversationId: string, userId: string) {
  const conversation = await ctx.db.get(conversationId);
  if (!conversation) throw new ConvexError("NOT_FOUND");
  if (!conversation.member_ids.some((id: string) => String(id) === String(userId))) {
    throw new ConvexError("FORBIDDEN");
  }
  return conversation;
}

async function lastMessage(ctx: any, conversationId: string) {
  return await ctx.db
    .query("messages")
    .withIndex("by_conversation", (q: any) => q.eq("conversation_id", conversationId))
    .order("desc")
    .first();
}

async function peerProfile(ctx: any, peerId: Id<"users"> | undefined) {
  const peer = peerId ? await ctx.db.get(peerId) : null;
  return {
    id: peerId,
    display_name: peer?.display_name ?? null,
    username: peer?.username ?? null,
    avatar_url: peer ? await avatarUrlFor(ctx, peer) : null,
  };
}

/** Conversations the caller participates in, newest activity first. */
export const get_my_conversations = query({
  args: {},
  handler: async (ctx) => {
    const user = await requireUser(ctx);
    const conversations = await ctx.db.query("conversations").collect();
    const mine = conversations.filter((c: any) => c.member_ids.includes(user._id));
    const results = await Promise.all(
      mine.map(async (conversation: any) => {
        const peerId = conversation.member_ids.find((id: string) => id !== user._id) as Id<"users"> | undefined;
        const peerUser = peerId ? await ctx.db.get(peerId) : null;
        if (!peerUser || peerUser.account_status !== "active" || await areBlocked(ctx, user._id, peerUser._id)) {
          return null;
        }
        const peer = await peerProfile(ctx, peerId);
        const last = await lastMessage(ctx, conversation._id);
        const readState = await ctx.db
          .query("conversation_reads")
          .withIndex("by_conversation_user", (q: any) =>
            q.eq("conversation_id", conversation._id).eq("user_id", user._id),
          )
          .first();
        return {
          conversation_id: conversation._id,
          peer_id: peerId ?? null,
          peer_display_name: peer.display_name,
          peer_username: peer.username,
          peer_avatar_url: peer.avatar_url,
          last_message: last?.body ?? conversation.last_message_preview ?? null,
          last_message_sender_id: last?.sender_id ?? null,
          last_message_at: last ? new Date(last._creationTime).toISOString() : null,
          conversation_created_at: new Date(conversation._creationTime).toISOString(),
          unread_count: readState?.unread_count ?? 0,
          _sort_time: last?._creationTime ?? conversation._creationTime,
        };
      }),
    );
    const available = results.filter((row): row is NonNullable<typeof row> => row !== null);
    available.sort((a, b) => b._sort_time - a._sort_time);
    return available.map(({ _sort_time, ...row }) => row);
  },
});

/** Find-or-create a 1:1 conversation with the peer profile id. */
export const start_conversation = mutation({
  args: { peer_profile_id: v.id("users") },
  returns: v.string(),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    const peer = await ctx.db.get(args.peer_profile_id);
    if (!peer) throw new ConvexError("PEER_NOT_FOUND");
    await assertCanConverse(ctx, user, peer);

    const pair = memberPair(user._id, peer._id);
    const conversations = await ctx.db.query("conversations").collect();
    const existing = conversations.find(
      (c: any) =>
        c.member_ids.length === 2 &&
        c.member_ids.every((id: string) => pair.includes(id)),
    );
    if (existing) return existing._id;

    return await ctx.db.insert("conversations", {
      member_ids: pair as any,
    });
  },
});

/**
 * Messages of one conversation, newest-page-first by _creationTime. Pass
 * `before` (a _creationTime from `next_cursor`) to page back in time.
 */
export const fetch_messages = query({
  args: {
    conversation_id: v.id("conversations"),
    before: v.optional(v.number()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    const conversation = await isMember(ctx, args.conversation_id, user._id);
    const peerId = conversation.member_ids.find((id: string) => String(id) !== String(user._id)) as Id<"users"> | undefined;
    const peer = peerId ? await ctx.db.get(peerId) : null;
    if (!peer || peer.account_status !== "active" || await areBlocked(ctx, user._id, peer._id)) {
      throw new ConvexError("CONVERSATION_UNAVAILABLE");
    }
    const limit = Math.min(Math.max(args.limit ?? 200, 1), 500);

    const page = await ctx.db
      .query("messages")
      .withIndex("by_conversation", (q: any) =>
        args.before === undefined
          ? q.eq("conversation_id", args.conversation_id)
          : q.eq("conversation_id", args.conversation_id).lt("_creationTime", args.before),
      )
      .order("desc")
      .take(limit);

    const messages = page
      .slice()
      .reverse()
      .map((message: any) => ({
        id: message._id,
        sender_id: message.sender_id,
        body: message.body,
        created_at: new Date(message._creationTime).toISOString(),
      }));
    const next_cursor =
      page.length === limit ? (page[page.length - 1]._creationTime as number) : null;
    return { messages, next_cursor };
  },
});

export const send_message = mutation({
  args: {
    conversation_id: v.id("conversations"),
    body: v.string(),
    client_message_id: v.optional(v.string()),
  },
  returns: v.object({
    id: v.id("messages"),
    sender_id: v.id("users"),
    body: v.string(),
    created_at: v.string(),
  }),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    const conversation = await isMember(ctx, args.conversation_id, user._id);
    const peerId = conversation.member_ids.find((id: string) => String(id) !== String(user._id)) as Id<"users"> | undefined;
    const peer = peerId ? await ctx.db.get(peerId) : null;
    if (!peer || peer.account_status !== "active") throw new ConvexError("PEER_UNAVAILABLE");
    await assertCanConverse(ctx, user, peer);
    const body = args.body.trim();
    if (!body) throw new ConvexError("EMPTY_MESSAGE");
    if (body.length > 4000) throw new ConvexError("MESSAGE_TOO_LONG");
    if (args.client_message_id && args.client_message_id.length > 100) {
      throw new ConvexError("INVALID_MESSAGE_ID");
    }

    if (args.client_message_id) {
      const previous = await ctx.db
        .query("messages")
        .withIndex("by_sender_client_id", (q: any) =>
          q
            .eq("conversation_id", args.conversation_id)
            .eq("sender_id", user._id)
            .eq("client_message_id", args.client_message_id),
        )
        .first();
      if (previous) {
        return {
          id: previous._id,
          sender_id: previous.sender_id,
          body: previous.body,
          created_at: new Date(previous._creationTime).toISOString(),
        };
      }
    }

    const id = await ctx.db.insert("messages", {
      conversation_id: args.conversation_id,
      sender_id: user._id,
      body,
      ...(args.client_message_id ? { client_message_id: args.client_message_id } : {}),
    });
    await ctx.db.patch(args.conversation_id, {
      last_message_preview: body.slice(0, PREVIEW_LENGTH),
    });
    const readState = peerId
      ? await ctx.db
          .query("conversation_reads")
          .withIndex("by_conversation_user", (q: any) =>
            q.eq("conversation_id", args.conversation_id).eq("user_id", peerId),
          )
          .first()
      : null;
    if (peerId) {
      if (readState) {
        await ctx.db.patch(readState._id, { unread_count: readState.unread_count + 1 });
      } else {
        await ctx.db.insert("conversation_reads", {
          conversation_id: args.conversation_id,
          user_id: peerId,
          read_at: 0,
          unread_count: 1,
        });
      }
      const actorName = user.username ? `@${user.username}` : user.display_name ?? "Someone";
      await insertNotification(ctx, {
        user_id: peerId,
        type: "message",
        body: `${actorName} sent you a message.`,
        actor_id: user._id,
        target_id: String(args.conversation_id),
        dedupe_key: `message:${id}`,
      });
    }
    const message = await ctx.db.get(id);
    return {
      id,
      sender_id: user._id,
      body,
      created_at: new Date((message?._creationTime ?? Date.now()) as number).toISOString(),
    };
  },
});

/** Reset the caller's unread counter when they open a conversation. */
export const mark_read = mutation({
  args: { conversation_id: v.id("conversations") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    await isMember(ctx, args.conversation_id, user._id);
    const state = await ctx.db
      .query("conversation_reads")
      .withIndex("by_conversation_user", (q: any) =>
        q.eq("conversation_id", args.conversation_id).eq("user_id", user._id),
      )
      .first();
    if (state) {
      await ctx.db.patch(state._id, { read_at: Date.now(), unread_count: 0 });
    } else {
      await ctx.db.insert("conversation_reads", {
        conversation_id: args.conversation_id,
        user_id: user._id,
        read_at: Date.now(),
        unread_count: 0,
      });
    }
    return null;
  },
});
