/**
 * Conversations routes.
 */

import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../middleware/error';
import type { AuthenticatedRequest } from '../types';
import { eq, desc, and, or, inArray, count, sql } from 'drizzle-orm';
import { randomUUID } from 'crypto';
import * as schema from '@tachireel/shared/db';
import { io } from '../index';

const router = Router();

const createConversationSchema = z.object({
  memberIds: z.array(z.string()).min(1).max(50),
});

// GET /conversations - List user's conversations
router.get('/', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;

  const cursor = req.query.cursor ? BigInt(req.query.cursor as string) : null;
  const limit = Math.min(Number(req.query.limit) || 20, 50);

  // Find conversations where user is a member
  const conversations = await db
    .select()
    .from(schema.conversations)
    .where(
      and(
        sql`JSON_CONTAINS(${schema.conversations.memberIds}, JSON_QUOTE(${userId}))`,
        cursor ? sql`${schema.conversations.updatedAt} < ${cursor}` : undefined
      )
    )
    .orderBy(desc(schema.conversations.updatedAt))
    .limit(limit + 1);

  const hasMore = conversations.length > limit;
  if (hasMore) conversations.pop();

  // Get other members for each conversation
  const conversationIds = conversations.map(c => c.id);
  let messages: any[] = [];
  let unreadCounts: any[] = [];

  if (conversationIds.length > 0) {
    messages = await db
      .select({ conversationId: schema.messages.conversationId, ...schema.messages })
      .from(schema.messages)
      .where(
        and(
          inArray(schema.messages.conversationId, conversationIds),
          sql`${schema.messages.senderId} != ${userId}`
        )
      )
      .orderBy(desc(schema.messages.createdAt));

    unreadCounts = await db
      .select({ conversationId: schema.conversationReads.conversationId, unreadCount: schema.conversationReads.unreadCount })
      .from(schema.conversationReads)
      .where(and(eq(schema.conversationReads.userId, userId!), inArray(schema.conversationReads.conversationId, conversationIds)));
  }

  const lastMessageMap = new Map();
  for (const msg of messages) {
    if (!lastMessageMap.has(msg.conversationId)) {
      lastMessageMap.set(msg.conversationId, msg);
    }
  }

  const unreadMap = Object.fromEntries(unreadCounts.map(u => [u.conversationId, u.unreadCount]));

  // Get other members
  const enriched = await Promise.all(conversations.map(async (conv) => {
    const memberIds = conv.memberIds as string[];
    const otherMemberIds = memberIds.filter(id => id !== userId);

    let otherMembers: any[] = [];
    if (otherMemberIds.length > 0) {
      otherMembers = await db
        .select({ id: schema.users.id, username: schema.users.username, displayName: schema.users.displayName, avatarUrl: schema.users.avatarUrl })
        .from(schema.users)
        .where(inArray(schema.users.id, otherMemberIds));
    }

    const lastMsg = lastMessageMap.get(conv.id);
    return {
      ...conv,
      members: otherMembers,
      lastMessage: lastMsg ? {
        ...lastMsg,
        sender: await db.select({ id: schema.users.id, username: schema.users.username, displayName: schema.users.displayName, avatarUrl: schema.users.avatarUrl })
          .from(schema.users)
          .where(eq(schema.users.id, lastMsg.senderId))
          .limit(1).then(r => r[0]),
      } : null,
      unreadCount: unreadMap[conv.id] || 0,
    };
  }));

  const nextCursor = conversations.length > 0 ? conversations[conversations.length - 1].updatedAt : null;

  res.json({
    success: true,
    data: enriched,
    meta: { pagination: { cursor: nextCursor?.toString(), limit, hasMore, hasPrev: !!cursor } },
  });
}));

// POST /conversations - Create or get existing conversation
router.post('/', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;

  const data = createConversationSchema.parse(req.body);
  const memberIds = [...new Set([userId!, ...data.memberIds])];

  if (memberIds.length < 2) {
    return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Conversation requires at least 2 members' } });
  }

  // Check if 1-on-1 conversation already exists
  if (memberIds.length === 2) {
    const [existing] = await db
      .select()
      .from(schema.conversations)
      .where(
        and(
          sql`JSON_LENGTH(${schema.conversations.memberIds}) = 2`,
          sql`JSON_CONTAINS(${schema.conversations.memberIds}, JSON_QUOTE(${memberIds[0]}))`,
          sql`JSON_CONTAINS(${schema.conversations.memberIds}, JSON_QUOTE(${memberIds[1]}))`
        )
      )
      .limit(1);

    if (existing) {
      return res.json({ success: true, data: existing });
    }
  }

  // Create new conversation
  const conversationId = randomUUID();
  await db.insert(schema.conversations).values({
    id: conversationId,
    memberIds,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  });
  const [conversation] = await db.select().from(schema.conversations).where(eq(schema.conversations.id, conversationId)).limit(1);

  // Initialize read state for all members
  await db.insert(schema.conversationReads).values(
    memberIds.map(id => ({
      id: randomUUID(),
      conversationId: conversation.id,
      userId: id,
      readAt: Date.now(),
      unreadCount: 0,
    }))
  );

  // Notify via socket
  for (const memberId of memberIds) {
    if (memberId !== userId) {
      io.to(`user:${memberId}`).emit('conversation:created', { conversation });
    }
  }

  res.status(201).json({ success: true, data: conversation });
}));

// GET /conversations/:conversationId
router.get('/:conversationId', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;

  const [conversation] = await db
    .select()
    .from(schema.conversations)
    .where(and(eq(schema.conversations.id, req.params.conversationId), sql`JSON_CONTAINS(${schema.conversations.memberIds}, JSON_QUOTE(${userId}))`))
    .limit(1);

  if (!conversation) {
    return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Conversation not found' } });
  }

  // Get other members
  const memberIds = conversation.memberIds as string[];
  const otherMemberIds = memberIds.filter(id => id !== userId);

  const otherMembers = await db
    .select({ id: schema.users.id, username: schema.users.username, displayName: schema.users.displayName, avatarUrl: schema.users.avatarUrl })
    .from(schema.users)
    .where(inArray(schema.users.id, otherMemberIds));

  // Get last message
  const [lastMessage] = await db
    .select()
    .from(schema.messages)
    .where(eq(schema.messages.conversationId, conversation.id))
    .orderBy(desc(schema.messages.createdAt))
    .limit(1);

  // Get unread count
  const [readState] = await db
    .select()
    .from(schema.conversationReads)
    .where(and(eq(schema.conversationReads.conversationId, conversation.id), eq(schema.conversationReads.userId, userId!)))
    .limit(1);

  res.json({
    success: true,
    data: {
      ...conversation,
      members: otherMembers,
      lastMessage: lastMessage || null,
      unreadCount: readState?.unreadCount || 0,
    },
  });
}));

// GET /conversations/:conversationId/messages
router.get('/:conversationId/messages', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;

  // Verify membership
  const [conv] = await db
    .select()
    .from(schema.conversations)
    .where(and(eq(schema.conversations.id, req.params.conversationId), sql`JSON_CONTAINS(${schema.conversations.memberIds}, JSON_QUOTE(${userId}))`))
    .limit(1);

  if (!conv) {
    return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Conversation not found' } });
  }

  const cursor = req.query.cursor ? BigInt(req.query.cursor as string) : null;
  const limit = Math.min(Number(req.query.limit) || 50, 100);
  const before = req.query.before ? BigInt(req.query.before as string) : null;

  let where = eq(schema.messages.conversationId, req.params.conversationId);
  if (cursor) where = and(where, sql`${schema.messages.createdAt} < ${cursor}`);
  if (before) where = and(where, sql`${schema.messages.createdAt} < ${before}`);
  // Messages the reader hid for themselves never show up for them.
  where = and(where, sql`NOT EXISTS (SELECT 1 FROM message_hidden WHERE message_hidden.message_id = ${schema.messages.id} AND message_hidden.user_id = ${userId})`);

  const messages = await db
    .select({ message: schema.messages, sender: schema.users })
    .from(schema.messages)
    .innerJoin(schema.users, eq(schema.messages.senderId, schema.users.id))
    .where(where)
    .orderBy(desc(schema.messages.createdAt))
    .limit(limit + 1);

  const hasMore = messages.length > limit;
  if (hasMore) messages.pop();

  const nextCursor = messages.length > 0 ? messages[messages.length - 1].message.createdAt : null;

  const messageIds = messages.map(({ message }) => message.id);
  const reactionRows = messageIds.length
    ? await db.select().from(schema.messageReactions).where(inArray(schema.messageReactions.messageId, messageIds))
    : [];

  const groupedReactions = new Map<string, Map<string, { emoji: string; count: number; mine: boolean }>>();
  for (const row of reactionRows) {
    const byEmoji = groupedReactions.get(row.messageId) ?? new Map<string, { emoji: string; count: number; mine: boolean }>();
    const entry = byEmoji.get(row.emoji) ?? { emoji: row.emoji, count: 0, mine: false };
    entry.count += 1;
    if (row.userId === userId) entry.mine = true;
    byEmoji.set(row.emoji, entry);
    groupedReactions.set(row.messageId, byEmoji);
  }

  // Older replies only stored the sender id, so resolve the display name now.
  const replySenderIds = Array.from(new Set(
    messages
      .map(({ message }) => message.replyTo?.senderId)
      .filter((value): value is string => Boolean(value)),
  ));
  const replySenders = replySenderIds.length
    ? await db
      .select({ id: schema.users.id, displayName: schema.users.displayName, username: schema.users.username })
      .from(schema.users)
      .where(inArray(schema.users.id, replySenderIds))
    : [];
  const replySenderNames = new Map(replySenders.map((user) => [
    user.id,
    user.displayName ?? user.username ?? 'Unknown',
  ]));

  res.json({
    success: true,
    data: messages.map(({ message, sender }) => ({
      ...message,
      replyTo: message.replyTo
        ? {
          ...message.replyTo,
          senderName: message.replyTo.senderName
            ?? replySenderNames.get(message.replyTo.senderId)
            ?? 'Unknown',
        }
        : null,
      reactions: Array.from((groupedReactions.get(message.id) ?? new Map()).values())
        .sort((a, b) => b.count - a.count),
      sender,
    })).reverse(),
    meta: { pagination: { cursor: nextCursor?.toString(), limit, hasMore, hasPrev: !!cursor } },
  });
}));

// POST /conversations/:conversationId/read - Mark as read
router.post('/:conversationId/read', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;

  await db.update(schema.conversationReads)
    .set({ readAt: Date.now(), unreadCount: 0 })
    .where(and(eq(schema.conversationReads.conversationId, req.params.conversationId), eq(schema.conversationReads.userId, userId!)));

  // Notify other members via socket
  const [conv] = await db.select().from(schema.conversations).where(eq(schema.conversations.id, req.params.conversationId)).limit(1);
  if (conv) {
    for (const memberId of (conv.memberIds as string[])) {
      if (memberId !== userId) {
        io.to(`user:${memberId}`).emit('message:read', { conversationId: conv.id, userId, readAt: Date.now() });
      }
    }
  }

  res.json({ success: true, data: { read: true } });
}));

// POST /conversations/:conversationId/typing
router.post('/:conversationId/typing', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;

  // Update typing state
  await db.insert(schema.typingState).values({
    id: randomUUID(),
    conversationId: req.params.conversationId,
    userId: userId!,
    updatedAt: Date.now(),
  }).onDuplicateKeyUpdate({ set: { updatedAt: Date.now() } });

  // Broadcast to other members
  const [conv] = await db.select().from(schema.conversations).where(eq(schema.conversations.id, req.params.conversationId)).limit(1);
  if (conv) {
    for (const memberId of (conv.memberIds as string[])) {
      if (memberId !== userId) {
        io.to(`user:${memberId}`).emit('typing:start', { conversationId: conv.id, userId, username: (await db.select({ username: schema.users.username }).from(schema.users).where(eq(schema.users.id, userId!)).limit(1))[0]?.username });
      }
    }
  }

  res.json({ success: true, data: { typing: true } });
}));

export { router as conversationRoutes };
