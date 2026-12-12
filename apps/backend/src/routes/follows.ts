/**
 * Follows routes - follow requests, accept/reject.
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

// GET /follows - List follows (followers/following handled in user routes)
// GET /follows/requests - List pending follow requests
router.get('/requests', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;

  const cursor = req.query.cursor ? BigInt(req.query.cursor as string) : null;
  const limit = Math.min(Number(req.query.limit) || 20, 50);

  let where = and(
    eq(schema.follows.followedId, userId!),
    eq(schema.follows.status, 'pending'),
    cursor ? sql`${schema.follows.createdAt} < ${cursor}` : undefined
  );

  const requests = await db
    .select({ follow: schema.follows, follower: schema.users })
    .from(schema.follows)
    .innerJoin(schema.users, eq(schema.follows.followerId, schema.users.id))
    .where(where)
    .orderBy(desc(schema.follows.createdAt))
    .limit(limit + 1);

  const hasMore = requests.length > limit;
  if (hasMore) requests.pop();

  const nextCursor = requests.length > 0 ? requests[requests.length - 1].follow.createdAt : null;

  res.json({
    success: true,
    data: requests.map(({ follow, follower }) => ({ ...follow, follower })),
    meta: { pagination: { cursor: nextCursor?.toString(), limit, hasMore, hasPrev: !!cursor } },
  });
}));

// POST /follows/requests/:requestId/accept - Accept follow request
router.post('/requests/:requestId/accept', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;

  const [request] = await db.select().from(schema.follows).where(and(eq(schema.follows.id, req.params.requestId), eq(schema.follows.followedId, userId!), eq(schema.follows.status, 'pending'))).limit(1);
  if (!request) {
    return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Follow request not found' } });
  }

  await db.update(schema.follows).set({ status: 'accepted', updatedAt: Date.now() }).where(eq(schema.follows.id, request.id));

  // Notify follower
  io.to(`user:${request.followerId}`).emit('follow:accepted', { followerId: request.followerId, followedId: request.followedId });
  io.to(`user:${userId}`).emit('follow:accepted', { followerId: request.followerId, followedId: request.followedId });

  // Create notification
  await createNotification(db, {
    userId: request.followerId,
    type: 'follow_accepted',
    actorId: userId,
    targetId: request.id,
    body: 'accepted your follow request',
    dedupeKey: `follow_accepted:${userId}:${request.followerId}`,
  });

  // Get updated count
  const [count] = await db.select({ count: count() }).from(schema.follows).where(and(eq(schema.follows.followedId, userId!), eq(schema.follows.status, 'accepted')));

  res.json({ success: true, data: { status: 'accepted', followerCount: count.count } });
}));

// POST /follows/requests/:requestId/reject - Reject follow request
router.post('/requests/:requestId/reject', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;

  await db.delete(schema.follows).where(and(eq(schema.follows.id, req.params.requestId), eq(schema.follows.followedId, userId!), eq(schema.follows.status, 'pending')));

  res.json({ success: true, data: { rejected: true } });
}));

// POST /follows/requests/:requestId/cancel - Cancel sent follow request
router.post('/requests/:requestId/cancel', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;

  await db.delete(schema.follows).where(and(eq(schema.follows.id, req.params.requestId), eq(schema.follows.followerId, userId!), eq(schema.follows.status, 'pending')));

  res.json({ success: true, data: { cancelled: true } });
}));

export { router as followRoutes };
