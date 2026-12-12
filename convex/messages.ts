import { mutation, query } from "./_generated/server";
import { v, ConvexError } from "convex/values";
import {
  requireUser,
  areBlocked,
  avatarUrlFor,
  authorOf,
  canViewPost,
  followsAccepted,
} from "./lib/guards";
import { insertNotification } from "./lib/notifications";
import { replySnippet } from "./lib/replies";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";

/**
 * Direct messages. Conversations are always exactly two members stored as a
 * sorted pair in `member_ids`; membership is re-verified in every function
 * (the RLS rules that lived in Postgres live here now).
 *
 * Messages can be plain text or a reference to an existing post/reel. Shared
 * content stores only the post id; text and media are resolved at read time so
 * a deleted or inaccessible post renders as an unavailable card and can never
 * be used to bypass visibility rules.
 */

const PREVIEW_LENGTH = 120;
const MAX_RECIPIENTS = 20;
/** A member is online for this long after their last heartbeat. */
const ONLINE_WINDOW_MS = 60_000;
function isoOrNull(ms: number | null | undefined): string | null {
  return typeof ms === "number" ? new Date(ms).toISOString() : null;
}

type MessageKind = "text" | "shared_post" | "shared_reel" | "unsent";

function kindOf(message: any): MessageKind {
  return (message?.kind ?? "text") as MessageKind;
}

/** Short Inbox preview for any message kind. */
function previewFor(message: any): string {
  const kind = kindOf(message);
  if (kind === "unsent") return "Message unsent";
  if (kind === "shared_reel") return "Shared a Reel";
  if (kind === "shared_post") return "Shared a post";
  return (message?.body ?? "").slice(0, PREVIEW_LENGTH);
}

/** Presence honouring the peer's activity-visibility preference. */
function presenceOf(peer: any) {
  const visible = peer?.show_activity_status !== false;
  const lastSeen = typeof peer?.last_seen_at === "number" ? peer.last_seen_at : null;
  const online = Boolean(visible && lastSeen && Date.now() - lastSeen < ONLINE_WINDOW_MS);
  return {
    online,
    last_seen_at: visible ? isoOrNull(lastSeen) : null,
    activity_visible: visible,
  };
}

async function typingAtFor(ctx: any, conversationId: any, userId: any): Promise<number | null> {
  const row = await ctx.db
    .query("typing_state")
    .withIndex("by_conversation_user", (q: any) =>
      q.eq("conversation_id", conversationId).eq("user_id", userId),
    )
    .first();
  if (!row) return null;
  return row.updated_at;
}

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

function pairKey(a: any, b: any): string {
  return memberPair(String(a), String(b)).join(":");
}

async function isMember(ctx: any, conversationId: string, userId: string) {
  const conversation = await ctx.db.get(conversationId);
  if (!conversation) throw new ConvexError("NOT_FOUND");
  if (!conversation.member_ids.some((id: string) => String(id) === String(userId))) {
    throw new ConvexError("FORBIDDEN");
  }
  return conversation;
}

/** Every message this user chose to hide with "Delete for me". */
async function hiddenIdsFor(ctx: any, userId: any): Promise<Set<string>> {
  const rows = await ctx.db
    .query("message_hidden")
    .withIndex("by_user_message", (q: any) => q.eq("user_id", userId))
    .collect();
  return new Set(rows.map((row: any) => String(row.message_id)));
}

async function lastVisibleMessage(
  ctx: any,
  conversationId: any,
  hiddenIds: Set<string>,
) {
  const recent = await ctx.db
    .query("messages")
    .withIndex("by_conversation", (q: any) => q.eq("conversation_id", conversationId))
    .order("desc")
    .take(50);
  return recent.find((message: any) => !hiddenIds.has(String(message._id))) ?? null;
}

async function peerProfile(ctx: any, peerId: Id<"users"> | undefined) {
  const peer = peerId ? await ctx.db.get(peerId) : null;
  return {
    id: peerId ?? null,
    display_name: peer?.display_name ?? null,
    username: peer?.username ?? null,
    avatar_url: peer ? await avatarUrlFor(ctx, peer) : null,
  };
}

/** Read-time projection of a referenced post; null means unavailable. */
async function sharedPostFor(ctx: any, viewer: any, postId: any) {
  if (!postId) return null;
  const post = await ctx.db.get(postId);
  if (!post) return null;
  if (!(await canViewPost(ctx, viewer, post))) return null;
  return {
    id: post._id,
    media_type: post.media_type as "image" | "video",
    caption: post.caption ?? "",
    media_storage_id: post.media_storage_id,
    thumbnail_storage_id: post.thumbnail_storage_id ?? null,
    author: await authorOf(ctx, post.author_id),
  };
}

/** One message shaped for the client, including shared-content metadata. */
/** One-line quoted snippet for a reply, built from the original message. */
function replySnippetFor(message: any): string {
  return replySnippet(message.body, kindOf(message));
}

/** Quoted context for a reply, or null when the message has no reply. */
async function replyFor(ctx: any, message: any) {
  const replyTo = message?.reply_to;
  if (!replyTo) return null;
  const original = await ctx.db.get(replyTo.message_id);
  const sender = original ? await ctx.db.get(replyTo.sender_id) : null;
  const available = Boolean(original) && kindOf(original) !== "unsent";
  return {
    message_id: replyTo.message_id,
    sender_id: replyTo.sender_id,
    sender_name: sender?.display_name ?? sender?.username ?? "Member",
    snippet: available ? replyTo.snippet : "Original message unavailable",
    kind: replyTo.kind,
    available,
  };
}

async function messageForClient(ctx: any, viewer: any, message: any) {
  const kind = kindOf(message);
  if (kind === "unsent") {
    return {
      id: message._id,
      sender_id: message.sender_id,
      body: "",
      created_at: new Date(message._creationTime).toISOString(),
      kind,
      shared: null,
      reply: await replyFor(ctx, message),
    };
  }
  const shared = kind === "shared_post" || kind === "shared_reel"
    ? await sharedPostFor(ctx, viewer, message.post_id)
    : null;
  return {
    id: message._id,
    sender_id: message.sender_id,
    body: message.body ?? "",
    created_at: new Date(message._creationTime).toISOString(),
    kind,
    shared,
    reply: await replyFor(ctx, message),
  };
}

/**
 * Insert a message and its conversation side effects. A repeated
 * client_message_id returns the existing row instead of sending twice.
 */
async function deliverMessage(
  ctx: any,
  options: {
    conversation: any;
    user: any;
    peerId: any;
    body: string;
    kind: MessageKind;
    postId?: any;
    clientMessageId?: string;
    replyTo?: { message_id: Id<"messages">; sender_id: Id<"users">; snippet: string; kind: string };
  },
) {
  const { conversation, user, peerId, body, kind, postId, clientMessageId, replyTo } = options;
  if (clientMessageId) {
    const previous = await ctx.db
      .query("messages")
      .withIndex("by_sender_client_id", (q: any) =>
        q
          .eq("conversation_id", conversation._id)
          .eq("sender_id", user._id)
          .eq("client_message_id", clientMessageId),
      )
      .first();
    if (previous) return previous;
  }

  const id = await ctx.db.insert("messages", {
    conversation_id: conversation._id,
    sender_id: user._id,
    body,
    kind,
    ...(postId ? { post_id: postId } : {}),
    ...(clientMessageId ? { client_message_id: clientMessageId } : {}),
    ...(replyTo ? { reply_to: replyTo } : {}),
  });

  const preview = body.trim()
    ? body.slice(0, PREVIEW_LENGTH)
    : kind === "shared_reel"
      ? "Shared a Reel"
      : kind === "shared_post"
        ? "Shared a post"
        : "New message";
  await ctx.db.patch(conversation._id, { last_message_preview: preview });

  if (peerId) {
    const readState = await ctx.db
      .query("conversation_reads")
      .withIndex("by_conversation_user", (q: any) =>
        q.eq("conversation_id", conversation._id).eq("user_id", peerId),
      )
      .first();
    if (readState) {
      await ctx.db.patch(readState._id, { unread_count: readState.unread_count + 1 });
    } else {
      await ctx.db.insert("conversation_reads", {
        conversation_id: conversation._id,
        user_id: peerId,
        read_at: 0,
        unread_count: 1,
      });
    }
    // Only create notifications for shared posts/reels, NOT for direct messages.
    // Direct messages appear in the Inbox with unread counts + the in-app banner.
    if (kind === "shared_reel" || kind === "shared_post") {
      const actorName = user.username ? `@${user.username}` : user.display_name ?? "Someone";
      const action = kind === "shared_reel"
        ? "shared a Reel with you."
        : "shared a post with you.";
      await insertNotification(ctx, {
        user_id: peerId,
        type: kind === "shared_reel" ? "shared_reel" : "shared_post",
        body: `${actorName} ${action}`,
        actor_id: user._id,
        target_id: String(conversation._id),
        dedupe_key: `${kind}:${id}`,
      });
    }
    // Plain text messages have no bell-feed notification, so they push
    // directly. Shared posts/reels push from `insertNotification` above.
    if (kind === "text") {
      const actorName = user.display_name ?? (user.username ? `@${user.username}` : "Someone");
      await ctx.scheduler.runAfter(0, internal.pushActions.sendExpoPush, {
        userId: peerId,
        title: actorName,
        body: preview,
        kind: "message",
        target: String(conversation._id),
      });
    }
  }
  return await ctx.db.get(id);
}

/** Conversations the caller participates in, newest activity first. */
export const get_my_conversations = query({
  args: {},
  handler: async (ctx) => {
    const user = await requireUser(ctx);
    const hiddenIds = await hiddenIdsFor(ctx, user._id);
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
        const presence = presenceOf(peerUser);
        const peerTypingAt = peerId ? await typingAtFor(ctx, conversation._id, peerId) : null;
        const last = await lastVisibleMessage(ctx, conversation._id, hiddenIds);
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
          peer_online: presence.online,
          peer_last_seen_at: presence.last_seen_at,
          peer_activity_visible: presence.activity_visible,
          peer_typing_at: isoOrNull(peerTypingAt),
          last_message: last ? previewFor(last) : null,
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
 * Messages of one conversation, oldest-first. Pass `before` (a `next_cursor`)
 * to page back in time. Messages the caller deleted for themselves are omitted,
 * and shared posts are re-authorized for the caller on every read.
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
    const hiddenIds = await hiddenIdsFor(ctx, user._id);

    const page = await ctx.db
      .query("messages")
      .withIndex("by_conversation", (q: any) =>
        args.before === undefined
          ? q.eq("conversation_id", args.conversation_id)
          : q.eq("conversation_id", args.conversation_id).lt("_creationTime", args.before),
      )
      .order("desc")
      .take(limit);

    const visible = page.filter((message: any) => !hiddenIds.has(String(message._id)));
    const messages = await Promise.all(
      visible.slice().reverse().map((message: any) => messageForClient(ctx, user, message)),
    );
    const next_cursor =
      page.length === limit ? (page[page.length - 1]._creationTime as number) : null;

    const peerReadState = peerId
      ? await ctx.db
          .query("conversation_reads")
          .withIndex("by_conversation_user", (q: any) =>
            q.eq("conversation_id", args.conversation_id).eq("user_id", peerId),
          )
          .first()
      : null;

    return {
      messages,
      next_cursor,
      peer: presenceOf(peer),
      peer_read_at: isoOrNull(peerReadState?.read_at),
      peer_typing_at: isoOrNull(
        peerId ? await typingAtFor(ctx, args.conversation_id, peerId) : null,
      ),
    };
  },
});

export const send_message = mutation({
  args: {
    conversation_id: v.id("conversations"),
    body: v.string(),
    client_message_id: v.optional(v.string()),
    reply_to_message_id: v.optional(v.id("messages")),
  },
  returns: v.object({
    id: v.id("messages"),
    sender_id: v.id("users"),
    body: v.string(),
    created_at: v.string(),
    reply: v.union(
      v.null(),
      v.object({
        message_id: v.id("messages"),
        sender_id: v.id("users"),
        sender_name: v.string(),
        snippet: v.string(),
        kind: v.string(),
        available: v.boolean(),
      }),
    ),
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

    // A reply may only quote a message from this same conversation. The
    // snippet is built here, never trusted from the client.
    let replyTo: { message_id: Id<"messages">; sender_id: Id<"users">; snippet: string; kind: string } | undefined;
    if (args.reply_to_message_id) {
      const original = await ctx.db.get(args.reply_to_message_id);
      if (!original || String(original.conversation_id) !== String(conversation._id)) {
        throw new ConvexError("INVALID_REPLY_TARGET");
      }
      replyTo = {
        message_id: original._id,
        sender_id: original.sender_id,
        snippet: replySnippetFor(original),
        kind: kindOf(original),
      };
    }

    const message = await deliverMessage(ctx, {
      conversation,
      user,
      peerId,
      body,
      kind: "text",
      clientMessageId: args.client_message_id,
      ...(replyTo ? { replyTo } : {}),
    });
    return {
      id: message!._id,
      sender_id: message!.sender_id,
      body: message!.body,
      created_at: new Date(message!._creationTime).toISOString(),
      reply: await replyFor(ctx, message),
    };
  },
});

/**
 * People the caller can share to: accepted followers and followed accounts,
 * minus blocked/self/inactive profiles. Real avatars are resolved server-side.
 */
export const share_recipients = query({
  args: { q: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    const queryText = (args.q ?? "").trim().toLowerCase();

    const followingRows = await ctx.db
      .query("follows")
      .withIndex("by_follower", (q: any) => q.eq("follower_id", user._id))
      .collect();
    const followerRows = await ctx.db
      .query("follows")
      .withIndex("by_followed", (q: any) => q.eq("followed_id", user._id).eq("status", "accepted"))
      .collect();

    const following = new Set(
      followingRows
        .filter((row: any) => row.status === "accepted")
        .map((row: any) => String(row.followed_id)),
    );
    const followers = new Set(followerRows.map((row: any) => String(row.follower_id)));
    const ids = new Set<string>([...following, ...followers]);
    ids.delete(String(user._id));

    const people = await Promise.all(
      [...ids].map(async (id) => {
        const person = await ctx.db.get(id as Id<"users">);
        if (!person || person.account_status !== "active") return null;
        if (await areBlocked(ctx, user._id, person._id)) return null;
        const name = person.display_name ?? person.username ?? "Member";
        const username = person.username ?? "";
        if (queryText && !`${name} ${username}`.toLowerCase().includes(queryText)) return null;
        return {
          id: person._id,
          display_name: name,
          username,
          avatar_url: await avatarUrlFor(ctx, person),
          relationship: following.has(id) && followers.has(id)
            ? "mutual"
            : following.has(id)
              ? "following"
              : "follower",
        };
      }),
    );

    return people
      .filter((person): person is NonNullable<typeof person> => person !== null)
      .sort((a, b) => {
        if (a.relationship !== b.relationship) {
          const order: Record<string, number> = { mutual: 0, following: 1, follower: 2 };
          return (order[a.relationship] ?? 3) - (order[b.relationship] ?? 3);
        }
        return a.display_name.localeCompare(b.display_name);
      })
      .slice(0, 60);
  },
});

/**
 * Share one existing post/reel into one conversation per selected recipient.
 * Each conversation is created only when missing; the post itself is never
 * copied, and recipients who cannot view it are reported as unavailable.
 */
export const share_post = mutation({
  args: {
    recipient_ids: v.array(v.id("users")),
    post_id: v.id("posts"),
    message: v.optional(v.string()),
    client_message_id: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    const body = (args.message ?? "").trim();
    if (body.length > 4000) throw new ConvexError("MESSAGE_TOO_LONG");
    if (args.client_message_id && args.client_message_id.length > 100) {
      throw new ConvexError("INVALID_MESSAGE_ID");
    }
    const recipientIds = [...new Set(args.recipient_ids.map(String))];
    if (recipientIds.length === 0) throw new ConvexError("NO_RECIPIENTS");
    if (recipientIds.length > MAX_RECIPIENTS) throw new ConvexError("TOO_MANY_RECIPIENTS");

    const post = await ctx.db.get(args.post_id);
    if (!post || !(await canViewPost(ctx, user, post))) {
      throw new ConvexError("POST_UNAVAILABLE");
    }
    const kind: MessageKind = post.media_type === "video" ? "shared_reel" : "shared_post";

    const conversations = await ctx.db.query("conversations").collect();
    const byPair = new Map<string, any>();
    for (const conversation of conversations) {
      if (conversation.member_ids.length === 2) {
        byPair.set(pairKey(conversation.member_ids[0], conversation.member_ids[1]), conversation);
      }
    }

    const results: {
      recipient_id: string;
      conversation_id: string | null;
      status: "sent" | "unavailable" | "skipped";
      message?: string;
    }[] = [];

    for (const recipientId of recipientIds) {
      const recipient = await ctx.db.get(recipientId as Id<"users">);
      if (!recipient || recipient.account_status !== "active" || String(recipient._id) === String(user._id)) {
        results.push({ recipient_id: recipientId, conversation_id: null, status: "skipped", message: "Not available." });
        continue;
      }
      const connected =
        (await followsAccepted(ctx, user._id, recipient._id)) ||
        (await followsAccepted(ctx, recipient._id, user._id));
      if (!connected) {
        results.push({ recipient_id: recipientId, conversation_id: null, status: "skipped", message: "You are not connected to this account." });
        continue;
      }
      if (await areBlocked(ctx, user._id, recipient._id)) {
        results.push({ recipient_id: recipientId, conversation_id: null, status: "skipped", message: "This account is unavailable." });
        continue;
      }
      if (!(await canViewPost(ctx, recipient, post))) {
        results.push({ recipient_id: recipientId, conversation_id: null, status: "unavailable", message: "They cannot view this content." });
        continue;
      }

      const key = pairKey(user._id, recipient._id);
      let conversation = byPair.get(key);
      if (!conversation) {
        const id = await ctx.db.insert("conversations", {
          member_ids: memberPair(user._id, recipient._id) as any,
        });
        conversation = await ctx.db.get(id);
        byPair.set(key, conversation);
      }

      await deliverMessage(ctx, {
        conversation,
        user,
        peerId: recipient._id,
        body,
        kind,
        postId: args.post_id,
        clientMessageId: args.client_message_id,
      });
      results.push({
        recipient_id: recipientId,
        conversation_id: conversation._id,
        status: "sent",
      });
    }

    return results;
  },
});

/** Sender-only redaction: removes text and shared references for everyone. */
export const unsend_message = mutation({
  args: { message_id: v.id("messages") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    const message = await ctx.db.get(args.message_id);
    if (!message) throw new ConvexError("NOT_FOUND");
    await isMember(ctx, message.conversation_id, user._id);
    if (String(message.sender_id) !== String(user._id)) {
      throw new ConvexError("FORBIDDEN");
    }
    if (kindOf(message) === "unsent") return null;

    // Replace rather than patch so the original body, post reference and
    // client id cannot be recovered from the stored row.
    await ctx.db.replace(args.message_id, {
      conversation_id: message.conversation_id,
      sender_id: message.sender_id,
      body: "",
      kind: "unsent",
      unsent_at: Date.now(),
    });

    const latest = await ctx.db
      .query("messages")
      .withIndex("by_conversation", (q: any) => q.eq("conversation_id", message.conversation_id))
      .order("desc")
      .first();
    await ctx.db.patch(message.conversation_id, {
      last_message_preview: latest ? previewFor(latest) : "Message unsent",
    });
    return null;
  },
});

/** Hide one message from the caller's own view only. */
export const delete_message_for_me = mutation({
  args: { message_id: v.id("messages") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    const message = await ctx.db.get(args.message_id);
    if (!message) throw new ConvexError("NOT_FOUND");
    await isMember(ctx, message.conversation_id, user._id);

    const existing = await ctx.db
      .query("message_hidden")
      .withIndex("by_user_message", (q: any) =>
        q.eq("user_id", user._id).eq("message_id", args.message_id),
      )
      .first();
    if (!existing) {
      await ctx.db.insert("message_hidden", {
        message_id: args.message_id,
        user_id: user._id,
      });
    }
    return null;
  },
});

/**
 * Reset the caller's unread counter when they actually view a conversation.
 * The write is skipped when the latest message was already read, so repeated
 * subscription updates do not generate a database write on every render.
 */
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
    const latest = await ctx.db
      .query("messages")
      .withIndex("by_conversation", (q: any) => q.eq("conversation_id", args.conversation_id))
      .order("desc")
      .first();
    if (state && latest && state.read_at >= latest._creationTime && state.unread_count === 0) {
      return null;
    }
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

/**
 * Record server-observed activity for the caller. Clients send this while the
 * app is foregrounded; nobody can update another user's presence.
 */
export const heartbeat = mutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const user = await requireUser(ctx);
    await ctx.db.patch(user._id, { last_seen_at: Date.now() });
    return null;
  },
});

/** Show or hide the caller's online status and last-seen time. */
export const set_activity_status = mutation({
  args: { visible: v.boolean() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    await ctx.db.patch(user._id, { show_activity_status: args.visible });
    return null;
  },
});

/**
 * Publish a typing state for the caller. Membership is verified server-side;
 * the composer debounces these writes and the row expires after a few seconds.
 */
export const set_typing = mutation({
  args: { conversation_id: v.id("conversations"), typing: v.boolean() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    await isMember(ctx, args.conversation_id, user._id);
    const existing = await ctx.db
      .query("typing_state")
      .withIndex("by_conversation_user", (q: any) =>
        q.eq("conversation_id", args.conversation_id).eq("user_id", user._id),
      )
      .first();
    if (!args.typing) {
      if (existing) await ctx.db.delete(existing._id);
      return null;
    }
    if (existing) {
      await ctx.db.patch(existing._id, { updated_at: Date.now() });
    } else {
      await ctx.db.insert("typing_state", {
        conversation_id: args.conversation_id,
        user_id: user._id,
        updated_at: Date.now(),
      });
    }
    return null;
  },
});
