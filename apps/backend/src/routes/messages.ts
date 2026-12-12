/**
 * Messages routes.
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
    return res.json({ success: true, data: existing });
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

  const [message] = await db.insert(schema.messages).values({
    id: randomUUID(),
    conversationId: data.conversationId,
    senderId: userId!,
    body: data.body,
    clientMessageId: data.clientMessageId,
    kind: data.kind || 'text',
    postId: data.postId,
    replyTo: replyToData,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  }).returning();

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

  const messageWithSender = { ...message, sender };

  // Emit to all conversation members via socket
  for (const memberId of (conv.memberIds as string[])) {
    io.to(`user:${memberId}`).emit('message:new', messageWithSender);
  }

  // Send push notifications to offline members (TODO)

  res.status(201).json({ success: true, data: messageWithSender });
}));

// PATCH /messages/:messageId - Edit message
router.patch('/:messageId', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;

  const data = editMessageSchema.parse(req.body);

  const [message] = await db.select().from(schema.messages).where(and(eq(schema.messages.id, req.params.messageId), eq(schema.messages.senderId, userId!))).limit(1);
  if (!message) {
    return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Message not found or not authorized' } });
  }

  // Only allow editing text messages within 15 minutes
  if (message.kind !== 'text' && message.kind !== null) {
    return res.status(400).json({ success: false, error: { code: 'INVALID_OPERATION', message: 'Can only edit text messages' } });
  }

  if (Date.now() - message.createdAt > 15 * 60 * 1000) {
    return res.status(400).json({ success: false, error: { code: 'EXPIRED', message: 'Edit window expired' } });
  }

  const [updated] = await db.update(schema.messages).set({ body: data.body, updatedAt: Date.now() }).where(eq(schema.messages.id, message.id)).returning();

  // Emit update
  const [conv] = await db.select().from(schema.conversations).where(eq(schema.conversations.id, message.conversationId)).limit(1);
  if (conv) {
    for (const memberId of (conv.memberIds as string[])) {
      io.to(`user:${memberId}`).emit('message:updated', { ...updated, sender: { id: userId } });
    }
  }

  res.json({ success: true, data: updated });
}));

// POST /messages/:messageId/unsend - Unsend message (delete for everyone)
router.post('/:messageId/unsend', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;

  const [message] = await db.select().from(schema.messages).where(and(eq(schema.messages.id, req.params.messageId), eq(schema.messages.senderId, userId!))).limit(1);
  if (!message) {
    return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Message not found or not authorized' } });
  }

  // Only allow unsending within 1 hour
  if (Date.now() - message.createdAt > 60 * 60 * 1000) {
    return res.status(400).json({ success: false, error: { code: 'EXPIRED', message: 'Unsend window expired' } });
  }

  const unsentAt = Date.now();
  await db.update(schema.messages).set({ kind: 'unsent', body: '', unsentAt, updatedAt: unsentAt }).where(eq(schema.messages.id, message.id));

  // Emit deletion
  const [conv] = await db.select().from(schema.conversations).where(eq(schema.conversations.id, message.conversationId)).limit(1);
  if (conv) {
    for (const memberId of (conv.memberIds as string[])) {
      io.to(`user:${memberId}`).emit('message:deleted', { messageId: message.id, conversationId: message.conversationId });
    }
  }

  res.json({ success: true, data: { unsent: true } });
}));

// POST /messages/:messageId/hide - Hide message for current user only
router.post('/:messageId/hide', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;

  const [message] = await db.select().from(schema.messages).where(eq(schema.messages.id, req.params.messageId)).limit(1);
  if (!message) {
    return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Message not found' } });
  }

  // Check if user is in conversation
  const [conv] = await db.select().from(schema.conversations).where(and(eq(schema.conversations.id, message.conversationId), sql`JSON_CONTAINS(${schema.conversations.memberIds}, JSON_QUOTE(${userId}))`)).limit(1);
  if (!conv) {
    return res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'Not in this conversation' } });
  }

  await db.insert(schema.messageHidden).values({
    id: randomUUID(),
    messageId: message.id,
    userId: userId!,
    createdAt: Date.now(),
  }).onDuplicateKeyUpdate({ set: { createdAt: Date.now() } });

  res.json({ success: true, data: { hidden: true } });
}));

export { router as messageRoutes };
