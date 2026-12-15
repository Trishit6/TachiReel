/**
 * Notifications routes.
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

const markReadSchema = z.object({
  notificationIds: z.array(z.string()).optional(),
  readAll: z.boolean().optional(),
});

// GET /notifications - List notifications (handled in user routes, but keeping for API completeness)
router.get('/', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;

  const cursor = req.query.cursor ? BigInt(req.query.cursor as string) : null;
  const limit = Math.min(Number(req.query.limit) || 20, 50);
  const unreadOnly = req.query.unreadOnly === 'true';

  let where = and(
    eq(schema.notifications.userId, userId!),
    unreadOnly ? eq(schema.notifications.read, false) : undefined,
    cursor ? sql`${schema.notifications.createdAt} < ${cursor}` : undefined
  );

  const notifications = await db
    .select({ notification: schema.notifications, actor: schema.users })
    .from(schema.notifications)
    .leftJoin(schema.users, eq(schema.notifications.actorId, schema.users.id))
    .where(where)
    .orderBy(desc(schema.notifications.createdAt))
    .limit(limit + 1);

  const hasMore = notifications.length > limit;
  if (hasMore) notifications.pop();

  const nextCursor = notifications.length > 0 ? notifications[notifications.length - 1].notification.createdAt : null;

  res.json({
    success: true,
    data: notifications.map(({ notification, actor }) => ({
      ...notification,
      actor: actor
        ? { id: actor.id, username: actor.username, displayName: actor.displayName, avatarUrl: actor.avatarUrl }
        : null,
    })),
    meta: { pagination: { cursor: nextCursor?.toString(), limit, hasMore, hasPrev: !!cursor } },
  });
}));

// POST /notifications/read - Mark notifications as read
router.post('/read', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;

  const data = markReadSchema.parse(req.body);
  const { notificationIds, readAll } = data;

  if (readAll) {
    await db.update(schema.notifications).set({ read: true }).where(eq(schema.notifications.userId, userId!));
    return res.json({ success: true, data: { readCount: 'all' } });
  }

  if (notificationIds?.length) {
    await db.update(schema.notifications)
      .set({ read: true })
      .where(and(eq(schema.notifications.userId, userId!), sql`${schema.notifications.id} IN (${notificationIds.map(() => '?').join(',')})`, ...notificationIds));
    return res.json({ success: true, data: { readCount: notificationIds.length } });
  }

  res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Provide notificationIds or readAll' } });
}));

// POST /notifications/delete - Delete notifications for the current user
router.post('/delete', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;

  const ids = Array.isArray(req.body?.notificationIds) ? req.body.notificationIds.filter((id: unknown) => typeof id === 'string') : [];
  if (ids.length === 0) {
    return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Provide notificationIds' } });
  }

  await db.delete(schema.notifications).where(and(
    eq(schema.notifications.userId, userId!),
    inArray(schema.notifications.id, ids),
  ));

  res.json({ success: true, data: { deletedCount: ids.length } });
}));

// POST /notifications/read-all - Mark all as read
router.post('/read-all', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;

  await db.update(schema.notifications).set({ read: true }).where(eq(schema.notifications.userId, userId!));

  res.json({ success: true, data: { readCount: 'all' } });
}));

// Internal helper to create notification (used by other routes)
export async function createNotification(db: any, params: {
  userId: string;
  type: string;
  body?: string;
  actorId?: string;
  targetId?: string;
  dedupeKey?: string;
}) {
  const { userId, type, body, actorId, targetId, dedupeKey } = params;

  // Check dedupe
  if (dedupeKey) {
    const [existing] = await db.select().from(schema.notifications).where(and(eq(schema.notifications.userId, userId), eq(schema.notifications.dedupeKey, dedupeKey))).limit(1);
    if (existing) {
      return existing; // Already exists
    }
  }

  const createdAt = Date.now();
  const notification = {
    id: randomUUID(),
    userId,
    type,
    body: body ?? null,
    actorId: actorId ?? null,
    targetId: targetId ?? null,
    read: false,
    dedupeKey: dedupeKey ?? null,
    createdAt,
  };
  // MariaDB / drizzle does not support `.returning()`, so the row is built from
  // the values that were just written.
  await db.insert(schema.notifications).values(notification);

  // Emit via socket
  io.to(`user:${userId}`).emit('notification:new', notification);

  return notification;
}

export { router as notificationRoutes };
