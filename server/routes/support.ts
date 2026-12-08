import { and, desc, eq, isNull } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { requireAuth } from '../auth';
import { db, pool } from '../db/client';
import { support_attachments, support_categories, support_messages, support_tickets } from '../db/schema';
import { fail, ok, pageInfo, paginationSchema, readJson, readQuery, type AppEnv } from '../http';
import { hasPermission, getAdminAccess } from '../rbac';
import { publish, publishToPermissionHolders } from '../services/events';
import { createSignedReadUrlMap } from '../services/storage';

const router = new Hono<AppEnv>();

const uuid = z.string().uuid();
const workflowStatuses = ['open', 'in_progress', 'waiting_for_user', 'escalated', 'resolved', 'closed'] as const;
type WorkflowStatus = (typeof workflowStatuses)[number];

const dbStatusFor: Record<WorkflowStatus, 'open' | 'pending' | 'resolved' | 'closed'> = {
  open: 'open',
  in_progress: 'pending',
  waiting_for_user: 'pending',
  escalated: 'pending',
  resolved: 'resolved',
  closed: 'closed',
};

async function isStaff(userId: string): Promise<boolean> {
  const access = await getAdminAccess(userId);
  return hasPermission(access, 'support.view') || hasPermission(access, 'tickets.view');
}

async function ticketForUser(ticketId: string, userId: string, staff: boolean) {
  const rows = await db
    .select({
      id: support_tickets.id,
      user_id: support_tickets.user_id,
      category_id: support_tickets.category_id,
      subject: support_tickets.subject,
      status: support_tickets.status,
      priority: support_tickets.priority,
      assigned_to: support_tickets.assigned_to,
      created_at: support_tickets.created_at,
      updated_at: support_tickets.updated_at,
      resolved_at: support_tickets.resolved_at,
      closed_at: support_tickets.closed_at,
    })
    .from(support_tickets)
    .where(eq(support_tickets.id, ticketId))
    .limit(1);
  const ticket = rows[0];
  if (!ticket || (!staff && ticket.user_id !== userId)) {
    throw fail('NOT_FOUND', 'Ticket not found.', 404);
  }
  return ticket;
}

async function workflowStatus(ticketId: string, fallback: string): Promise<WorkflowStatus> {
  const rows = await db
    .select({ body: support_messages.body })
    .from(support_messages)
    .where(eq(support_messages.ticket_id, ticketId))
    .orderBy(desc(support_messages.created_at));
  for (const row of rows) {
    if (row.body.startsWith('status_changed:')) {
      const candidate = row.body.slice('status_changed:'.length);
      const parsed = workflowStatuses.find((status) => status === candidate);
      if (parsed) return parsed;
    }
  }
  return workflowStatuses.find((status) => status === fallback) ?? 'open';
}

async function notifyTicketUpdate(ticketId: string, userId: string, type: string, data: unknown): Promise<void> {
  publish(userId, type, data);
  await publishToPermissionHolders('support.view', type, data);
  void ticketId;
}

router.get('/categories', async (c) => {
  const rows = await db
    .select({
      id: support_categories.id,
      slug: support_categories.slug,
      name: support_categories.name,
      description: support_categories.description,
    })
    .from(support_categories)
    .orderBy(support_categories.name);
  return c.json(ok(rows));
});

const articleSchema = z.object({
  id: z.string().uuid(),
  slug: z.string(),
  title: z.string(),
  body: z.string(),
  category_id: z.string().uuid().nullable(),
  published: z.boolean(),
  updated_at: z.coerce.date(),
});

router.get('/articles', async (c) => {
  const query = readQuery(c, paginationSchema.extend({ category_id: uuid.optional() }));
  const result = await pool.query<Record<string, unknown>>(
    `SELECT id, slug, title, body, category_id, published, updated_at
       FROM support_articles
      WHERE published = TRUE AND ($1::uuid IS NULL OR category_id = $1)
      ORDER BY updated_at DESC LIMIT $2 OFFSET $3`,
    [query.category_id ?? null, query.limit, query.offset],
  );
  const rows = result.rows.map((row) => articleSchema.parse(row));
  return c.json(
    ok({
      articles: rows.map((row) => ({ ...row, updated_at: row.updated_at.toISOString() })),
      page: pageInfo(query, rows.length),
    }),
  );
});

router.get('/articles/:slug', async (c) => {
  const result = await pool.query<Record<string, unknown>>(
    'SELECT id, slug, title, body, category_id, published, updated_at FROM support_articles WHERE slug = $1 AND published = TRUE LIMIT 1',
    [c.req.param('slug')],
  );
  const row = result.rows[0];
  if (!row) throw fail('NOT_FOUND', 'Article not found.', 404);
  const article = articleSchema.parse(row);
  return c.json(ok({ ...article, updated_at: article.updated_at.toISOString() }));
});

const faqSchema = z.object({
  id: z.string().uuid(),
  question: z.string(),
  answer: z.string(),
  category_id: z.string().uuid().nullable(),
  sort_order: z.number().int(),
  published: z.boolean(),
});

router.get('/faqs', async (c) => {
  const query = readQuery(c, paginationSchema.extend({ category_id: uuid.optional() }));
  const result = await pool.query<Record<string, unknown>>(
    `SELECT id, question, answer, category_id, sort_order, published
       FROM support_faqs
      WHERE published = TRUE AND ($1::uuid IS NULL OR category_id = $1)
      ORDER BY sort_order ASC LIMIT $2 OFFSET $3`,
    [query.category_id ?? null, query.limit, query.offset],
  );
  const rows = result.rows.map((row) => faqSchema.parse(row));
  return c.json(ok({ faqs: rows, page: pageInfo(query, rows.length) }));
});

router.post('/tickets', async (c) => {
  const user = await requireAuth(c);
  const body = await readJson(
    c,
    z.object({
      category_id: uuid.optional(),
      subject: z.string().min(3).max(200),
      message: z.string().min(1).max(8000),
    }),
  );
  if (body.category_id) {
    const category = await db
      .select({ id: support_categories.id })
      .from(support_categories)
      .where(eq(support_categories.id, body.category_id))
      .limit(1);
    if (!category[0]) throw fail('INVALID_CATEGORY', 'Support category not found.', 400);
  }
  const ticket = await db
    .insert(support_tickets)
    .values({ user_id: user.id, category_id: body.category_id, subject: body.subject, status: 'open' })
    .returning({ id: support_tickets.id });
  const ticketId = ticket[0]!.id;
  await db.insert(support_messages).values({
    ticket_id: ticketId,
    author_id: user.id,
    author_role: 'user',
    body: body.message,
    is_internal: false,
  });
  await notifyTicketUpdate(ticketId, user.id, 'ticket.created', { ticket_id: ticketId });
  return c.json(ok({ id: ticketId }), 201);
});

router.get('/tickets', async (c) => {
  const user = await requireAuth(c);
  const query = readQuery(
    c,
    paginationSchema.extend({
      status: z.enum(workflowStatuses).optional(),
      mine: z.coerce.boolean().default(true),
    }),
  );
  const staff = query.mine ? false : await isStaff(user.id);
  if (query.mine === false && !staff) throw fail('FORBIDDEN', 'Support staff access is required.', 403);
  const rows = await db
    .select({
      id: support_tickets.id,
      subject: support_tickets.subject,
      status: support_tickets.status,
      priority: support_tickets.priority,
      category_id: support_tickets.category_id,
      assigned_to: support_tickets.assigned_to,
      created_at: support_tickets.created_at,
      updated_at: support_tickets.updated_at,
    })
    .from(support_tickets)
    .where(
      and(
        staff ? undefined : eq(support_tickets.user_id, user.id),
        query.status ? eq(support_tickets.status, dbStatusFor[query.status]) : undefined,
      ),
    )
    .orderBy(desc(support_tickets.updated_at))
    .limit(query.limit)
    .offset(query.offset);
  return c.json(
    ok({
      tickets: await Promise.all(
        rows.map(async (row) => ({
          ...row,
          created_at: row.created_at.toISOString(),
          updated_at: row.updated_at.toISOString(),
          workflow_status: await workflowStatus(row.id, row.status),
        })),
      ),
      page: pageInfo(query, rows.length),
    }),
  );
});

router.get('/tickets/:id', async (c) => {
  const user = await requireAuth(c);
  const ticketId = uuid.parse(c.req.param('id'));
  const staff = await isStaff(user.id);
  const ticket = await ticketForUser(ticketId, user.id, staff);
  const category = ticket.category_id
    ? await db.select({ slug: support_categories.slug, name: support_categories.name }).from(support_categories).where(eq(support_categories.id, ticket.category_id)).limit(1)
    : [];
  return c.json(
    ok({
      ...ticket,
      created_at: ticket.created_at.toISOString(),
      updated_at: ticket.updated_at.toISOString(),
      resolved_at: ticket.resolved_at?.toISOString() ?? null,
      closed_at: ticket.closed_at?.toISOString() ?? null,
      workflow_status: await workflowStatus(ticketId, ticket.status),
      category: category[0] ?? null,
    }),
  );
});

router.get('/tickets/:id/messages', async (c) => {
  const user = await requireAuth(c);
  const query = paginationSchema.safeParse(Object.fromEntries(new URL(c.req.raw.url).searchParams));
  const pagination = query.success ? query.data : { limit: 50, offset: 0 };
  const ticketId = uuid.parse(c.req.param('id'));
  const staff = await isStaff(user.id);
  await ticketForUser(ticketId, user.id, staff);
  const rows = await db
    .select({
      id: support_messages.id,
      author_id: support_messages.author_id,
      author_role: support_messages.author_role,
      body: support_messages.body,
      is_internal: support_messages.is_internal,
      created_at: support_messages.created_at,
    })
    .from(support_messages)
    .where(staff ? eq(support_messages.ticket_id, ticketId) : and(eq(support_messages.ticket_id, ticketId), eq(support_messages.is_internal, false)))
    .orderBy(desc(support_messages.created_at))
    .limit(pagination.limit)
    .offset(pagination.offset);
  const attachments = await db
    .select({
      id: support_attachments.id,
      message_id: support_attachments.message_id,
      storage_key: support_attachments.storage_key,
      file_name: support_attachments.file_name,
      content_type: support_attachments.content_type,
      byte_size: support_attachments.byte_size,
    })
    .from(support_attachments)
    .where(eq(support_attachments.ticket_id, ticketId));
  const urls = await createSignedReadUrlMap(attachments.map((row) => row.storage_key));
  return c.json(
    ok({
      messages: rows.map((row) => ({
        ...row,
        created_at: row.created_at.toISOString(),
        attachments: attachments
          .filter((attachment) => attachment.message_id === row.id)
          .map((attachment) => ({ ...attachment, url: urls[attachment.storage_key] ?? null })),
      })),
      page: pageInfo({ ...pagination, limit: pagination.limit }, rows.length),
    }),
  );
});

router.post('/tickets/:id/messages', async (c) => {
  const user = await requireAuth(c);
  const body = await readJson(c, z.object({ body: z.string().min(1).max(8000) }));
  const ticketId = uuid.parse(c.req.param('id'));
  const staff = await isStaff(user.id);
  const ticket = await ticketForUser(ticketId, user.id, staff);
  await db.insert(support_messages).values({
    ticket_id: ticketId,
    author_id: user.id,
    author_role: staff ? 'admin' : 'user',
    body: body.body,
    is_internal: false,
  });
  await db.update(support_tickets).set({ updated_at: new Date() }).where(eq(support_tickets.id, ticketId));
  await notifyTicketUpdate(ticketId, ticket.user_id, 'ticket.message', { ticket_id: ticketId });
  return c.json(ok({ sent: true }), 201);
});

router.post('/tickets/:id/status', async (c) => {
  const user = await requireAuth(c);
  const body = await readJson(
    c,
    z.object({ status: z.enum(workflowStatuses), note: z.string().max(2000).optional() }),
  );
  const ticketId = uuid.parse(c.req.param('id'));
  const staff = await isStaff(user.id);
  const ticket = await ticketForUser(ticketId, user.id, staff);
  await db
    .update(support_tickets)
    .set({
      status: dbStatusFor[body.status],
      updated_at: new Date(),
      ...(body.status === 'resolved' ? { resolved_at: new Date() } : {}),
      ...(body.status === 'closed' ? { closed_at: new Date() } : {}),
    })
    .where(eq(support_tickets.id, ticketId));
  await db.insert(support_messages).values({
    ticket_id: ticketId,
    author_id: user.id,
    author_role: staff ? 'admin' : 'user',
    body: `status_changed:${body.status}${body.note ? `\n${body.note}` : ''}`,
    is_internal: false,
  });
  await notifyTicketUpdate(ticketId, ticket.user_id, 'ticket.status', {
    ticket_id: ticketId,
    status: body.status,
  });
  return c.json(ok({ status: body.status }));
});

export default router;
