/**
 * Messages routes.
 */

import { Router, type Response } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../middleware/error';
import type { AuthenticatedRequest } from '../types';
import { eq, desc, and, sql } from 'drizzle-orm';
import { randomUUID } from 'crypto';
import * as schema from '@tachireel/shared/db';
import { io } from '../index';

const router = Router();

/** Only the own sender may edit or unsend, and only for five minutes. */
const MODIFY_WINDOW_MS = 5 * 60 * 1000;

const sendMessageSchema = z.object({
  conversationId: z.string(),
  body: z.string().min(1).max(4000),
  clientMessageId: z.string(),
  kind: z.enum(['text', 'shared_post', 'shared_reel', 'unsent']).optional(),
  postId: z.string().optional(),
  replyTo: z.object({ messageId: z.string() }).optional(),
});

const editMessageSchema = z.object({
  body: z.string().min(1).max(4000),
});

const reactionSchema = z.object({
  emoji: z.enum(['❤️', '😂', '😮', '😢', '🙏', '👍']),
});

type ReactionRow = { emoji: string; userId: string };
export type ReactionSummary = { emoji: string; count: number; mine: boolean };

/** Collapse per-user reaction rows into one pill per emoji. */
export function summariseReactions(rows: ReactionRow[], userId: string | undefined): ReactionSummary[] {
  const byEmoji = new Map<string, ReactionSummary>();
  for (const row of rows) {
    const entry = byEmoji.get(row.emoji) ?? { emoji: row.emoji, count: 0, mine: false };
    entry.count += 1;
    if (userId && row.userId === userId) entry.mine = true;
    byEmoji.set(row.emoji, entry);
  }
  return Array.from(byEmoji.values()).sort((a, b) => b.count - a.count);
}

async function isMember(db: any, conversationId: string, userId: string | undefined): Promise<boolean> {
  if (!userId) return false;
  const [conv] = await db
    .select({ id: schema.conversations.id })
    .from(schema.conversations)
    .where(and(
      eq(schema.conversations.id, conversationId),
      sql`JSON_CONTAINS(${schema.conversations.memberIds}, JSON_QUOTE(${userId}))`,
    ))
    .limit(1);
  return Boolean(conv);
}

async function reactionsFor(db: any, messageId: string, userId: string | undefined) {
  const rows = await db.select().from(schema.messageReactions).where(eq(schema.messageReactions.messageId, messageId));
  return summariseReactions(rows, userId);
}

async function emitToConversation(db: any, conversationId: string, event: string, payload: unknown) {
  const [conv] = await db.select().from(schema.conversations).where(eq(schema.conversations.id, conversationId)).limit(1);
  if (!conv) return;
  for (const memberId of (conv.memberIds as string[])) {
    io.to(`user:${memberId}`).emit(event, payload);
  }
}

// POST /messages - Send message
router.post('/', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;

  const data = sendMessageSchema.parse(req.body);

  // Verify conversation membership
  const [conv] = await db
    .select()
    .from(schema.conversations)
    .where(and(eq(schema.conversations.id, data.conversationId), sql`JSON_CONTAINS(${schema.conversations.memberIds}, JSON_QUOTE(${userId}))`))
    .limit(1);

  if (!conv) {
    return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Conversation not found' } });
  }

  // Check for duplicate client message ID
  const [existing] = await db
    .select()
    .from(schema.messages)
    .where(and(eq(schema.messages.conversationId, data.conversationId), eq(schema.messages.senderId, userId!), eq(schema.messages.clientMessageId, data.clientMessageId)))
    .limit(1);

  if (existing) {
    return res.json({ success: true, data: { ...existing, reactions: [] } });
  }

  // Build replyTo if provided
  let replyToData: any = null;
  if (data.replyTo) {
    const [replyMsg] = await db
      .select({ message: schema.messages, sender: schema.users })
      .from(schema.messages)
      .innerJoin(schema.users, eq(schema.messages.senderId, schema.users.id))
      .where(and(eq(schema.messages.id, data.replyTo.messageId), eq(schema.messages.conversationId, data.conversationId)))
      .limit(1);

    if (replyMsg) {
      replyToData = {
        messageId: replyMsg.message.id,
        senderId: replyMsg.message.senderId,
        senderName: replyMsg.sender.displayName ?? replyMsg.sender.username ?? 'Unknown',
        snippet: replyMsg.message.body.slice(0, 100),
        kind: replyMsg.message.kind || 'text',
      };
    }
  }

  // Handle shared post/reel
  if (data.kind === 'shared_post' || data.kind === 'shared_reel') {
    if (!data.postId) {
      return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'postId required for shared content' } });
    }
    const [post] = await db.select().from(schema.posts).where(eq(schema.posts.id, data.postId)).limit(1);
    if (!post) {
      return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Post not found' } });
    }
  }

  const messageId = randomUUID();
  await db.insert(schema.messages).values({
    id: messageId,
    conversationId: data.conversationId,
    senderId: userId!,
    body: data.body,
    clientMessageId: data.clientMessageId,
    kind: data.kind || 'text',
    postId: data.postId,
    replyTo: replyToData,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  });
  const [message] = await db.select().from(schema.messages).where(eq(schema.messages.id, messageId)).limit(1);

  // Update conversation timestamp
  await db.update(schema.conversations).set({ updatedAt: Date.now(), lastMessagePreview: data.body.slice(0, 100) }).where(eq(schema.conversations.id, data.conversationId));

  // Update unread counts for other members
  for (const memberId of (conv.memberIds as string[])) {
    if (memberId !== userId) {
      await db.update(schema.conversationReads)
        .set({ unreadCount: sql`${schema.conversationReads.unreadCount} + 1` })
        .where(and(eq(schema.conversationReads.conversationId, data.conversationId), eq(schema.conversationReads.userId, memberId)));
    }
  }

  // Get sender info
  const [sender] = await db.select({ id: schema.users.id, username: schema.users.username, displayName: schema.users.displayName, avatarUrl: schema.users.avatarUrl }).from(schema.users).where(eq(schema.users.id, userId!)).limit(1);

  const messageWithSender = { ...message, sender, reactions: [] };

  // Emit to all conversation members via socket
  for (const memberId of (conv.memberIds as string[])) {
    io.to(`user:${memberId}`).emit('message:new', messageWithSender);
  }

  // Send push notifications to offline members (TODO)

  res.status(201).json({ success: true, data: messageWithSender });
}));

// PATCH /messages/:messageId - Edit own text message within five minutes
router.patch('/:messageId', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;

  const data = editMessageSchema.parse(req.body);

  const [message] = await db.select().from(schema.messages).where(and(eq(schema.messages.id, req.params.messageId), eq(schema.messages.senderId, userId!))).limit(1);
  if (!message) {
    return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Message not found or not authorized' } });
  }

  if (message.kind !== 'text' && message.kind !== null) {
    return res.status(400).json({ success: false, error: { code: 'INVALID_OPERATION', message: 'Can only edit text messages' } });
  }

  if (Date.now() - message.createdAt > MODIFY_WINDOW_MS) {
    return res.status(403).json({ success: false, error: { code: 'EXPIRED', message: 'The five minute edit window has passed.' } });
  }

  const editedAt = Date.now();
  await db.update(schema.messages).set({ body: data.body, editedAt, updatedAt: editedAt }).where(eq(schema.messages.id, message.id));
  const [updated] = await db.select().from(schema.messages).where(eq(schema.messages.id, message.id)).limit(1);

  const reactions = await reactionsFor(db, message.id, userId);
  await emitToConversation(db, message.conversationId, 'message:updated', { ...updated, reactions, sender: { id: userId } });

  res.json({ success: true, data: { ...updated, reactions } });
}));

// Unsend: delete for everyone, own messages only, within five minutes.
async function unsendForEveryone(req: AuthenticatedRequest, res: Response) {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;

  const [message] = await db.select().from(schema.messages).where(and(eq(schema.messages.id, req.params.messageId), eq(schema.messages.senderId, userId!))).limit(1);
  if (!message) {
    return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Message not found or not authorized' } });
  }

  if (Date.now() - message.createdAt > MODIFY_WINDOW_MS) {
    return res.status(403).json({ success: false, error: { code: 'EXPIRED', message: 'The five minute unsend window has passed.' } });
  }

  const unsentAt = Date.now();
  await db.update(schema.messages).set({ kind: 'unsent', body: '', unsentAt, updatedAt: unsentAt }).where(eq(schema.messages.id, message.id));
  await db.delete(schema.messageReactions).where(eq(schema.messageReactions.messageId, message.id));

  await emitToConversation(db, message.conversationId, 'message:deleted', { messageId: message.id, conversationId: message.conversationId });

  return res.json({ success: true, data: { unsent: true } });
}

// POST + DELETE /messages/:messageId/unsend - Delete for everyone
router.post('/:messageId/unsend', asyncHandler(unsendForEveryone));
router.delete('/:messageId/unsend', asyncHandler(unsendForEveryone));

// Hide for me: available on any message in a conversation, at any time.
async function hideForMe(req: AuthenticatedRequest, res: Response) {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;

  const [message] = await db.select().from(schema.messages).where(eq(schema.messages.id, req.params.messageId)).limit(1);
  if (!message) {
    return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Message not found' } });
  }

  if (!(await isMember(db, message.conversationId, userId))) {
    return res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'Not in this conversation' } });
  }

  await db.insert(schema.messageHidden).values({
    id: randomUUID(),
    messageId: message.id,
    userId: userId!,
    createdAt: Date.now(),
  }).onDuplicateKeyUpdate({ set: { createdAt: Date.now() } });

  return res.json({ success: true, data: { hidden: true } });
}

// POST /messages/:messageId/hide and DELETE /messages/:messageId
router.post('/:messageId/hide', asyncHandler(hideForMe));
router.delete('/:messageId', asyncHandler(hideForMe));

// POST /messages/:messageId/reactions - Toggle one emoji reaction for the caller
router.post('/:messageId/reactions', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;

  const data = reactionSchema.parse(req.body);

  const [message] = await db.select().from(schema.messages).where(eq(schema.messages.id, req.params.messageId)).limit(1);
  if (!message) {
    return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Message not found' } });
  }
  if (!(await isMember(db, message.conversationId, userId))) {
    return res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'Not in this conversation' } });
  }

  const [existing] = await db
    .select()
    .from(schema.messageReactions)
    .where(and(eq(schema.messageReactions.messageId, message.id), eq(schema.messageReactions.userId, userId!)))
    .limit(1);

  if (existing) {
    if (existing.emoji === data.emoji) {
      // Same emoji again: remove the reaction.
      await db.delete(schema.messageReactions).where(eq(schema.messageReactions.id, existing.id));
    } else {
      await db.update(schema.messageReactions)
        .set({ emoji: data.emoji, createdAt: Date.now() })
        .where(eq(schema.messageReactions.id, existing.id));
    }
  } else {
    await db.insert(schema.messageReactions).values({
      id: randomUUID(),
      messageId: message.id,
      userId: userId!,
      emoji: data.emoji,
      createdAt: Date.now(),
    });
  }

  const reactions = await reactionsFor(db, message.id, userId);
  await emitToConversation(db, message.conversationId, 'message:reaction', {
    messageId: message.id,
    conversationId: message.conversationId,
    reactions,
  });

  res.json({ success: true, data: { reactions } });
}));

export { router as messageRoutes };
