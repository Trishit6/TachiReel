import express from 'express';
import { z } from 'zod';
import { db } from '../db/client';
import { support_tickets, support_categories, support_messages, users, profiles } from '../db/schema';
import { fail, ok, readJson, readQuery, type AppEnv } from '../http';
import { publish, publishToPermissionHolders } from '../services/events';
import { enqueueJob } from '../services/jobs';

// --- Express Router ---
const router = express.Router();

// --- Route: GET /api/support/tickets ---
router.get('/tickets', async (req, res) => {
  try {
    const userId = req.session?.userId;
    const query = readQuery(
      req,
      z.object({ status: z.string().optional(), q: z.string().max(100).optional() }).merge(readQuery(req, {}).constructor)
    );
    let whereClause = {};
    if (query.status) whereClause.status = query.status;
    if (query.q) {
      whereClause = {
        [db.or]: [
          db.sql`${support_tickets.title} ILIKE ${`%${query.q}%`}`,
          db.sql`${support_tickets.description} ILIKE ${`%${query.q}%`}`,
        ],
      };
    }
    const rows = await db.select({
      id: support_tickets.id,
      title: support_tickets.title,
      status: support_tickets.status,
      priority: support_tickets.priority,
      created_at: support_tickets.created_at,
      user_id: support_tickets.user_id,
    }).from(support_tickets).where(whereClause).orderBy(desc(support_tickets.created_at)).limit(query.limit).offset(query.offset);
    return ok({ items: rows.map((r: any) => ({ ...r, created_at: r.created_at.toISOString() })), page: { limit: query.limit, offset: query.offset, returned: rows.length, next_offset: rows.length === query.limit ? query.offset + query.limit : null } });
  } catch (error: any) {
    return res.status(error.status ?? 500).json(fail(error.code ?? 'INTERNAL_ERROR', error.message ?? 'Unknown error.', error.status ?? 500));
  }
});

// --- Route: POST /api/support/tickets ---
router.post('/tickets', async (req, res) => {
  try {
    const userId = req.session?.userId;
    const body = readJson(req, z.object({ title: z.string().min(3).max(200), description: z.string().min(3).max(2000), category: z.string().max(100) }));
    const inserted = await db.insert(support_tickets).values({ user_id: userId ?? '', title: body.title, description: body.description, category: body.category ?? 'general', status: 'open' }).returning({ id: support_tickets.id });
    await publish('support.ticket_created', { ticket_id: inserted[0].id, user_id: userId ?? '', title: body.title });
    return ok({ id: inserted[0].id }, 201);
  } catch (error: any) {
    return res.status(error.status ?? 500).json(fail(error.code ?? 'INTERNAL_ERROR', error.message ?? 'Unknown error.', error.status ?? 500));
  }
});

// --- Route: GET /api/support/tickets/:id ---
router.get('/tickets/:id', async (req, res) => {
  try {
    const id = uuid.parse(req.params.id);
    const rows = await db.select({
      id: support_tickets.id,
      title: support_tickets.title,
      status: support_tickets.status,
      priority: support_tickets.priority,
      created_at: support_tickets.created_at,
      updated_at: support_tickets.updated_at,
      user_id: support_tickets.user_id,
      resolution: support_tickets.resolution,
    }).from(support_tickets).where(eq(support_tickets.id, id)).limit(1);
    const row = rows[0];
    if (!row) throw createError(404, 'Ticket not found.');
    return ok({ ...row, created_at: row.created_at.toISOString(), updated_at: row.updated_at?.toISOString ?? null });
  } catch (error: any) {
    return res.status(error.status ?? 500).json(fail(error.code ?? 'INTERNAL_ERROR', error.message ?? 'Unknown error.', error.status ?? 500));
  }
});

// --- Route: POST /api/support/tickets/:id/messages ---
router.post('/tickets/:id/messages', async (req, res) => {
  try { const userId = req.session?.userId;
    const id = uuid.parse(req.params.id);
    const body = readJson(req, z.object({ body: z.string().min(1).max(2000) }));
    const inserted = await db.insert(support_messages).values({ ticket_id: id, user_id: userId ?? '', body: body.body, created_at: new Date() }).returning({ id: support_messages.id });
    await db.update(support_tickets).set({ updated_at: new Date() }).where(eq(support_tickets.id, id));
    await publish('support.message_created', { ticket_id: id, message_id: inserted[0].id, user_id: userId ?? '' });
    return ok({ id: inserted[0].id });
  } catch (error: any) {
    return res.status(error.status ?? 500).json(fail(error.code ?? 'INTERNAL_ERROR', error.message ?? 'Unknown error.', error.status ?? 500));
  }
});

// --- Route: GET /api/support/categories ---
router.get('/categories', async (req, res) => {
  try {
    const rows = await db.select({ id: support_categories.id, name: support_categories.name, description: support_categories.description }).from(support_categories).orderBy(support_categories.name);
    return ok({ items: rows.map((r: any) => ({ ...r })) });
  } catch (error: any) {
    return res.status(error.status ?? 500).json(fail(error.code ?? 'INTERNAL_ERROR', error.message ?? 'Unknown error.', error.status ?? 500));
  }
});

// --- Error handler ---
function createError(code: number, message: string) {
  const err = new Error(message);
  err.status = code;
  err.code = `ERROR_${code}`;
  return err;
}

export type { AppEnv };

export default router;