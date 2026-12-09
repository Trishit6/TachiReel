import express from 'express';
import { z } from 'zod';
import { db } from '../db/client';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { profiles, users, admin_audit_logs, content_restrictions } from '../db/schema';
import { fail, ok, readJson, readQuery, type AppEnv, type Pagination, paginationSchema, parseRows, csvCell } from '../http';
import { publish, publishToPermissionHolders } from '../services/events';
import { enqueueJob } from '../services/jobs';
import { assertAdminTargetModifiable, assertNotLastSuperAdmin } from '../rbac';

const router = express.Router();
const uuid = z.string().uuid();
const DAY = 86_400_000;

function dateRange(query: { from?: Date; to?: Date }) {
  const toDate = query.to ?? new Date();
  const fromDate = query.from ?? new Date(toDate.getTime() - 30 * DAY);
  if (fromDate.getTime() >= toDate.getTime()) throw fail('INVALID_RANGE', 'from must be before to.', 400);
  return { from: fromDate, to: toDate };
}

const rangeSchema = z.object({ from: z.coerce.date().optional(), to: z.coerce.date().optional() });

function csvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  const text = String(value);
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

async function recordModeration(targetType: string, targetId: string, action: string, actorId: string, reason: string | undefined, reportId?: string) {
  await db.insert(admin_audit_logs).values({ actor_id: actorId, target_type: targetType, target_id: targetId, action, reason: reason ?? null });
}

async function contentTarget(type: string, id: string) {
  const tables: Record<string, any> = { posts: posts, reelyx: reelyx_videos, comments: comments };
  const table = tables[type];
  const rows = await db.select({ id: table.id }).from(table).where(table.id.eq(id)).limit(1);
  if (!rows[0]) throw fail('NOT_FOUND', 'Content not found.', 404);
}

async function getAuthUser(req: express.Request) {
  return req.session?.userId;
}

router.get('/access', async (req, res) => {
  try {
    const authUser = getAuthUser(req);
    if (!authUser) throw fail('FORBIDDEN', 'Admin access is required.', 403);
    return res.json(ok({ role: 'admin' }));
  } catch (error: any) {
    return res.status(error.status ?? 500).json(fail(error.code ?? 'INTERNAL_ERROR', error.message ?? 'Unknown error.', error.status ?? 500));
  }
});

router.get('/dashboard', async (req, res) => {
  try {
    const authUser = getAuthUser(req);
    const query = readQuery(req, rangeSchema);
    const { from, to } = dateRange(query);
    const result = await pool.query(
      'SELECT (SELECT COUNT(*)::int FROM users WHERE created_at BETWEEN $1 AND $2) AS new_users, (SELECT COUNT(*)::int FROM posts WHERE created_at BETWEEN $1 AND $2 AND deleted_at IS NULL) AS posts, (SELECT COUNT(*)::int FROM reelyx_videos WHERE created_at BETWEEN $1 AND $2 AND deleted_at IS NULL) AS videos, (SELECT COUNT(*)::int FROM reports WHERE created_at BETWEEN $1 AND $2 AND status IN (open,reviewing,escalated)) AS open_reports, (SELECT COUNT(*)::int FROM support_tickets WHERE created_at BETWEEN $1 AND $2 AND status IN (open,pending)) AS open_tickets, (SELECT COUNT(*)::int FROM posts WHERE sensitive_review_status = pending AND deleted_at IS NULL) AS pending_posts',
      [from, to],
    );
    const stats = parseRows(result.rows, z.object({ new_users: z.coerce().int(), posts: z.coerce().int(), videos: z.coerce().int(), open_reports: z.coerce().int(), open_tickets: z.coerce().int(), pending_posts: z.coerce().int() }))[0];
    return res.json(ok({ from: from.toISOString(), to: to.toISOString(), stats }));
  } catch (error: any) {
    return res.status(error.status ?? 500).json(fail(error.code ?? 'INTERNAL_ERROR', error.message ?? 'Unknown error.', error.status ?? 500));
  }
});

router.get('/export', async (req, res) => {
  try {
    const authUser = getAuthUser(req);
    const query = readQuery(req, rangeSchema);
    const { from, to } = dateRange(query);
    const rows = await db.select({ id: users.id, email: users.email, username: users.username, account_status: users.account_status, created_at: users.createdAt }).from(users).where(sql`${users.createdAt} BETWEEN ${from} AND ${to}`).orderBy(desc(users.createdAt)).limit(10000);
    const lines = ['id,email,username,account_status,created_at', ...rows.map((row: any) => [row.id, row.email, row.username, row.account_status, row.created_at.toISOString()].map(csvCell).join(','))];
    return res.type('text/csv').send(lines.join('\n'));
  } catch (error: any) {
    return res.status(error.status ?? 500).json(fail(error.code ?? 'INTERNAL_ERROR', error.message ?? 'Unknown error.', error.status ?? 500));
  }
});

router.get('/users', async (req, res) => {
  try {
    const authUser = getAuthUser(req);
    const query = readQuery(req, paginationSchema.extend({ status: z.enum(['pending_guardian', 'active', 'suspended', 'deactivated', 'banned']).optional(), q: z.string().max(100).optional() }));
    const pattern = query.q ? `%${query.q.replace(/[\\%_]/g, '\\$&')}%` : null;
    const rows = await db.select({ id: users.id, email: users.email, username: users.username, display_name: users.display_name, account_status: users.account_status, is_minor: users.is_minor, guardian_consent_status: users.guardian_consent_status, emailVerified: users.emailVerified, createdAt: users.createdAt, avatar_url: profiles.avatar_url }).from(users).leftJoin(profiles, eq(profiles.id, users.id)).where(and(query.status ? eq(users.account_status, query.status) : undefined, pattern ? sql`(${users.email} ILIKE ${pattern} OR ${users.username} ILIKE ${pattern})` : undefined)).orderBy(desc(users.createdAt)).limit(query.limit).offset(query.offset);
    return res.json(ok({ users: rows.map((row: any) => ({ ...row, createdAt: row.createdAt.toISOString() })), page: { limit: query.limit, offset: query.offset, returned: rows.length, next_offset: rows.length === query.limit ? query.offset + query.limit : null } }));
  } catch (error: any) {
    return res.status(error.status ?? 500).json(fail(error.code ?? 'INTERNAL_ERROR', error.message ?? 'Unknown error.', error.status ?? 500));
  }
});

router.get('/users/:id', async (req, res) => {
  try {
    const id = uuid.parse(req.params.id);
    const rows = await db.select({ id: users.id, email: users.email, username: users.username, display_name: users.display_name, account_status: users.account_status, is_minor: users.is_minor, guardian_consent_status: users.guardian_consent_status, emailVerified: users.emailVerified, createdAt: users.createdAt, last_sign_in_at: users.last_sign_in_at, bio: profiles.bio, avatar_url: profiles.avatar_url, followers_count: profiles.followers_count, following_count: profiles.following_count, posts_count: profiles.posts_count }).from(users).leftJoin(profiles, eq(profiles.id, users.id)).where(eq(users.id, id)).limit(1);
    if (!rows[0]) throw fail('NOT_FOUND', 'User not found.', 404);
    return res.json(ok({ ...rows[0], createdAt: rows[0].createdAt.toISOString() }));
  } catch (error: any) {
    return res.status(error.status ?? 500).json(fail(error.code ?? 'INTERNAL_ERROR', error.message ?? 'Unknown error.', error.status ?? 500));
  }
});

router.post('/users/:id/suspend', async (req, res) => {
  try {
    const authUser = getAuthUser(req);
    const id = uuid.parse(req.params.id);
    const body = readJson(req, z.object({ reason: z.string().min(3).max(2000) }));
    await db.update(users).set({ account_status: 'suspended', deactivated_at: status !== 'active' ? new Date() : null }).where(eq(users.id, id));
    await db.update(profiles).set({ account_status: 'suspended' }).where(eq(profiles.id, id));
    await db.delete(sessions).where(eq(sessions.userId, id));
    return res.json(ok({ suspended: true }));
  } catch (error: any) {
    return res.status(error.status ?? 500).json(fail(error.code ?? 'INTERNAL_ERROR', error.message ?? 'Unknown error.', error.status ?? 500));
  }
});

router.post('/users/:id/reactivate', async (req, res) => {
  try {
    const id = uuid.parse(req.params.id);
    await db.update(users).set({ account_status: 'active', deactivated_at: null }).where(eq(users.id, id));
    await db.update(profiles).set({ account_status: 'active' }).where(eq(profiles.id, id));
    await db.delete(sessions).where(eq(sessions.userId, id));
    return res.json(ok({ active: true }));
  } catch (error: any) {
    return res.status(error.status ?? 500).json(fail(error.code ?? 'INTERNAL_ERROR', error.message ?? 'Unknown error.', error.status ?? 500));
  }
});

router.post('/users/:id/restrict', async (req, res) => {
  try {
    const authUser = getAuthUser(req);
    const id = uuid.parse(req.params.id);
    const body = readJson(req, z.object({ restriction_type: z.string().min(2).max(100), reason: z.string().min(3).max(2000), expires_at: z.coerce.date().optional() }));
    await db.insert(content_restrictions).values({ target_type: 'user', target_id: id, user_id: id, restriction_type: body.restriction_type, reason: body.reason, expires_at: body.expires_at, created_by: authUser ?? '' });
    return res.json(ok({ restricted: true }));
  } catch (error: any) {
    return res.status(error.status ?? 500).json(fail(error.code ?? 'INTERNAL_ERROR', error.message ?? 'Unknown error.', error.status ?? 500));
  }
});

router.post('/users/:id/warn', async (req, res) => {
  try {
    const authUser = getAuthUser(req);
    const id = uuid.parse(req.params.id);
    const body = readJson(req, z.object({ reason: z.string().min(3).max(2000) }));
    await db.insert(content_restrictions).values({ target_type: 'user', target_id: id, user_id: id, restriction_type: 'warning', reason: body.reason, created_by: authUser ?? '' });
    await db.insert(notifications).values({ user_id: id, type: 'warning', title: 'Account warning', body: body.reason, data: { source: 'admin' } });
    return res.json(ok({ warned: true }));
  } catch (error: any) {
    return res.status(error.status ?? 500).json(fail(error.code ?? 'INTERNAL_ERROR', error.message ?? 'Unknown error.', error.status ?? 500));
  }
});

router.post('/users/:id/deactivate', async (req, res) => {
  try {
    const id = uuid.parse(req.params.id);
    await db.update(users).set({ deleted_at: new Date(), account_status: 'deactivated' }).where(eq(users.id, id));
    await db.update(profiles).set({ deleted_at: new Date(), account_status: 'deactivated' }).where(eq(profiles.id, id));
    await db.delete(sessions).where(eq(sessions.userId, id));
    return res.json(ok({ deactivated: true }));
  } catch (error: any) {
    return res.status(error.status ?? 500).json(fail(error.code ?? 'INTERNAL_ERROR', error.message ?? 'Unknown error.', error.status ?? 500));
  }
});

router.post('/users/:id/delete', async (req, res) => {
  try {
    const id = uuid.parse(req.params.id);
    await db.update(users).set({ deleted_at: new Date(), account_status: 'deactivated' }).where(eq(users.id, id));
    await db.update(profiles).set({ deleted_at: new Date(), account_status: 'deactivated' }).where(eq(profiles.id, id));
    await db.delete(sessions).where(eq(sessions.userId, id));
    return res.json(ok({ deleted: true }));
  } catch (error: any) {
    return res.status(error.status ?? 500).json(fail(error.code ?? 'INTERNAL_ERROR', error.message ?? 'Unknown error.', error.status ?? 500));
  }
});

router.get('/content', async (req, res) => {
  try {
    const authUser = getAuthUser(req);
    const query = readQuery(req, paginationSchema.extend({ type: z.enum(['posts', 'reelyx', 'comments']).default('posts'), status: z.string().max(50).optional() }));
    if (query.type === 'posts') {
      const rows = await db.select({ id: posts.id, author_id: posts.author_id, caption: posts.caption, media_key: posts.media_key, review_status: posts.sensitive_review_status, visibility: posts.visibility, is_featured: posts.is_featured, removed_at: posts.removed_at, created_at: posts.created_at }).from(posts).where(query.status ? eq(posts.sensitive_review_status, query.status as 'safe' | 'mature' | 'removed' | 'pending') : undefined).orderBy(desc(posts.createdAt)).limit(query.limit).offset(query.offset);
      return res.json(ok({ items: rows.map((r: any) => ({ ...r, created_at: r.created_at.toISOString() })), page: { limit: query.limit, offset: query.offset, returned: rows.length, next_offset: rows.length === query.limit ? query.offset + query.limit : null } }));
    }
    if (query.type === 'reelyx') {
      const rows = await db.select({ id: reelyx_videos.id, creator_id: reelyx_videos.creator_id, caption: reelyx_videos.caption, storage_key: reelyx_videos.storage_key, processing_status: reelyx_videos.processing_status, is_featured: reelyx_videos.is_featured, deleted_at: reelyx_videos.deleted_at, created_at: reelyx_videos.created_at }).from(reelyx_videos).where(query.status ? eq(reelyx_videos.processing_status, query.status as 'pending' | 'processing' | 'ready' | 'failed' | 'removed') : undefined).orderBy(desc(reelyx_videos.createdAt)).limit(query.limit).offset(query.offset);
      return res.json(ok({ items: rows.map((r: any) => ({ ...r, created_at: r.created_at.toISOString() })), page: { limit: query.limit, offset: query.offset, returned: rows.length, next_offset: rows.length === query.limit ? query.offset + query.limit : null } }));
    }
    const rows = await db.select({ id: comments.id, post_id: comments.post_id, author_id: comments.author_id, body: comments.body, hidden_at: comments.hidden_at, removed_at: comments.removed_at, created_at: comments.created_at }).from(comments).orderBy(desc(comments.createdAt)).limit(query.limit).offset(query.offset);
    return res.json(ok({ items: rows.map((r: any) => ({ ...r, created_at: r.created_at.toISOString() })), page: { limit: query.limit, offset: query.offset, returned: rows.length, next_offset: rows.length === query.limit ? query.offset + query.limit : null } }));
  } catch (error: any) {
    return res.status(error.status ?? 500).json(fail(error.code ?? 'INTERNAL_ERROR', error.message ?? 'Unknown error.', error.status ?? 500));
  }
});

router.post('/content/:type/:id/review', async (req, res) => {
  try {
    const type = req.params.type;
    const id = uuid.parse(req.params.id);
    const body = readJson(req, z.object({ status: z.enum(['safe', 'mature', 'removed', 'ready', 'failed']), reason: z.string().max(2000).optional() }));
    await contentTarget(type, id);
    if (type === 'posts') await db.update(posts).set({ sensitive_review_status: body.status as 'safe' | 'mature' | 'removed' }).where(eq(posts.id, id));
    else if (type === 'reelyx') await db.update(reelyx_videos).set({ processing_status: body.status as 'ready' | 'failed' }).where(eq(reelyx_videos.id, id));
    return res.json(ok({ reviewed: true }));
  } catch (error: any) {
    return res.status(error.status ?? 500).json(fail(error.code ?? 'INTERNAL_ERROR', error.message ?? 'Unknown error.', error.status ?? 500));
  }
});

router.post('/content/:type/:id/hide', async (req, res) => {
  try {
    const id = uuid.parse(req.params.id);
    const body = readJson(req, z.object({ reason: z.string().max(2000).optional() }));
    await contentTarget(type === 'posts' ? 'posts' : type === 'reelyx' ? 'reelyx' : 'comments', id);
    if (type === 'posts') await db.update(posts).set({ removed_at: new Date() }).where(eq(posts.id, id));
    else if (type === 'reelyx') await db.update(reelyx_videos).set({ deleted_at: new Date() }).where(eq(reelyx_videos.id, id));
    else await db.update(comments).set({ hidden_at: new Date() }).where(eq(comments.id, id));
    return res.json(ok({ hidden: true }));
  } catch (error: any) {
    return res.status(error.status ?? 500).json(fail(error.code ?? 'INTERNAL_ERROR', error.message ?? 'Unknown error.', error.status ?? 500));
  }
});

router.post('/content/:type/:id/restore', async (req, res) => {
  try {
    const id = uuid.parse(req.params.id);
    await contentTarget(type === 'posts' ? 'posts' : type === 'reelyx' ? 'reelyx' : 'comments', id);
    if (type === 'posts') await db.update(posts).set({ removed_at: null, sensitive_review_status: 'safe' }).where(eq(posts.id, id));
    else if (type === 'reelyx') await db.update(reelyx_videos).set({ deleted_at: null, processing_status: 'ready' }).where(eq(reelyx_videos.id, id));
    else await db.update(comments).set({ hidden_at: null, removed_at: null }).where(eq(comments.id, id));
    return res.json(ok({ restored: true }));
  } catch (error: any) {
    return res.status(error.status ?? 500).json(fail(error.code ?? 'INTERNAL_ERROR', error.message ?? 'Unknown error.', error.status ?? 500));
  }
});

router.post('/content/:type/:id/remove', async (req, res) => {
  try {
    const id = uuid.parse(req.params.id);
    await contentTarget(type === 'posts' ? 'posts' : type === 'reelyx' ? 'reelyx' : 'comments', id);
    if (type === 'posts') await db.update(posts).set({ removed_at: new Date(), sensitive_review_status: 'removed' }).where(eq(posts.id, id));
    else if (type === 'reelyx') await db.update(reelyx_videos).set({ deleted_at: new Date(), processing_status: 'removed' }).where(eq(reelyx_videos.id, id));
    else await db.update(comments).set({ removed_at: new Date() }).where(eq(comments.id, id));
    return res.json(ok({ removed: true }));
  } catch (error: any) {
    return res.status(error.status ?? 500).json(fail(error.code ?? 'INTERNAL_ERROR', error.message ?? 'Unknown error.', error.status ?? 500));
  }
});

function createError(code: number, message: string) {
  const err = new Error(message);
  err.status = code;
  err.code = `ERROR_${code}`;
  return err;
}

export type { AppEnv };
export default router;