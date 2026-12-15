/**
 * Comments routes.
 */

import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../middleware/error';
import type { AuthenticatedRequest } from '../types';
import { eq, desc, and, or, inArray, count, sql } from 'drizzle-orm';
import { randomUUID } from 'crypto';
import * as schema from '@tachireel/shared/db';
import { io } from '../index';
import { createNotification } from './notifications';

const router = Router();

const createCommentSchema = z.object({
  postId: z.string(),
  body: z.string().min(1).max(2000),
  replyTo: z.string().optional(),
});

const updateCommentSchema = z.object({
  body: z.string().min(1).max(2000),
});

// POST /comments - Create comment
router.post('/', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;

  const data = createCommentSchema.parse(req.body);

  const [post] = await db.select().from(schema.posts).where(eq(schema.posts.id, data.postId)).limit(1);
  if (!post) {
    return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Post not found' } });
  }

  // Check visibility
  if (post.visibility === 'private' && post.authorId !== userId) {
    return res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'Post is private' } });
  }
  if (post.visibility === 'followers' && post.authorId !== userId) {
    const [follow] = await db.select().from(schema.follows).where(and(eq(schema.follows.followerId, userId!), eq(schema.follows.followedId, post.authorId), eq(schema.follows.status, 'accepted'))).limit(1);
    if (!follow) {
      return res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'Followers only' } });
    }
  }

  let replyToData: any = null;
  if (data.replyTo) {
    const [parent] = await db.select({ comment: schema.comments, author: schema.users }).from(schema.comments).innerJoin(schema.users, eq(schema.comments.authorId, schema.users.id)).where(eq(schema.comments.id, data.replyTo)).limit(1);
    if (parent) {
      replyToData = { messageId: parent.comment.id, senderId: parent.comment.authorId, snippet: parent.comment.body.slice(0, 100), kind: 'text' };
    }
  }

  const commentId = randomUUID();
  await db.insert(schema.comments).values({
    id: commentId,
    postId: data.postId,
    authorId: userId!,
    body: data.body,
    replyTo: data.replyTo,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  });
  const [comment] = await db.select().from(schema.comments).where(eq(schema.comments.id, commentId)).limit(1);

  // Notify post author
  if (post.authorId !== userId) {
    await createNotification(db, {
      userId: post.authorId,
      type: 'comment',
      actorId: userId,
      targetId: comment.id,
      body: 'commented on your post',
      dedupeKey: `comment:${post.id}:${userId}`,
    });
  }

  // Notify parent comment author
  if (data.replyTo) {
    const [parentComment] = await db.select({ authorId: schema.comments.authorId }).from(schema.comments).where(eq(schema.comments.id, data.replyTo)).limit(1);
    if (parentComment && parentComment.authorId !== userId && parentComment.authorId !== post.authorId) {
      await createNotification(db, {
        userId: parentComment.authorId,
        type: 'reply',
        actorId: userId,
        targetId: comment.id,
        body: 'replied to your comment',
        dedupeKey: `reply:${data.replyTo}:${userId}`,
      });
    }
  }

  const [author] = await db.select({ id: schema.users.id, username: schema.users.username, displayName: schema.users.displayName, avatarUrl: schema.users.avatarUrl }).from(schema.users).where(eq(schema.users.id, userId!)).limit(1);

  // Emit via socket
  io.to(`user:${post.authorId}`).emit('post:commented', { postId: post.id, comment: { ...comment, author } });

  res.status(201).json({ success: true, data: { ...comment, author } });
}));

// GET /comments/:commentId
router.get('/:commentId', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const [result] = await db.select({ comment: schema.comments, author: schema.users }).from(schema.comments).innerJoin(schema.users, eq(schema.comments.authorId, schema.users.id)).where(eq(schema.comments.id, req.params.commentId)).limit(1);
  if (!result) {
    return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Comment not found' } });
  }
  res.json({ success: true, data: { ...result.comment, author: result.author } });
}));

// PATCH /comments/:commentId
router.patch('/:commentId', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;

  const data = updateCommentSchema.parse(req.body);

  const [comment] = await db.select().from(schema.comments).where(and(eq(schema.comments.id, req.params.commentId), eq(schema.comments.authorId, userId!))).limit(1);
  if (!comment) {
    return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Comment not found or not authorized' } });
  }

  await db.update(schema.comments).set({ body: data.body, updatedAt: Date.now() }).where(eq(schema.comments.id, comment.id));
  const [updated] = await db.select().from(schema.comments).where(eq(schema.comments.id, comment.id)).limit(1);

  res.json({ success: true, data: updated });
}));

// DELETE /comments/:commentId
router.delete('/:commentId', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id, isStaff: schema.users.isStaff }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;
  const isStaff = currentUser[0]?.isStaff;

  const [comment] = await db.select().from(schema.comments).where(eq(schema.comments.id, req.params.commentId)).limit(1);
  if (!comment) {
    return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Comment not found' } });
  }

  if (comment.authorId !== userId && !isStaff) {
    return res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'Not authorized' } });
  }

  await db.delete(schema.comments).where(eq(schema.comments.id, comment.id));

  res.json({ success: true, data: { deleted: true } });
}));

// POST /comments/:commentId/like
router.post('/:commentId/like', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;

  const [comment] = await db.select().from(schema.comments).where(eq(schema.comments.id, req.params.commentId)).limit(1);
  if (!comment) {
    return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Comment not found' } });
  }

  const [existing] = await db.select().from(schema.commentLikes).where(and(eq(schema.commentLikes.commentId, comment.id), eq(schema.commentLikes.userId, userId!))).limit(1);
  if (existing) {
    return res.status(409).json({ success: false, error: { code: 'CONFLICT', message: 'Already liked' } });
  }

  await db.insert(schema.commentLikes).values({ id: randomUUID(), commentId: comment.id, userId: userId!, createdAt: Date.now() });
  const [count] = await db.select({ count: count() }).from(schema.commentLikes).where(eq(schema.commentLikes.commentId, comment.id));

  // Notify comment author
  if (comment.authorId !== userId) {
    await createNotification(db, {
      userId: comment.authorId,
      type: 'comment_like',
      actorId: userId,
      targetId: comment.id,
      body: 'liked your comment',
      dedupeKey: `comment_like:${comment.id}:${userId}`,
    });
  }

  res.json({ success: true, data: { liked: true, likeCount: count.count } });
}));

// POST /comments/:commentId/unlike
router.post('/:commentId/unlike', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;

  await db.delete(schema.commentLikes).where(and(eq(schema.commentLikes.commentId, req.params.commentId), eq(schema.commentLikes.userId, userId!)));
  const [count] = await db.select({ count: count() }).from(schema.commentLikes).where(eq(schema.commentLikes.commentId, req.params.commentId));

  res.json({ success: true, data: { liked: false, likeCount: count.count } });
}));

// GET /comments/:commentId/replies
router.get('/:commentId/replies', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const cursor = req.query.cursor ? BigInt(req.query.cursor as string) : null;
  const limit = Math.min(Number(req.query.limit) || 20, 50);

  let where = and(eq(schema.comments.replyTo, req.params.commentId), cursor ? sql`${schema.comments.createdAt} < ${cursor}` : undefined);

  const replies = await db.select({ comment: schema.comments, author: schema.users }).from(schema.comments).innerJoin(schema.users, eq(schema.comments.authorId, schema.users.id)).where(where).orderBy(desc(schema.comments.createdAt)).limit(limit + 1);

  const hasMore = replies.length > limit;
  if (hasMore) replies.pop();

  const nextCursor = replies.length > 0 ? replies[replies.length - 1].comment.createdAt : null;

  res.json({ success: true, data: replies.map(({ comment, author }) => ({ ...comment, author })), meta: { pagination: { cursor: nextCursor?.toString(), limit, hasMore, hasPrev: !!cursor } } });
}));

export { router as commentRoutes };
