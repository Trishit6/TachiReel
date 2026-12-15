/**
 * Admin routes.
 */

import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../middleware/error';
import { requireStaff, requireAdmin, type AuthenticatedRequest } from '../middleware/auth';
import { eq, desc, and, or, inArray, count, sql, like } from 'drizzle-orm';
import { randomUUID } from 'crypto';
import * as schema from '@tachireel/shared/db';
import { io } from '../index';
import { createNotification } from './notifications';

const router = Router();

// Apply staff middleware to all admin routes
router.use(requireStaff);

// GET /admin/stats - Dashboard stats
router.get('/stats', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;

  const [userCount] = await db.select({ count: count() }).from(schema.users);
  const [postCount] = await db.select({ count: count() }).from(schema.posts);
  const [reportCount] = await db.select({ count: count() }).from(schema.reports);
  const [ticketCount] = await db.select({ count: count() }).from(schema.supportTickets);

  const dayAgo = Date.now() - 24 * 60 * 60 * 1000;
  const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;

  const [active24h] = await db.select({ count: count() }).from(schema.users).where(sql`${schema.users.lastSeenAt} > ${dayAgo}`);
  const [active7d] = await db.select({ count: count() }).from(schema.users).where(sql`${schema.users.lastSeenAt} > ${weekAgo}`);

  res.json({
    success: true,
    data: {
      userCount: userCount.count,
      postCount: postCount.count,
      reportCount: reportCount.count,
      ticketCount: ticketCount.count,
      activeUsers24h: active24h.count,
      activeUsers7d: active7d.count,
    },
  });
}));

// GET /admin/users - List users
router.get('/users', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const page = Math.max(Number(req.query.page) || 1, 1);
  const limit = Math.min(Number(req.query.limit) || 20, 100);
  const search = req.query.search as string;
  const status = req.query.status as string;
  const isStaff = req.query.isStaff === 'true';

  let where = undefined;
  if (search) where = and(where, or(like(schema.users.username, `%${search}%`), like(schema.users.displayName, `%${search}%`), like(schema.users.email, `%${search}%`)));
  if (status) where = and(where, eq(schema.users.accountStatus, status));
  if (isStaff) where = and(where, eq(schema.users.isStaff, true));

  const offset = (page - 1) * limit;

  const users = await db.select().from(schema.users).where(where).orderBy(desc(schema.users.createdAt)).limit(limit).offset(offset);
  const [total] = await db.select({ count: count() }).from(schema.users).where(where);

  // Get note counts
  const userIds = users.map(u => u.id);
  const noteCounts = userIds.length > 0 ? await db.select({ userId: schema.adminNotes.userId, count: count() }).from(schema.adminNotes).where(inArray(schema.adminNotes.userId, userIds)).groupBy(schema.adminNotes.userId) : [];
  const noteCountMap = Object.fromEntries(noteCounts.map(nc => [nc.userId, nc.count]));

  res.json({
    success: true,
    data: users.map(u => ({ ...u, noteCount: noteCountMap[u.id] || 0 })),
    meta: { pagination: { page, limit, total: total.count, totalPages: Math.ceil(total.count / limit), hasNext: page * limit < total.count, hasPrev: page > 1 } },
  });
}));

// GET /admin/users/:userId
router.get('/users/:userId', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const [user] = await db.select().from(schema.users).where(eq(schema.users.id, req.params.userId)).limit(1);
  if (!user) {
    return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'User not found' } });
  }

  const notes = await db.select({ note: schema.adminNotes, author: schema.users }).from(schema.adminNotes).innerJoin(schema.users, eq(schema.adminNotes.authorId, schema.users.id)).where(eq(schema.adminNotes.userId, user.id)).orderBy(desc(schema.adminNotes.createdAt));

  res.json({ success: true, data: { ...user, notes: notes.map(({ note, author }) => ({ ...note, author })) } });
}));

// PATCH /admin/users/:userId - Update user (staff)
router.patch('/users/:userId', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  requireAdmin(req, res, () => {}); // Check admin for sensitive changes

  const { accountStatus, isStaff, adminRole } = req.body;
  const updateData: Record<string, unknown> = { updatedAt: Date.now() };

  if (accountStatus) updateData.accountStatus = accountStatus;
  if (isStaff !== undefined) updateData.isStaff = isStaff;
  if (adminRole !== undefined) updateData.adminRole = adminRole;

  await db.update(schema.users).set(updateData).where(eq(schema.users.id, req.params.userId));
  const [updated] = await db.select().from(schema.users).where(eq(schema.users.id, req.params.userId)).limit(1);

  if (!updated) {
    return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'User not found' } });
  }

  res.json({ success: true, data: updated });
}));

// POST /admin/users/:userId/suspend
router.post('/users/:userId/suspend', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  requireAdmin(req, res, () => {});

  const { reason } = req.body;
  await db.update(schema.users).set({ accountStatus: 'suspended', updatedAt: Date.now() }).where(eq(schema.users.id, req.params.userId));

  await createNotification(db, {
    userId: req.params.userId,
    type: 'account_suspended',
    body: reason || 'Your account has been suspended',
    actorId: req.auth!.userId,
    dedupeKey: `suspend:${req.params.userId}`,
  });

  res.json({ success: true, data: { suspended: true } });
}));

// POST /admin/users/:userId/ban
router.post('/users/:userId/ban', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  requireAdmin(req, res, () => {});

  const { reason } = req.body;
  await db.update(schema.users).set({ accountStatus: 'banned', updatedAt: Date.now() }).where(eq(schema.users.id, req.params.userId));

  await createNotification(db, {
    userId: req.params.userId,
    type: 'account_banned',
    body: reason || 'Your account has been banned',
    actorId: req.auth!.userId,
    dedupeKey: `ban:${req.params.userId}`,
  });

  res.json({ success: true, data: { banned: true } });
}));

// POST /admin/users/:userId/make-staff
router.post('/users/:userId/make-staff', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  requireAdmin(req, res, () => {});

  const { adminRole } = req.body;
  await db.update(schema.users).set({ isStaff: true, adminRole: adminRole || 'moderator', updatedAt: Date.now() }).where(eq(schema.users.id, req.params.userId));

  res.json({ success: true, data: { madeStaff: true } });
}));

// GET /admin/users/:userId/notes
router.get('/users/:userId/notes', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const page = Math.max(Number(req.query.page) || 1, 1);
  const limit = Math.min(Number(req.query.limit) || 20, 50);
  const offset = (page - 1) * limit;

  const notes = await db.select({ note: schema.adminNotes, author: schema.users }).from(schema.adminNotes).innerJoin(schema.users, eq(schema.adminNotes.authorId, schema.users.id)).where(eq(schema.adminNotes.userId, req.params.userId)).orderBy(desc(schema.adminNotes.createdAt)).limit(limit).offset(offset);
  const [total] = await db.select({ count: count() }).from(schema.adminNotes).where(eq(schema.adminNotes.userId, req.params.userId));

  res.json({ success: true, data: notes.map(({ note, author }) => ({ ...note, author })), meta: { pagination: { page, limit, total: total.count, totalPages: Math.ceil(total.count / limit), hasNext: page * limit < total.count, hasPrev: page > 1 } } });
}));

// POST /admin/users/:userId/notes
router.post('/users/:userId/notes', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const { body } = req.body;

  const noteId = randomUUID();
  await db.insert(schema.adminNotes).values({
    id: noteId,
    userId: req.params.userId,
    authorId: req.auth!.userId,
    body,
    createdAt: Date.now(),
  });
  const [note] = await db.select().from(schema.adminNotes).where(eq(schema.adminNotes.id, noteId)).limit(1);

  const [author] = await db.select({ id: schema.users.id, username: schema.users.username, displayName: schema.users.displayName, avatarUrl: schema.users.avatarUrl }).from(schema.users).where(eq(schema.users.id, req.auth!.userId)).limit(1);

  res.status(201).json({ success: true, data: { ...note, author } });
}));

// GET /admin/posts - List posts for moderation
router.get('/posts', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const page = Math.max(Number(req.query.page) || 1, 1);
  const limit = Math.min(Number(req.query.limit) || 20, 100);
  const status = req.query.status as string;
  const authorId = req.query.authorId as string;
  const offset = (page - 1) * limit;

  let where = undefined;
  if (status) where = and(where, eq(schema.posts.sensitiveReviewStatus, status));
  if (authorId) where = and(where, eq(schema.posts.authorId, authorId));

  const posts = await db.select({ post: schema.posts, author: schema.users }).from(schema.posts).innerJoin(schema.users, eq(schema.posts.authorId, schema.users.id)).where(where).orderBy(desc(schema.posts.createdAt)).limit(limit).offset(offset);
  const [total] = await db.select({ count: count() }).from(schema.posts).where(where);

  res.json({ success: true, data: posts.map(({ post, author }) => ({ ...post, author })), meta: { pagination: { page, limit, total: total.count, totalPages: Math.ceil(total.count / limit), hasNext: page * limit < total.count, hasPrev: page > 1 } } });
}));

// GET /admin/posts/:postId
router.get('/posts/:postId', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const [result] = await db.select({ post: schema.posts, author: schema.users }).from(schema.posts).innerJoin(schema.users, eq(schema.posts.authorId, schema.users.id)).where(eq(schema.posts.id, req.params.postId)).limit(1);
  if (!result) {
    return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Post not found' } });
  }
  res.json({ success: true, data: { ...result.post, author: result.author } });
}));

// POST /admin/posts/:postId/flag
router.post('/posts/:postId/flag', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const { reason } = req.body;

  await db.update(schema.posts).set({ sensitiveReviewStatus: 'flagged', updatedAt: Date.now() }).where(eq(schema.posts.id, req.params.postId));

  // Notify author
  const [post] = await db.select({ authorId: schema.posts.authorId }).from(schema.posts).where(eq(schema.posts.id, req.params.postId)).limit(1);
  if (post) {
    await createNotification(db, {
      userId: post.authorId,
      type: 'post_flagged',
      body: reason || 'Your post has been flagged for review',
      actorId: req.auth!.userId,
      targetId: req.params.postId,
      dedupeKey: `flag:${req.params.postId}`,
    });
  }

  res.json({ success: true, data: { flagged: true } });
}));

// POST /admin/posts/:postId/unflag
router.post('/posts/:postId/unflag', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  await db.update(schema.posts).set({ sensitiveReviewStatus: 'safe', updatedAt: Date.now() }).where(eq(schema.posts.id, req.params.postId));
  res.json({ success: true, data: { unflagged: true } });
}));

// DELETE /admin/posts/:postId
router.delete('/posts/:postId', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  await db.delete(schema.posts).where(eq(schema.posts.id, req.params.postId));
  res.json({ success: true, data: { deleted: true } });
}));

// GET /admin/reports - List reports
router.get('/reports', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const page = Math.max(Number(req.query.page) || 1, 1);
  const limit = Math.min(Number(req.query.limit) || 20, 100);
  const status = req.query.status as string;
  const offset = (page - 1) * limit;

  let where = undefined;
  if (status) where = and(where, eq(schema.reports.status, status));

  const reports = await db.select({ report: schema.reports, reporter: schema.users }).from(schema.reports).innerJoin(schema.users, eq(schema.reports.reporterId, schema.users.id)).where(where).orderBy(desc(schema.reports.createdAt)).limit(limit).offset(offset);
  const [total] = await db.select({ count: count() }).from(schema.reports).where(where);

  res.json({ success: true, data: reports.map(({ report, reporter }) => ({ ...report, reporter })), meta: { pagination: { page, limit, total: total.count, totalPages: Math.ceil(total.count / limit), hasNext: page * limit < total.count, hasPrev: page > 1 } } });
}));

// GET /admin/reports/:reportId
router.get('/reports/:reportId', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const [report] = await db.select().from(schema.reports).where(eq(schema.reports.id, req.params.reportId)).limit(1);
  if (!report) {
    return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Report not found' } });
  }
  res.json({ success: true, data: report });
}));

// PATCH /admin/reports/:reportId
router.patch('/reports/:reportId', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const { status, priority, assignedTo } = req.body;
  const updateData: Record<string, unknown> = { updatedAt: Date.now() };
  if (status) updateData.status = status;
  if (priority) updateData.priority = priority;
  if (assignedTo) updateData.assignedTo = assignedTo;

  await db.update(schema.reports).set(updateData).where(eq(schema.reports.id, req.params.reportId));
  const [updated] = await db.select().from(schema.reports).where(eq(schema.reports.id, req.params.reportId)).limit(1);
  if (!updated) {
    return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Report not found' } });
  }
  res.json({ success: true, data: updated });
}));

// POST /admin/reports/:reportId/assign
router.post('/reports/:reportId/assign', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const { assignedTo } = req.body;

  await db.update(schema.reports).set({ assignedTo, updatedAt: Date.now() }).where(eq(schema.reports.id, req.params.reportId));
  const [updated] = await db.select().from(schema.reports).where(eq(schema.reports.id, req.params.reportId)).limit(1);
  if (!updated) {
    return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Report not found' } });
  }
  res.json({ success: true, data: updated });
}));

// GET /admin/support/tickets - List all support tickets
router.get('/support/tickets', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const page = Math.max(Number(req.query.page) || 1, 1);
  const limit = Math.min(Number(req.query.limit) || 20, 100);
  const status = req.query.status as string;
  const offset = (page - 1) * limit;

  let where = undefined;
  if (status) where = and(where, eq(schema.supportTickets.status, status));

  const tickets = await db.select().from(schema.supportTickets).where(where).orderBy(desc(schema.supportTickets.createdAt)).limit(limit).offset(offset);
  const [total] = await db.select({ count: count() }).from(schema.supportTickets).where(where);

  res.json({ success: true, data: tickets, meta: { pagination: { page, limit, total: total.count, totalPages: Math.ceil(total.count / limit), hasNext: page * limit < total.count, hasPrev: page > 1 } } });
}));

// GET /admin/support/tickets/:ticketId
router.get('/support/tickets/:ticketId', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const [ticket] = await db.select().from(schema.supportTickets).where(eq(schema.supportTickets.id, req.params.ticketId)).limit(1);
  if (!ticket) {
    return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Ticket not found' } });
  }

  const messages = await db.select({ message: schema.supportTicketMessages, author: schema.users }).from(schema.supportTicketMessages).innerJoin(schema.users, eq(schema.supportTicketMessages.authorId, schema.users.id)).where(eq(schema.supportTicketMessages.ticketId, ticket.id)).orderBy(schema.supportTicketMessages.createdAt);

  res.json({ success: true, data: { ...ticket, messages: messages.map(({ message, author }) => ({ ...message, author })) } });
}));

// PATCH /admin/support/tickets/:ticketId
router.patch('/support/tickets/:ticketId', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const { status, assignedTo, priority } = req.body;
  const updateData: Record<string, unknown> = { updatedAt: Date.now() };
  if (status) updateData.status = status;
  if (status === 'resolved') updateData.resolvedAt = Date.now();
  if (assignedTo) updateData.assignedTo = assignedTo;
  if (priority) updateData.priority = priority;

  await db.update(schema.supportTickets).set(updateData).where(eq(schema.supportTickets.id, req.params.ticketId));
  const [updated] = await db.select().from(schema.supportTickets).where(eq(schema.supportTickets.id, req.params.ticketId)).limit(1);
  if (!updated) {
    return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Ticket not found' } });
  }
  res.json({ success: true, data: updated });
}));

// POST /admin/support/tickets/:ticketId/assign
router.post('/support/tickets/:ticketId/assign', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const { assignedTo } = req.body;

  await db.update(schema.supportTickets).set({ assignedTo, updatedAt: Date.now() }).where(eq(schema.supportTickets.id, req.params.ticketId));
  const [updated] = await db.select().from(schema.supportTickets).where(eq(schema.supportTickets.id, req.params.ticketId)).limit(1);
  if (!updated) {
    return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Ticket not found' } });
  }
  res.json({ success: true, data: updated });
}));

// GET /admin/analytics - Analytics data
router.get('/analytics', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  // Return basic analytics - extend as needed
  res.json({ success: true, data: { message: 'Analytics endpoint - implement custom queries' } });
}));

// GET /admin/audit-log
router.get('/audit-log', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const page = Math.max(Number(req.query.page) || 1, 1);
  const limit = Math.min(Number(req.query.limit) || 50, 200);
  const offset = (page - 1) * limit;

  const logs = await db.select().from(schema.auditLog).orderBy(desc(schema.auditLog.createdAt)).limit(limit).offset(offset);
  const [total] = await db.select({ count: count() }).from(schema.auditLog);

  res.json({ success: true, data: logs, meta: { pagination: { page, limit, total: total.count, totalPages: Math.ceil(total.count / limit), hasNext: page * limit < total.count, hasPrev: page > 1 } } });
}));

export { router as adminRoutes };
