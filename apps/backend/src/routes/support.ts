/**
 * Support routes - tickets, articles.
 */

import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../middleware/error';
import type { AuthenticatedRequest } from '../types';
import { eq, desc, and, or, inArray, count, sql } from 'drizzle-orm';
import { randomUUID } from 'crypto';
import * as schema from '@tachireel/shared/db';
import { io } from '../index';
import { storeUpload, deleteFile, getMaxSizeForBucket, isAllowedMimeType, MediaBucket } from '../services/storage';
import { createNotification } from './notifications';

const router = Router();

const createTicketSchema = z.object({
  subject: z.string().min(5).max(200),
  category: z.string().max(50).optional(),
  body: z.string().min(10).max(5000),
});

const addMessageSchema = z.object({
  body: z.string().min(1).max(5000),
  isInternal: z.boolean().optional(),
});

// GET /support/tickets - List user's tickets
router.get('/tickets', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id, isStaff: schema.users.isStaff }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;
  const isStaff = currentUser[0]?.isStaff;

  const cursor = req.query.cursor ? BigInt(req.query.cursor as string) : null;
  const limit = Math.min(Number(req.query.limit) || 20, 50);
  const status = req.query.status as string;

  let where = isStaff ? undefined : eq(schema.supportTickets.userId, userId!);
  if (status) where = and(where, eq(schema.supportTickets.status, status));
  if (cursor) where = and(where, sql`${schema.supportTickets.createdAt} < ${cursor}`);

  const tickets = await db.select().from(schema.supportTickets).where(where).orderBy(desc(schema.supportTickets.createdAt)).limit(limit + 1);

  const hasMore = tickets.length > limit;
  if (hasMore) tickets.pop();

  const nextCursor = tickets.length > 0 ? tickets[tickets.length - 1].createdAt : null;

  res.json({ success: true, data: tickets, meta: { pagination: { cursor: nextCursor?.toString(), limit, hasMore, hasPrev: !!cursor } } });
}));

// POST /support/tickets - Create ticket
router.post('/tickets', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;

  const data = createTicketSchema.parse(req.body);

  const ticketId = randomUUID();
  await db.insert(schema.supportTickets).values({
    id: ticketId,
    userId: userId!,
    subject: data.subject,
    category: data.category,
    status: 'open',
    priority: 'normal',
    createdAt: Date.now(),
    updatedAt: Date.now(),
  });
  const [ticket] = await db.select().from(schema.supportTickets).where(eq(schema.supportTickets.id, ticketId)).limit(1);

  // Add initial message
  await db.insert(schema.supportTicketMessages).values({
    id: randomUUID(),
    ticketId: ticket.id,
    authorId: userId!,
    authorRole: 'user',
    body: data.body,
    isInternal: false,
    createdAt: Date.now(),
  });

  // Notify admins
  const admins = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.isStaff, true));
  for (const admin of admins) {
    io.to(`user:${admin.id}`).emit('support:new-ticket', { ticket });
  }

  res.status(201).json({ success: true, data: ticket });
}));

// GET /support/tickets/:ticketId
router.get('/tickets/:ticketId', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id, isStaff: schema.users.isStaff }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;
  const isStaff = currentUser[0]?.isStaff;

  let where = and(eq(schema.supportTickets.id, req.params.ticketId), isStaff ? undefined : eq(schema.supportTickets.userId, userId!));

  const [ticket] = await db.select().from(schema.supportTickets).where(where).limit(1);
  if (!ticket) {
    return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Ticket not found' } });
  }

  // Get messages
  const messages = await db
    .select({ message: schema.supportTicketMessages, author: schema.users })
    .from(schema.supportTicketMessages)
    .innerJoin(schema.users, eq(schema.supportTicketMessages.authorId, schema.users.id))
    .where(eq(schema.supportTicketMessages.ticketId, ticket.id))
    .orderBy(schema.supportTicketMessages.createdAt);

  // Get attachments
  const attachments = await db.select().from(schema.supportTicketAttachments).where(eq(schema.supportTicketAttachments.ticketId, ticket.id));

  res.json({ success: true, data: { ...ticket, messages: messages.map(({ message, author }) => ({ ...message, author })), attachments } });
}));

// PATCH /support/tickets/:ticketId - Update ticket (staff only for status)
router.patch('/tickets/:ticketId', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id, isStaff: schema.users.isStaff }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;
  const isStaff = currentUser[0]?.isStaff;

  const [ticket] = await db.select().from(schema.supportTickets).where(eq(schema.supportTickets.id, req.params.ticketId)).limit(1);
  if (!ticket) {
    return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Ticket not found' } });
  }

  if (!isStaff && ticket.userId !== userId) {
    return res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'Not authorized' } });
  }

  const { status, priority, assignedTo } = req.body;
  const updateData: Record<string, unknown> = { updatedAt: Date.now() };

  if (isStaff) {
    if (status) updateData.status = status;
    if (status === 'resolved') updateData.resolvedAt = Date.now();
    if (priority) updateData.priority = priority;
    if (assignedTo) updateData.assignedTo = assignedTo;
  }

  await db.update(schema.supportTickets).set(updateData).where(eq(schema.supportTickets.id, ticket.id));
  const [updated] = await db.select().from(schema.supportTickets).where(eq(schema.supportTickets.id, ticket.id)).limit(1);

  res.json({ success: true, data: updated });
}));

// POST /support/tickets/:ticketId/messages - Add message
router.post('/tickets/:ticketId/messages', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id, isStaff: schema.users.isStaff }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;
  const isStaff = currentUser[0]?.isStaff;

  const [ticket] = await db.select().from(schema.supportTickets).where(eq(schema.supportTickets.id, req.params.ticketId)).limit(1);
  if (!ticket) {
    return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Ticket not found' } });
  }

  if (!isStaff && ticket.userId !== userId) {
    return res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'Not authorized' } });
  }

  const data = addMessageSchema.parse(req.body);

  const messageId = randomUUID();
  await db.insert(schema.supportTicketMessages).values({
    id: messageId,
    ticketId: ticket.id,
    authorId: userId!,
    authorRole: isStaff ? 'admin' : 'user',
    body: data.body,
    isInternal: isStaff ? data.isInternal : false,
    createdAt: Date.now(),
  });
  const [message] = await db.select().from(schema.supportTicketMessages).where(eq(schema.supportTicketMessages.id, messageId)).limit(1);

  // Notify other party
  const recipientId = isStaff ? ticket.userId : (await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.isStaff, true)).limit(1))[0]?.id;
  if (recipientId) {
    io.to(`user:${recipientId}`).emit('support:new-message', { ticketId: ticket.id, message });
  }

  // Update ticket timestamp
  await db.update(schema.supportTickets).set({ updatedAt: Date.now() }).where(eq(schema.supportTickets.id, ticket.id));

  const [author] = await db.select({ id: schema.users.id, username: schema.users.username, displayName: schema.users.displayName, avatarUrl: schema.users.avatarUrl }).from(schema.users).where(eq(schema.users.id, userId!)).limit(1);

  res.status(201).json({ success: true, data: { ...message, author } });
}));

// POST /support/tickets/:ticketId/attachments - Upload attachment
router.post('/tickets/:ticketId/attachments', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;

  const [ticket] = await db.select().from(schema.supportTickets).where(eq(schema.supportTickets.id, req.params.ticketId)).limit(1);
  if (!ticket) {
    return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Ticket not found' } });
  }

  if (ticket.userId !== userId) {
    return res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'Not authorized' } });
  }

  // Parse multipart
  const busboy = (await import('busboy')).default;
  const bb = busboy({ headers: req.headers, limits: { fileSize: getMaxSizeForBucket('support-attachments') } });

  return new Promise((resolve, reject) => {
    let fileBuffer: Buffer | null = null;
    let mimeType = '';
    let fileName = '';

    bb.on('file', (name, file, info) => {
      mimeType = info.mimeType;
      fileName = info.filename;
      const chunks: Buffer[] = [];
      file.on('data', (chunk) => chunks.push(chunk));
      file.on('end', () => { fileBuffer = Buffer.concat(chunks); });
    });

    bb.on('finish', async () => {
      if (!fileBuffer) {
        res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'No file uploaded' } });
        resolve();
        return;
      }

      if (!isAllowedMimeType('support-attachments', mimeType)) {
        res.status(400).json({ success: false, error: { code: 'INVALID_TYPE', message: 'File type not allowed' } });
        resolve();
        return;
      }

      try {
        const stored = await storeUpload(fileBuffer, { bucket: 'support-attachments', userId: userId!, mimeType });

        const attachmentId = randomUUID();
        await db.insert(schema.supportTicketAttachments).values({
          id: attachmentId,
          ticketId: ticket.id,
          messageId: null,
          storageId: stored.objectKey,
          name: fileName,
          contentType: mimeType,
          size: stored.size,
          createdAt: Date.now(),
        });
        const [attachment] = await db.select().from(schema.supportTicketAttachments).where(eq(schema.supportTicketAttachments.id, attachmentId)).limit(1);

        res.status(201).json({ success: true, data: attachment });
      } catch (error) {
        console.error('Attachment upload failed:', error);
        res.status(500).json({ success: false, error: { code: 'UPLOAD_FAILED', message: 'Failed to upload attachment' } });
      }
      resolve();
    });

    bb.on('error', reject);
    req.pipe(bb);
  });
}));

// GET /support/articles - List help articles
router.get('/articles', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const category = req.query.category as string;
  const published = req.query.published !== 'false';

  let where = published ? eq(schema.helpArticles.published, true) : undefined;
  if (category) where = and(where, eq(schema.helpArticles.category, category));

  const articles = await db.select().from(schema.helpArticles).where(where).orderBy(schema.helpArticles.title);

  res.json({ success: true, data: articles });
}));

// GET /support/articles/:slug
router.get('/articles/:slug', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const [article] = await db.select().from(schema.helpArticles).where(and(eq(schema.helpArticles.slug, req.params.slug), eq(schema.helpArticles.published, true))).limit(1);
  if (!article) {
    return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Article not found' } });
  }
  res.json({ success: true, data: article });
}));

// GET /support/articles/categories
router.get('/articles/categories', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const categories = await db.selectDistinct({ category: schema.helpArticles.category }).from(schema.helpArticles).where(eq(schema.helpArticles.published, true));
  res.json({ success: true, data: categories.map(c => c.category).filter(Boolean) });
}));

export { router as supportRoutes };
