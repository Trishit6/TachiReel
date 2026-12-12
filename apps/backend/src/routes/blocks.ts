/**
 * Blocks routes.
 */

import { Router } from 'express';
import { asyncHandler } from '../middleware/error';
import type { AuthenticatedRequest } from '../types';
import { eq, and, or, sql } from 'drizzle-orm';
import { randomUUID } from 'crypto';
import * as schema from '@tachireel/shared/db';
import { io } from '../index';

const router = Router();

// GET /blocks - List blocked users
router.get('/', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;

  const blocks = await db
    .select({ block: schema.blocks, blockedUser: schema.users })
    .from(schema.blocks)
    .innerJoin(schema.users, eq(schema.blocks.blockedId, schema.users.id))
    .where(eq(schema.blocks.blockerId, userId!))
    .orderBy(schema.blocks.createdAt);

  res.json({ success: true, data: blocks.map(({ block, blockedUser }) => ({ ...block, blockedUser })) });
}));

// POST /blocks - Block user
router.post('/', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const blockerId = currentUser[0]?.id;
  const blockedId = req.body.userId;

  if (!blockedId || blockerId === blockedId) {
    return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Cannot block yourself' } });
  }

  // Remove any existing follows
  await db.delete(schema.follows).where(or(
    and(eq(schema.follows.followerId, blockerId!), eq(schema.follows.followedId, blockedId)),
    and(eq(schema.follows.followerId, blockedId), eq(schema.follows.followedId, blockerId!))
  ));

  // Add block
  await db.insert(schema.blocks).values({
    id: randomUUID(),
    blockerId: blockerId!,
    blockedId,
    createdAt: Date.now(),
  }).onDuplicateKeyUpdate({ set: { createdAt: Date.now() } });

  res.json({ success: true, data: { blocked: true } });
}));

// DELETE /blocks/:userId - Unblock user
router.delete('/:userId', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const blockerId = currentUser[0]?.id;
  const blockedId = req.params.userId;

  await db.delete(schema.blocks).where(and(eq(schema.blocks.blockerId, blockerId!), eq(schema.blocks.blockedId, blockedId)));

  res.json({ success: true, data: { unblocked: true } });
}));

export { router as blockRoutes };
