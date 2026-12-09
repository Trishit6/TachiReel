import express from 'express';
import { z } from 'zod';
import { db } from '../db/client';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { posts, reelyx_videos, comments, reports, content_restrictions, users, profiles } from '../db/schema';
import { fail, ok, readJson, readQuery, type AppEnv, type Pagination, paginationSchema, parseRows, csvCell } from '../http';
import { publish, publishToPermissionHolders } from '../services/events';
import { enqueueJob } from '../services/jobs';
import { assertAdminTargetModifiable, assertNotLastSuperAdmin } from '../rbac';

// --- Express Router ---
const router = express.Router();
const uuid = z.string().uuid();
const DAY = 86_400_000;

// --- Helper: date range ---
function dateRange(query: { from?: Date; to?: Date }): { from: Date; to: Date } {
  const toDate = query.to ?? new Date();
  const fromDate = query.from ?? new Date(toDate.getTime() - 30 * DAY);
  if (fromDate.getTime() >= toDate.getTime()) throw createError(400, 'from must be before to.');
  return { from: fromDate, to: toDate };
}

// --- Helper: audit ---
async function audit(c: any, input: { action: string; action_kind?: string; target_type?: string; target_id?: string; changes?: any; metadata?: any }) {
  const actor = await requireAuth(c);
  const forwarded = c.req.headers['x-forwarded-for'];
  const ipAddress = forwarded?.split(',')[0] ?? c.req.headers['x-real-ip'];
  const userAgent = c.req.headers['user-agent'];
  await db.insert(admin_audit_logs).values({
    actor_id: actor.id,
    action: input.action.slice(0, 100),
    action_kind: input.action_kind ?? 'update',
    target_type: input.target_type?.slice(0, 50),
    target_id: input.target_id?.slice(0, 100),
    changes: input.changes ?? {},
    metadata: input.metadata ?? {},
    ip_address: ipAddress?.slice(0, 64) ?? null,
    user_agent: userAgent?.slice(0, 2000) ?? null,
  });
}

// --- Route: GET /api/reports ---
router.get('/', async (req, res) => {
  try {
    const authUser = req.session?.userId;
    const query = readQuery(
      req,
      paginationSchema.extend({ type: z.enum(['posts', 'reelyx', 'comments']).default('posts'), status: z.string().max(50).optional() }),
    );
    if (query.type === 'posts') {
      const rows = await db
        .select({
          id: posts.id,
          author_id: posts.author_id,
          caption: posts.caption,
          review_status: posts.sensitive_review_status,
          visibility: posts.visibility,
          is_featured: posts.is_featured,
          removed_at: posts.removed_at,
          created_at: posts.created_at,
        })
        .from(posts)
        .where(query.status ? eq(posts.sensitive_review_status, query.status as 'safe' | 'mature' | 'removed' | 'pending') : undefined)
        .orderBy(desc(posts.created_at))
        .limit(query.limit)
        .offset(query.offset);
      return ok({ items: rows.map((r: any) => ({ ...r, created_at: r.created_at.toISOString() })), page: { limit: query.limit, offset: query.offset, returned: rows.length, next_offset: rows.length === query.limit ? query.offset + query.limit : null } });
    }
    if (query.type === 'reelyx') {
      const rows = await db
        .select({
          id: reelyx_videos.id,
          creator_id: reelyx_videos.creator_id,
          caption: reelyx_videos.caption,
          processing_status: reelyx_videos.processing_status,
          is_featured: reelyx_videos.is_featured,
          deleted_at: reelyx_videos.deleted_at,
          created_at: reelyx_videos.created_at,
        })
        .from(reelyx_videos)
        .where(query.status ? eq(reelyx_videos.processing_status, query.status as 'pending' | 'processing' | 'ready' | 'failed' | 'removed') : undefined)
        .orderBy(desc(reelyx_videos.created_at))
        .limit(query.limit)
        .offset(query.offset);
      return ok({ items: rows.map((r: any) => ({ ...r, created_at: r.created_at.toISOString() })), page: { limit: query.limit, offset: query.offset, returned: rows.length, next_offset: rows.length === query.limit ? query.offset + query.limit : null } });
    }
    // comments
    const rows = await db.select({ id: comments.id, post_id: comments.post_id, author_id: comments.author_id, body: comments.body, hidden_at: comments.hidden_at, removed_at: comments.removed_at, created_at: comments.created_at }).from(comments).orderBy(desc(comments.created_at)).limit(query.limit).offset(query.offset);
    return ok({ items: rows.map((r: any) => ({ ...r, created_at: r.created_at.toISOString() })), page: { limit: query.limit, offset: query.offset, returned: rows.length, next_offset: rows.length === query.limit ? query.offset + query.limit : null } });
  } catch (error: any) {
    return res.status(error.status ?? 500).json(fail(error.code ?? 'INTERNAL_ERROR', error.message ?? 'Unknown error.', error.status ?? 500));
  }
});

// --- Route: GET /api/reports/:id ---
router.get('/:id', async (req, res) => {
  try {
    const id = uuid.parse(req.params.id);
    const rows = await db.select({ id: reports.id, user_id: reports.user_id, target_type: reports.target_type, target_id: reports.target_id, status: reports.status, created_at: reports.created_at, resolved_at: reports.resolved_at, body: reports.body, metadata: reports.metadata }).from(reports).where(eq(reports.id, id)).limit(1);
    const row = rows[0];
    if (!row) throw createError(404, 'Report not found.');
    return ok({ ...row, created_at: row.created_at.toISOString(), resolved_at: row.resolved_at?.toISOString ?? null });
  } catch (error: any) {
    return res.status(error.status ?? 500).json(fail(error.code ?? 'INTERNAL_ERROR', error.message ?? 'Unknown error.', error.status ?? 500));
  }
});

// --- Route: POST /api/reports ---
router.post('/', async (req, res) => {
  try {
    const userId = req.session?.userId;
    const body = readJson(req, z.object({ target_type: z.string().min(1), target_id: z.string().uuid(), reason: z.string().min(3).max(2000) }));
    // Create report
    const inserted = await db.insert(reports).values({ user_id: userId ?? '', target_type: body.target_type, target_id: body.target_id, reason: body.reason, status: 'open' }).returning({ id: reports.id });
    await publish(body.target_type, 'report.created', { report_id: inserted[0].id, target_type: body.target_type, target_id: body.target_id });
    return status(201).json(ok({ id: inserted[0].id }));
  } catch (error: any) {
    return res.status(error.status ?? 500).json(fail(error.code ?? 'INTERNAL_ERROR', error.message ?? 'Unknown error.', error.status ?? 500));
  }
});

// --- Route: POST /api/reports/:id/review ---
router.post('/:id/review', async (req, res) => {
  try {
    const authUser = req.session?.userId;
    const id = uuid.parse(req.params.id);
    const body = readJson(req, z.object({ status: z.enum(['safe', 'mature', 'removed', 'ready', 'failed']), reason: z.string().max(2000).optional() }));
    // Content target check
    await contentTarget(body.target_type ?? 'posts', id);
    if (body.target_type === 'posts' || body.target_type === null) {
      await db.update(posts).set({ sensitive_review_status: body.status as 'safe' | 'mature' | 'removed' }).where(eq(posts.id, id));
    } else if (body.target_type === 'reelyx') {
      await db.update(reelyx_videos).set({ processing_status: body.status as 'ready' | 'failed' }).where(eq(reelyx_videos.id, id));
    }
    await recordModeration(body.target_type ?? 'posts', id, `review:${body.status}`, authUser.id, body.reason);
    await notifyQueue('moderation.reviewed', { type: body.target_type ?? 'posts', id, status: body.status });
    await audit(authUser, { action: 'admin.content.review', target_type: body.target_type ?? 'posts', target_id: id, changes: { status: body.status } });
    return ok({ reviewed: true });
  } catch (error: any) {
    return res.status(error.status ?? 500).json(fail(error.code ?? 'INTERNAL_ERROR', error.message ?? 'Unknown error.', error.status ?? 500));
  }
});

// --- Route: POST /api/admin/content/:type/:id/hide ---
router.post('/content/:type/:id/hide', async (req, res) => {
  try {
    const authUser = req.session?.userId;
    const type = req.params.type;
    const id = uuid.parse(req.params.id);
    const body = readJson(req, z.object({ reason: z.string().max(2000).optional() }));
    await contentTarget(type, id);
    if (type === 'posts') await db.update(posts).set({ removed_at: new Date() }).where(eq(posts.id, id));
    else if (type === 'reelyx') await db.update(reelyx_videos).set({ deleted_at: new Date() }).where(eq(reelyx_videos.id, id));
    else await db.update(comments).set({ hidden_at: new Date() }).where(eq(comments.id, id));
    await recordModeration(type, id, 'hide', authUser.id, body.reason);
    await audit(authUser, { action: 'admin.content.hide', target_type: type, target_id: id });
    return ok({ hidden: true });
  } catch (error: any) {
    return res.status(error.status ?? 500).json(fail(error.code ?? 'INTERNAL_ERROR', error.message ?? 'Unknown error.', error.status ?? 500));
  }
});

// --- Route: POST /api/admin/content/:type/:id/restore ---
router.post('/content/:type/:id/restore', async (req, res) => {
  try {
    const authUser = req.session?.userId;
    const type = req.params.type;
    const id = uuid.parse(req.params.id);
    await contentTarget(type, id);
    if (type === 'posts') await db.update(posts).set({ removed_at: null, sensitive_review_status: 'safe' }).where(eq(posts.id, id));
    else if (type === 'reelyx') await db.update(reelyx_videos).set({ deleted_at: null, processing_status: 'ready' }).where(eq(reelyx_videos.id, id));
    else await db.update(comments).set({ hidden_at: null, removed_at: null }).where(eq(comments.id, id));
    await recordModeration(type, id, 'restore', authUser.id, undefined);
    await audit(authUser, { action: 'admin.content.restore', target_type: type, target_id: id });
    return ok({ restored: true });
  } catch (error: any) {
    return res.status(error.status ?? 500).json(fail(error.code ?? 'INTERNAL_ERROR', error.message ?? 'Unknown error.', error.status ?? 500));
  }
});

// --- Route: POST /api/admin/content/:type/:id/remove ---
router.post('/content/:type/:id/remove', async (req, res) => {
  try {
    const authUser = req.session?.userId;
    const type = req.params.type;
    const id = uuid.parse(req.params.id);
    const body = readJson(req, z.object({ reason: z.string().max(2000).optional() }));
    await contentTarget(type, id);
    if (type === 'posts') await db.update(posts).set({ removed_at: new Date(), sensitive_review_status: 'removed' }).where(eq(posts.id, id));
    else if (type === 'reelyx') await db.update(reelyx_videos).set({ deleted_at: new Date(), processing_status: 'removed' }).where(eq(reelyx_videos.id, id));
    else await db.update(comments).set({ removed_at: new Date() }).where(eq(comments.id, id));
    await recordModeration(type, id, 'remove', authUser.id, body.reason);
    await notifyQueue('moderation.removed', { type, id });
    await audit(authUser, { action: 'admin.content.remove', action_kind: 'delete', target_type: type, target_id: id });
    return ok({ removed: true });
  } catch (error: any) {
    return res.status(error.status ?? 500).json(fail(error.code ?? 'INTERNAL_ERROR', error.message ?? 'Unknown error.', error.status ?? 500));
  }
});

// --- Helper: content target ---
async function contentTarget(type: string, id: string) {
  const table = type === 'posts' ? posts : type === 'reelyx' ? reelyx_videos : comments;
  const rows = await db.select({ id: table.id }).from(table).where(table.id.eq(id)).limit(1);
  if (!rows[0]) throw createError(404, 'Content not found.');
}

// --- Error handler ---
function createError(code: number, message: string) {
  const err = new Error(message);
  err.status = code;
  err.code = `ERROR_${code}`;
  return err;
}

// Fix: express.Router() typo
const expressRouter = express.Router;

export type { AppEnv };

export default router;