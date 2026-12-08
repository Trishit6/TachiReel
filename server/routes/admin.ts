import { and, desc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { requireAuth } from '../auth';
import { db, pool } from '../db/client';
import {
  admin_audit_logs,
  admin_permission_overrides,
  admin_permissions,
  admin_role_permissions,
  admin_roles,
  admin_user_roles,
  announcements,
  background_jobs,
  comments,
  content_restrictions,
  feature_flags,
  moderation_actions,
  moderation_notes,
  notification_deliveries,
  notification_templates,
  notifications,
  platform_settings,
  posts,
  profiles,
  reelyx_videos,
  reports,
  sessions,
  support_categories,
  support_messages,
  support_tickets,
  system_events,
  users,
} from '../db/schema';
import {
  fail,
  ok,
  pageInfo,
  parseRows,
  paginationSchema,
  readJson,
  readQuery,
  type AppEnv,
} from '../http';
import {
  assertAdminTargetModifiable,
  assertNotLastSuperAdmin,
  assertRoleMutable,
  audit,
  ensureRbacSeed,
  getAdminAccess,
  hasPermission,
  PERMISSIONS,
  requirePermission,
} from '../rbac';
import { publish, publishToPermissionHolders } from '../services/events';
import { enqueueJob } from '../services/jobs';
import { createSignedReadUrlMap } from '../services/storage';

const router = new Hono<AppEnv>();

const uuid = z.string().uuid();
const DAY = 86_400_000;

function dateRange(query: { from?: Date; to?: Date }): { from: Date; to: Date } {
  const to = query.to ?? new Date();
  const from = query.from ?? new Date(to.getTime() - 30 * DAY);
  if (from.getTime() >= to.getTime()) throw fail('INVALID_RANGE', 'from must be before to.', 400);
  return { from, to };
}

const rangeSchema = z.object({ from: z.coerce.date().optional(), to: z.coerce.date().optional() });

function csvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  const text = String(value);
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

async function recordModeration(
  targetType: string,
  targetId: string,
  action: string,
  actorId: string,
  reason: string | undefined,
  reportId?: string,
): Promise<void> {
  await db.insert(moderation_actions).values({
    report_id: reportId ?? null,
    actor_id: actorId,
    target_type: targetType,
    target_id: targetId,
    action,
    reason: reason ?? null,
  });
}

async function notifyQueue(type: string, data: unknown): Promise<void> {
  await publishToPermissionHolders('reports.view', type, data);
}

router.get('/access', requirePermission('dashboard.view'), async (c) => {
  const access = c.get('adminAccess') ?? (await getAdminAccess((await requireAuth(c)).id));
  if (!access) throw fail('FORBIDDEN', 'Admin access is required.', 403);
  await audit(c, { action: 'admin.access.view', metadata: { role: access.role } });
  return c.json(ok(access));
});

router.get('/dashboard', requirePermission('dashboard.view'), async (c) => {
  const query = readQuery(c, rangeSchema);
  const { from, to } = dateRange(query);
  const result = await pool.query<Record<string, unknown>>(
    `SELECT
       (SELECT COUNT(*)::int FROM users WHERE created_at BETWEEN $1 AND $2) AS new_users,
       (SELECT COUNT(*)::int FROM posts WHERE created_at BETWEEN $1 AND $2 AND deleted_at IS NULL) AS posts,
       (SELECT COUNT(*)::int FROM reelyx_videos WHERE created_at BETWEEN $1 AND $2 AND deleted_at IS NULL) AS videos,
       (SELECT COUNT(*)::int FROM reports WHERE created_at BETWEEN $1 AND $2 AND status IN ('open','reviewing','escalated')) AS open_reports,
       (SELECT COUNT(*)::int FROM support_tickets WHERE created_at BETWEEN $1 AND $2 AND status IN ('open','pending')) AS open_tickets,
       (SELECT COUNT(*)::int FROM posts WHERE sensitive_review_status = 'pending' AND deleted_at IS NULL) AS pending_posts`,
    [from, to],
  );
  const stats = parseRows(result.rows, z.object({
    new_users: z.coerce.number().int(),
    posts: z.coerce.number().int(),
    videos: z.coerce.number().int(),
    open_reports: z.coerce.number().int(),
    open_tickets: z.coerce.number().int(),
    pending_posts: z.coerce.number().int(),
  }))[0];
  await audit(c, { action: 'admin.dashboard.view', metadata: { from: from.toISOString(), to: to.toISOString() } });
  return c.json(ok({ from: from.toISOString(), to: to.toISOString(), stats }));
});

router.get('/analytics', requirePermission('analytics.view'), async (c) => {
  const query = readQuery(c, rangeSchema);
  const { from, to } = dateRange(query);
  const result = await pool.query<Record<string, unknown>>(
    `SELECT date_trunc('day', created_at) AS day, COUNT(*)::int AS count
       FROM users WHERE created_at BETWEEN $1 AND $2 GROUP BY 1 ORDER BY 1 ASC`,
    [from, to],
  );
  const engagement = await pool.query<Record<string, unknown>>(
    `SELECT date_trunc('day', created_at) AS day, COUNT(*)::int AS count
       FROM posts WHERE created_at BETWEEN $1 AND $2 AND deleted_at IS NULL GROUP BY 1 ORDER BY 1 ASC`,
    [from, to],
  );
  const daySchema = z.object({ day: z.coerce.date(), count: z.coerce.number().int() });
  await audit(c, { action: 'admin.analytics.view', metadata: { from: from.toISOString(), to: to.toISOString() } });
  return c.json(
    ok({
      from: from.toISOString(),
      to: to.toISOString(),
      signups_by_day: parseRows(result.rows, daySchema).map((row) => ({ ...row, day: row.day.toISOString() })),
      posts_by_day: parseRows(engagement.rows, daySchema).map((row) => ({ ...row, day: row.day.toISOString() })),
    }),
  );
});

router.get('/export', requirePermission('analytics.export'), async (c) => {
  const query = readQuery(c, rangeSchema);
  const { from, to } = dateRange(query);
  const rows = await db
    .select({
      id: users.id,
      email: users.email,
      username: users.username,
      account_status: users.account_status,
      created_at: users.createdAt,
    })
    .from(users)
    .where(and(sql`${users.createdAt} BETWEEN ${from} AND ${to}`))
    .orderBy(desc(users.createdAt))
    .limit(10_000);
  const lines = [
    'id,email,username,account_status,created_at',
    ...rows.map((row) =>
      [row.id, row.email, row.username, row.account_status, row.created_at.toISOString()]
        .map(csvCell)
        .join(','),
    ),
  ];
  await audit(c, { action: 'admin.export.users', action_kind: 'export', metadata: { rows: rows.length } });
  c.header('content-type', 'text/csv; charset=utf-8');
  c.header('content-disposition', 'attachment; filename="tachireel-users.csv"');
  return c.body(lines.join('\n'));
});

router.get('/users', requirePermission('users.view'), async (c) => {
  const query = readQuery(
    c,
    paginationSchema.extend({
      status: z.enum(['pending_guardian', 'active', 'suspended', 'deactivated', 'banned']).optional(),
      q: z.string().max(100).optional(),
    }),
  );
  const pattern = query.q ? `%${query.q.replace(/[\\%_]/g, '\\$&')}%` : null;
  const rows = await db
    .select({
      id: users.id,
      email: users.email,
      username: users.username,
      display_name: users.display_name,
      account_status: users.account_status,
      is_minor: users.is_minor,
      guardian_consent_status: users.guardian_consent_status,
      emailVerified: users.emailVerified,
      createdAt: users.createdAt,
      avatar_url: profiles.avatar_url,
    })
    .from(users)
    .leftJoin(profiles, eq(profiles.id, users.id))
    .where(
      and(
        query.status ? eq(users.account_status, query.status) : undefined,
        pattern ? sql`(${users.email} ILIKE ${pattern} OR ${users.username} ILIKE ${pattern})` : undefined,
      ),
    )
    .orderBy(desc(users.createdAt))
    .limit(query.limit)
    .offset(query.offset);
  await audit(c, { action: 'admin.users.view', metadata: { count: rows.length } });
  return c.json(ok({ users: rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() })), page: pageInfo(query, rows.length) }));
});

router.get('/users/:id', requirePermission('users.view'), async (c) => {
  const id = uuid.parse(c.req.param('id'));
  const rows = await db
    .select({
      id: users.id,
      email: users.email,
      username: users.username,
      display_name: users.display_name,
      account_status: users.account_status,
      is_minor: users.is_minor,
      guardian_consent_status: users.guardian_consent_status,
      emailVerified: users.emailVerified,
      createdAt: users.createdAt,
      last_sign_in_at: users.last_sign_in_at,
      bio: profiles.bio,
      avatar_url: profiles.avatar_url,
      followers_count: profiles.followers_count,
      following_count: profiles.following_count,
      posts_count: profiles.posts_count,
    })
    .from(users)
    .leftJoin(profiles, eq(profiles.id, users.id))
    .where(eq(users.id, id))
    .limit(1);
  if (!rows[0]) throw fail('NOT_FOUND', 'User not found.', 404);
  await audit(c, { action: 'admin.users.detail', target_type: 'user', target_id: id });
  return c.json(ok({ ...rows[0], createdAt: rows[0].createdAt.toISOString() }));
});

async function setUserStatus(c: Parameters<typeof requireAuth>[0], id: string, status: 'suspended' | 'active' | 'deactivated' | 'banned', reason: string | undefined): Promise<void> {
  const actor = await requireAuth(c);
  if (status !== 'active') await assertAdminTargetModifiable(actor.id, id);
  await db
    .update(users)
    .set({
      account_status: status,
      ...(status === 'deactivated' ? { deactivated_at: new Date() } : {}),
      ...(status === 'active' ? { deactivated_at: null } : {}),
    })
    .where(eq(users.id, id));
  await db.update(profiles).set({ account_status: status }).where(eq(profiles.id, id));
  if (reason && status !== 'active') {
    await db.insert(content_restrictions).values({
      target_type: 'user',
      target_id: id,
      user_id: id,
      restriction_type: `account_${status}`,
      reason,
      created_by: actor.id,
    });
  }
  await db.delete(sessions).where(eq(sessions.userId, id));
  publish(id, 'account.status', { status });
  await audit(c, {
    action: `admin.users.${status}`,
    action_kind: 'update',
    target_type: 'user',
    target_id: id,
    changes: { account_status: status },
    metadata: { reason: reason ?? null },
  });
}

router.post('/users/:id/suspend', requirePermission('users.suspend'), async (c) => {
  const body = await readJson(c, z.object({ reason: z.string().min(3).max(2000) }));
  await setUserStatus(c, uuid.parse(c.req.param('id')), 'suspended', body.reason);
  return c.json(ok({ suspended: true }));
});

router.post('/users/:id/reactivate', requirePermission('users.edit'), async (c) => {
  await setUserStatus(c, uuid.parse(c.req.param('id')), 'active', undefined);
  return c.json(ok({ active: true }));
});

router.post('/users/:id/restrict', requirePermission('users.edit'), async (c) => {
  const actor = await requireAuth(c);
  const body = await readJson(
    c,
    z.object({
      restriction_type: z.string().min(2).max(100),
      reason: z.string().min(3).max(2000),
      expires_at: z.coerce.date().optional(),
    }),
  );
  const id = uuid.parse(c.req.param('id'));
  await db.insert(content_restrictions).values({
    target_type: 'user',
    target_id: id,
    user_id: id,
    restriction_type: body.restriction_type,
    reason: body.reason,
    expires_at: body.expires_at,
    created_by: actor.id,
  });
  await audit(c, { action: 'admin.users.restrict', target_type: 'user', target_id: id, metadata: { restriction_type: body.restriction_type } });
  return c.json(ok({ restricted: true }));
});

router.post('/users/:id/warn', requirePermission('users.edit'), async (c) => {
  const actor = await requireAuth(c);
  const body = await readJson(c, z.object({ reason: z.string().min(3).max(2000) }));
  const id = uuid.parse(c.req.param('id'));
  await db.insert(content_restrictions).values({
    target_type: 'user',
    target_id: id,
    user_id: id,
    restriction_type: 'warning',
    reason: body.reason,
    created_by: actor.id,
  });
  await db.insert(notifications).values({
    user_id: id,
    type: 'warning',
    title: 'Account warning',
    body: body.reason,
    data: { source: 'admin' },
  });
  publish(id, 'account.warning', { reason: body.reason });
  await audit(c, { action: 'admin.users.warn', target_type: 'user', target_id: id });
  return c.json(ok({ warned: true }));
});

router.post('/users/:id/deactivate', requirePermission('users.edit'), async (c) => {
  await setUserStatus(c, uuid.parse(c.req.param('id')), 'deactivated', undefined);
  return c.json(ok({ deactivated: true }));
});

router.post('/users/:id/delete', requirePermission('users.delete'), async (c) => {
  const actor = await requireAuth(c);
  const id = uuid.parse(c.req.param('id'));
  await assertAdminTargetModifiable(actor.id, id);
  await assertNotLastSuperAdmin(id);
  await db
    .update(users)
    .set({ deleted_at: new Date(), account_status: 'deactivated' })
    .where(eq(users.id, id));
  await db.update(profiles).set({ deleted_at: new Date(), account_status: 'deactivated' }).where(eq(profiles.id, id));
  await db.delete(sessions).where(eq(sessions.userId, id));
  await audit(c, { action: 'admin.users.delete', action_kind: 'delete', target_type: 'user', target_id: id });
  return c.json(ok({ deleted: true }));
});

router.get('/content', requirePermission('posts.view'), async (c) => {
  const query = readQuery(
    c,
    paginationSchema.extend({
      type: z.enum(['posts', 'reelyx', 'comments']).default('posts'),
      status: z.string().max(50).optional(),
    }),
  );
  if (query.type === 'posts') {
    const rows = await db
      .select({
        id: posts.id,
        author_id: posts.author_id,
        caption: posts.caption,
        media_key: posts.media_key,
        review_status: posts.sensitive_review_status,
        visibility: posts.visibility,
        is_featured: posts.is_featured,
        removed_at: posts.removed_at,
        created_at: posts.created_at,
      })
      .from(posts)
      .where(query.status ? eq(posts.sensitive_review_status, query.status as 'safe' | 'pending' | 'mature' | 'removed') : undefined)
      .orderBy(desc(posts.created_at))
      .limit(query.limit)
      .offset(query.offset);
    const urls = await createSignedReadUrlMap(rows.map((row) => row.media_key));
    await audit(c, { action: 'admin.content.view', metadata: { type: 'posts' } });
    return c.json(ok({ items: rows.map((row) => ({ ...row, media_url: urls[row.media_key] ?? null, created_at: row.created_at.toISOString() })), page: pageInfo(query, rows.length) }));
  }
  if (query.type === 'reelyx') {
    const rows = await db
      .select({
        id: reelyx_videos.id,
        creator_id: reelyx_videos.creator_id,
        caption: reelyx_videos.caption,
        storage_key: reelyx_videos.storage_key,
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
    const urls = await createSignedReadUrlMap(rows.map((row) => row.storage_key));
    await audit(c, { action: 'admin.content.view', metadata: { type: 'reelyx' } });
    return c.json(ok({ items: rows.map((row) => ({ ...row, video_url: urls[row.storage_key] ?? null, created_at: row.created_at.toISOString() })), page: pageInfo(query, rows.length) }));
  }
  const rows = await db
    .select({
      id: comments.id,
      post_id: comments.post_id,
      author_id: comments.author_id,
      body: comments.body,
      hidden_at: comments.hidden_at,
      removed_at: comments.removed_at,
      created_at: comments.created_at,
    })
    .from(comments)
    .orderBy(desc(comments.created_at))
    .limit(query.limit)
    .offset(query.offset);
  await audit(c, { action: 'admin.content.view', metadata: { type: 'comments' } });
  return c.json(ok({ items: rows.map((row) => ({ ...row, created_at: row.created_at.toISOString() })), page: pageInfo(query, rows.length) }));
});

async function contentTarget(type: string, id: string): Promise<string> {
  const table = type === 'posts' ? posts : type === 'reelyx' ? reelyx_videos : comments;
  const rows = await db.select({ id: table.id }).from(table).where(eq(table.id, id)).limit(1);
  if (!rows[0]) throw fail('NOT_FOUND', 'Content not found.', 404);
  return type;
}

router.post('/content/:type/:id/review', requirePermission('posts.moderate'), async (c) => {
  const user = await requireAuth(c);
  const type = c.req.param('type');
  const id = uuid.parse(c.req.param('id'));
  const body = await readJson(
    c,
    z.object({ status: z.enum(['safe', 'mature', 'removed', 'ready', 'failed']), reason: z.string().max(2000).optional() }),
  );
  await contentTarget(type, id);
  if (type === 'posts') {
    await db.update(posts).set({ sensitive_review_status: body.status as 'safe' | 'mature' | 'removed' }).where(eq(posts.id, id));
  } else if (type === 'reelyx') {
    await db.update(reelyx_videos).set({ processing_status: body.status as 'ready' | 'failed' }).where(eq(reelyx_videos.id, id));
  } else {
    throw fail('INVALID_TARGET', 'Comments cannot be reviewed with a status.', 400);
  }
  await recordModeration(type, id, `review:${body.status}`, user.id, body.reason);
  await notifyQueue('moderation.reviewed', { type, id, status: body.status });
  await audit(c, { action: 'admin.content.review', target_type: type, target_id: id, changes: { status: body.status } });
  return c.json(ok({ reviewed: true }));
});

router.post('/content/:type/:id/hide', requirePermission('posts.moderate'), async (c) => {
  const user = await requireAuth(c);
  const type = c.req.param('type');
  const id = uuid.parse(c.req.param('id'));
  const body = await readJson(c, z.object({ reason: z.string().max(2000).optional() }));
  await contentTarget(type, id);
  if (type === 'posts') await db.update(posts).set({ removed_at: new Date() }).where(eq(posts.id, id));
  else if (type === 'reelyx') await db.update(reelyx_videos).set({ deleted_at: new Date() }).where(eq(reelyx_videos.id, id));
  else await db.update(comments).set({ hidden_at: new Date() }).where(eq(comments.id, id));
  await recordModeration(type, id, 'hide', user.id, body.reason);
  await audit(c, { action: 'admin.content.hide', target_type: type, target_id: id });
  return c.json(ok({ hidden: true }));
});

router.post('/content/:type/:id/restore', requirePermission('posts.restore'), async (c) => {
  const user = await requireAuth(c);
  const type = c.req.param('type');
  const id = uuid.parse(c.req.param('id'));
  await contentTarget(type, id);
  if (type === 'posts') await db.update(posts).set({ removed_at: null, sensitive_review_status: 'safe' }).where(eq(posts.id, id));
  else if (type === 'reelyx') await db.update(reelyx_videos).set({ deleted_at: null, processing_status: 'ready' }).where(eq(reelyx_videos.id, id));
  else await db.update(comments).set({ hidden_at: null, removed_at: null }).where(eq(comments.id, id));
  await recordModeration(type, id, 'restore', user.id, undefined);
  await audit(c, { action: 'admin.content.restore', target_type: type, target_id: id });
  return c.json(ok({ restored: true }));
});

router.post('/content/:type/:id/remove', requirePermission('posts.delete'), async (c) => {
  const user = await requireAuth(c);
  const type = c.req.param('type');
  const id = uuid.parse(c.req.param('id'));
  const body = await readJson(c, z.object({ reason: z.string().max(2000).optional() }));
  await contentTarget(type, id);
  if (type === 'posts') await db.update(posts).set({ removed_at: new Date(), sensitive_review_status: 'removed' }).where(eq(posts.id, id));
  else if (type === 'reelyx') await db.update(reelyx_videos).set({ deleted_at: new Date(), processing_status: 'removed' }).where(eq(reelyx_videos.id, id));
  else await db.update(comments).set({ removed_at: new Date() }).where(eq(comments.id, id));
  await recordModeration(type, id, 'remove', user.id, body.reason);
  await notifyQueue('moderation.removed', { type, id });
  await audit(c, { action: 'admin.content.remove', action_kind: 'delete', target_type: type, target_id: id });
  return c.json(ok({ removed: true }));
});

router.post('/content/:type/:id/feature', requirePermission('reelyx.feature'), async (c) => {
  const user = await requireAuth(c);
  const type = c.req.param('type');
  const id = uuid.parse(c.req.param('id'));
  const body = await readJson(c, z.object({ featured: z.boolean() }));
  await contentTarget(type, id);
  if (type === 'posts') await db.update(posts).set({ is_featured: body.featured }).where(eq(posts.id, id));
  else if (type === 'reelyx') await db.update(reelyx_videos).set({ is_featured: body.featured }).where(eq(reelyx_videos.id, id));
  else throw fail('INVALID_TARGET', 'Comments cannot be featured.', 400);
  await recordModeration(type, id, body.featured ? 'feature' : 'unfeature', user.id, undefined);
  await audit(c, { action: 'admin.content.feature', target_type: type, target_id: id, changes: { featured: body.featured } });
  return c.json(ok({ featured: body.featured }));
});

router.post('/content/:type/:id/note', requirePermission('comments.moderate'), async (c) => {
  const user = await requireAuth(c);
  const type = c.req.param('type');
  const id = uuid.parse(c.req.param('id'));
  const body = await readJson(c, z.object({ note: z.string().min(1).max(4000) }));
  await contentTarget(type, id);
  await recordModeration(type, id, 'note', user.id, body.note);
  await audit(c, { action: 'admin.content.note', target_type: type, target_id: id });
  return c.json(ok({ noted: true }));
});

router.get('/reports', requirePermission('reports.view'), async (c) => {
  const query = readQuery(
    c,
    paginationSchema.extend({ status: z.enum(['open', 'reviewing', 'escalated', 'resolved', 'dismissed']).optional() }),
  );
  const rows = await db
    .select({
      id: reports.id,
      category: reports.category,
      reason: reports.reason,
      priority: reports.priority,
      status: reports.status,
      reporter_id: reports.reporter_id,
      reported_user_id: reports.reported_user_id,
      post_id: reports.post_id,
      reelyx_id: reports.reelyx_id,
      comment_id: reports.comment_id,
      assigned_to: reports.assigned_to,
      created_at: reports.created_at,
    })
    .from(reports)
    .where(query.status ? eq(reports.status, query.status) : undefined)
    .orderBy(desc(reports.created_at))
    .limit(query.limit)
    .offset(query.offset);
  await audit(c, { action: 'admin.reports.view', metadata: { count: rows.length } });
  return c.json(ok({ reports: rows.map((row) => ({ ...row, created_at: row.created_at.toISOString() })), page: pageInfo(query, rows.length) }));
});

router.get('/reports/:id', requirePermission('reports.view'), async (c) => {
  const id = uuid.parse(c.req.param('id'));
  const rows = await db.select().from(reports).where(eq(reports.id, id)).limit(1);
  if (!rows[0]) throw fail('NOT_FOUND', 'Report not found.', 404);
  const notes = await db
    .select({ id: moderation_notes.id, body: moderation_notes.body, author_id: moderation_notes.author_id, created_at: moderation_notes.created_at })
    .from(moderation_notes)
    .where(eq(moderation_notes.report_id, id))
    .orderBy(desc(moderation_notes.created_at));
  await audit(c, { action: 'admin.reports.detail', target_type: 'report', target_id: id });
  return c.json(ok({ report: rows[0], notes }));
});

router.post('/reports/:id/assign', requirePermission('reports.review'), async (c) => {
  const actor = await requireAuth(c);
  const body = await readJson(c, z.object({ assigned_to: uuid.nullable() }));
  const id = uuid.parse(c.req.param('id'));
  await db.update(reports).set({ assigned_to: body.assigned_to, status: 'reviewing' }).where(eq(reports.id, id));
  await recordModeration('report', id, 'assign', actor.id, undefined);
  await audit(c, { action: 'admin.reports.assign', target_type: 'report', target_id: id });
  return c.json(ok({ assigned: true }));
});

router.post('/reports/:id/priority', requirePermission('reports.review'), async (c) => {
  const body = await readJson(c, z.object({ priority: z.enum(['low', 'normal', 'high', 'urgent']) }));
  const id = uuid.parse(c.req.param('id'));
  await db.update(reports).set({ priority: body.priority }).where(eq(reports.id, id));
  await audit(c, { action: 'admin.reports.priority', target_type: 'report', target_id: id, changes: { priority: body.priority } });
  return c.json(ok({ priority: body.priority }));
});

router.post('/reports/:id/note', requirePermission('reports.review'), async (c) => {
  const actor = await requireAuth(c);
  const body = await readJson(c, z.object({ note: z.string().min(1).max(4000) }));
  const id = uuid.parse(c.req.param('id'));
  await db.insert(moderation_notes).values({ report_id: id, author_id: actor.id, body: body.note });
  await audit(c, { action: 'admin.reports.note', target_type: 'report', target_id: id });
  return c.json(ok({ noted: true }));
});

async function setReportStatus(c: Parameters<typeof requireAuth>[0], id: string, status: 'escalated' | 'resolved' | 'dismissed', notes?: string): Promise<void> {
  const actor = await requireAuth(c);
  await db
    .update(reports)
    .set({
      status,
      resolution_notes: notes ?? null,
      resolved_at: status === 'resolved' || status === 'dismissed' ? new Date() : null,
    })
    .where(eq(reports.id, id));
  await recordModeration('report', id, status, actor.id, notes);
  await notifyQueue('report.status', { report_id: id, status });
  await audit(c, { action: `admin.reports.${status}`, target_type: 'report', target_id: id });
}

router.post('/reports/:id/escalate', requirePermission('reports.escalate'), async (c) => {
  const body = await readJson(c, z.object({ note: z.string().max(2000).optional() }));
  await setReportStatus(c, uuid.parse(c.req.param('id')), 'escalated', body.note);
  return c.json(ok({ escalated: true }));
});

router.post('/reports/:id/resolve', requirePermission('reports.resolve'), async (c) => {
  const body = await readJson(c, z.object({ note: z.string().max(2000).optional() }));
  await setReportStatus(c, uuid.parse(c.req.param('id')), 'resolved', body.note);
  return c.json(ok({ resolved: true }));
});

router.post('/reports/:id/dismiss', requirePermission('reports.resolve'), async (c) => {
  const body = await readJson(c, z.object({ note: z.string().max(2000).optional() }));
  await setReportStatus(c, uuid.parse(c.req.param('id')), 'dismissed', body.note);
  return c.json(ok({ dismissed: true }));
});

router.get('/tickets', requirePermission('support.view'), async (c) => {
  const query = readQuery(c, paginationSchema.extend({ status: z.enum(['open', 'pending', 'resolved', 'closed']).optional() }));
  const rows = await db
    .select({
      id: support_tickets.id,
      subject: support_tickets.subject,
      status: support_tickets.status,
      priority: support_tickets.priority,
      user_id: support_tickets.user_id,
      assigned_to: support_tickets.assigned_to,
      category_id: support_tickets.category_id,
      created_at: support_tickets.created_at,
      updated_at: support_tickets.updated_at,
    })
    .from(support_tickets)
    .where(query.status ? eq(support_tickets.status, query.status) : undefined)
    .orderBy(desc(support_tickets.updated_at))
    .limit(query.limit)
    .offset(query.offset);
  await audit(c, { action: 'admin.tickets.view', metadata: { count: rows.length } });
  return c.json(ok({ tickets: rows.map((row) => ({ ...row, created_at: row.created_at.toISOString(), updated_at: row.updated_at.toISOString() })), page: pageInfo(query, rows.length) }));
});

router.get('/tickets/:id', requirePermission('support.view'), async (c) => {
  const id = uuid.parse(c.req.param('id'));
  const rows = await db.select().from(support_tickets).where(eq(support_tickets.id, id)).limit(1);
  if (!rows[0]) throw fail('NOT_FOUND', 'Ticket not found.', 404);
  const category = rows[0].category_id
    ? await db.select({ id: support_categories.id, name: support_categories.name, slug: support_categories.slug }).from(support_categories).where(eq(support_categories.id, rows[0].category_id)).limit(1)
    : [];
  await audit(c, { action: 'admin.tickets.detail', target_type: 'ticket', target_id: id });
  return c.json(ok({ ticket: rows[0], category: category[0] ?? null }));
});

router.post('/tickets/:id/assign', requirePermission('support.assign'), async (c) => {
  const body = await readJson(c, z.object({ assigned_to: uuid.nullable(), priority: z.enum(['low', 'normal', 'high', 'urgent']).optional() }));
  const id = uuid.parse(c.req.param('id'));
  await db
    .update(support_tickets)
    .set({ assigned_to: body.assigned_to, ...(body.priority ? { priority: body.priority } : {}), updated_at: new Date() })
    .where(eq(support_tickets.id, id));
  await publishToPermissionHolders('support.view', 'ticket.assigned', { ticket_id: id, assigned_to: body.assigned_to });
  await audit(c, { action: 'admin.tickets.assign', target_type: 'ticket', target_id: id });
  return c.json(ok({ assigned: true }));
});

async function addTicketMessage(c: Parameters<typeof requireAuth>[0], id: string, bodyText: string, internal: boolean): Promise<void> {
  const actor = await requireAuth(c);
  const ticket = await db.select({ user_id: support_tickets.user_id }).from(support_tickets).where(eq(support_tickets.id, id)).limit(1);
  if (!ticket[0]) throw fail('NOT_FOUND', 'Ticket not found.', 404);
  await db.insert(support_messages).values({
    ticket_id: id,
    author_id: actor.id,
    author_role: 'admin',
    body: bodyText,
    is_internal: internal,
  });
  await db.update(support_tickets).set({ updated_at: new Date() }).where(eq(support_tickets.id, id));
  if (!internal) publish(ticket[0].user_id, 'ticket.message', { ticket_id: id });
  await audit(c, { action: internal ? 'admin.tickets.internal_note' : 'admin.tickets.reply', target_type: 'ticket', target_id: id });
}

router.post('/tickets/:id/reply', requirePermission('support.reply'), async (c) => {
  const body = await readJson(c, z.object({ body: z.string().min(1).max(8000) }));
  await addTicketMessage(c, uuid.parse(c.req.param('id')), body.body, false);
  return c.json(ok({ replied: true }));
});

router.post('/tickets/:id/internal-note', requirePermission('support.view'), async (c) => {
  const body = await readJson(c, z.object({ body: z.string().min(1).max(8000) }));
  await addTicketMessage(c, uuid.parse(c.req.param('id')), body.body, true);
  return c.json(ok({ noted: true }));
});

router.post('/tickets/:id/status', requirePermission('support.resolve'), async (c) => {
  const body = await readJson(c, z.object({ status: z.enum(['open', 'in_progress', 'waiting_for_user', 'escalated', 'resolved', 'closed']) }));
  const dbStatus = body.status === 'open' ? 'open' : body.status === 'resolved' ? 'resolved' : body.status === 'closed' ? 'closed' : 'pending';
  const id = uuid.parse(c.req.param('id'));
  await db
    .update(support_tickets)
    .set({
      status: dbStatus,
      updated_at: new Date(),
      ...(body.status === 'resolved' ? { resolved_at: new Date() } : {}),
      ...(body.status === 'closed' ? { closed_at: new Date() } : {}),
    })
    .where(eq(support_tickets.id, id));
  await addTicketMessage(c, id, `status_changed:${body.status}`, false);
  await audit(c, { action: 'admin.tickets.status', target_type: 'ticket', target_id: id, changes: { status: body.status } });
  return c.json(ok({ status: body.status }));
});

router.post('/tickets/:id/escalate', requirePermission('support.resolve'), async (c) => {
  const id = uuid.parse(c.req.param('id'));
  await db.update(support_tickets).set({ status: 'pending', priority: 'urgent', updated_at: new Date() }).where(eq(support_tickets.id, id));
  await addTicketMessage(c, id, 'status_changed:escalated', false);
  await publishToPermissionHolders('support.view', 'ticket.escalated', { ticket_id: id });
  await audit(c, { action: 'admin.tickets.escalate', target_type: 'ticket', target_id: id });
  return c.json(ok({ escalated: true }));
});

router.post('/tickets/:id/resolve', requirePermission('support.resolve'), async (c) => {
  const id = uuid.parse(c.req.param('id'));
  await db.update(support_tickets).set({ status: 'resolved', resolved_at: new Date(), updated_at: new Date() }).where(eq(support_tickets.id, id));
  await addTicketMessage(c, id, 'status_changed:resolved', false);
  await audit(c, { action: 'admin.tickets.resolve', target_type: 'ticket', target_id: id });
  return c.json(ok({ resolved: true }));
});

router.get('/notifications', requirePermission('notifications.view'), async (c) => {
  const query = readQuery(c, paginationSchema);
  const rows = await db
    .select({
      id: notifications.id,
      user_id: notifications.user_id,
      type: notifications.type,
      title: notifications.title,
      body: notifications.body,
      read_at: notifications.read_at,
      created_at: notifications.created_at,
    })
    .from(notifications)
    .orderBy(desc(notifications.created_at))
    .limit(query.limit)
    .offset(query.offset);
  await audit(c, { action: 'admin.notifications.view', metadata: { count: rows.length } });
  return c.json(ok({ notifications: rows.map((row) => ({ ...row, created_at: row.created_at.toISOString() })), page: pageInfo(query, rows.length) }));
});

router.post('/notifications/create', requirePermission('notifications.create'), async (c) => {
  const actor = await requireAuth(c);
  const body = await readJson(
    c,
    z.object({
      user_ids: z.array(uuid).max(1000).optional(),
      all_users: z.boolean().default(false),
      type: z.string().min(2).max(100),
      title: z.string().min(1).max(200),
      message: z.string().min(1).max(4000),
      channels: z.array(z.enum(['in_app', 'email'])).min(1).default(['in_app']),
    }),
  );
  const recipients = body.all_users
    ? (await db.select({ id: users.id }).from(users).where(isNull(users.deleted_at)).limit(10_000)).map((row) => row.id)
    : (body.user_ids ?? []);
  const created: string[] = [];
  for (const userId of recipients) {
    const inserted = await db
      .insert(notifications)
      .values({ user_id: userId, type: body.type, title: body.title, body: body.message, data: { created_by: actor.id } })
      .returning({ id: notifications.id });
    const notificationId = inserted[0]!.id;
    created.push(notificationId);
    for (const channel of body.channels) {
      const delivery = await db
        .insert(notification_deliveries)
        .values({ notification_id: notificationId, user_id: userId, channel, status: 'pending' })
        .returning({ id: notification_deliveries.id });
      await enqueueJob('notification_delivery', { delivery_id: delivery[0]!.id });
    }
    publish(userId, 'notification', { notification_id: notificationId, title: body.title });
  }
  await audit(c, { action: 'admin.notifications.create', metadata: { recipients: recipients.length } });
  return c.json(ok({ created: created.length }), 201);
});

router.post('/notifications/send', requirePermission('notifications.send'), async (c) => {
  const body = await readJson(
    c,
    z.object({
      title: z.string().min(1).max(200),
      body: z.string().max(4000),
      audience: z.object({ all: z.boolean().default(false), user_ids: z.array(uuid).max(1000).optional() }),
      scheduled_for: z.coerce.date().optional(),
      template_key: z.string().max(100).optional(),
    }),
  );
  const actor = await requireAuth(c);
  const inserted = await db
    .insert(announcements)
    .values({
      title: body.title,
      body: body.body,
      audience: body.audience,
      template_key: body.template_key,
      status: body.scheduled_for ? 'scheduled' : 'draft',
      scheduled_for: body.scheduled_for,
      created_by: actor.id,
    })
    .returning({ id: announcements.id });
  await enqueueJob('scheduled_announcement', { announcement_id: inserted[0]!.id }, body.scheduled_for ?? new Date());
  await audit(c, { action: 'admin.notifications.send', target_type: 'announcement', target_id: inserted[0]!.id });
  return c.json(ok({ id: inserted[0]!.id, scheduled_for: body.scheduled_for?.toISOString() ?? null }), 201);
});

router.delete('/notifications/:id', requirePermission('notifications.manage'), async (c) => {
  const id = uuid.parse(c.req.param('id'));
  await db.delete(notifications).where(eq(notifications.id, id));
  await audit(c, { action: 'admin.notifications.delete', action_kind: 'delete', target_type: 'notification', target_id: id });
  return c.json(ok({ deleted: true }));
});

router.get('/notifications/templates', requirePermission('notifications.view'), async (c) => {
  const rows = await db.select().from(notification_templates).orderBy(desc(notification_templates.updated_at));
  await audit(c, { action: 'admin.notifications.templates.view' });
  return c.json(ok({ templates: rows }));
});

router.post('/notifications/templates', requirePermission('notifications.manage'), async (c) => {
  const body = await readJson(
    c,
    z.object({ key: z.string().min(1).max(100), title: z.string().min(1), body: z.string().max(4000).optional(), type: z.string().max(100).optional() }),
  );
  await db
    .insert(notification_templates)
    .values({ key: body.key, title: body.title, body: body.body, type: body.type })
    .onConflictDoUpdate({
      target: notification_templates.key,
      set: { title: body.title, body: body.body, type: body.type, updated_at: new Date() },
    });
  await audit(c, { action: 'admin.notifications.templates.set', target_type: 'template', target_id: body.key });
  return c.json(ok({ saved: true }));
});

router.get('/audit', requirePermission('audit_logs.view'), async (c) => {
  const query = readQuery(
    c,
    paginationSchema.extend({ actor_id: uuid.optional(), action: z.string().max(100).optional() }),
  );
  const rows = await db
    .select({
      id: admin_audit_logs.id,
      actor_id: admin_audit_logs.actor_id,
      action: admin_audit_logs.action,
      action_kind: admin_audit_logs.action_kind,
      target_type: admin_audit_logs.target_type,
      target_id: admin_audit_logs.target_id,
      metadata: admin_audit_logs.metadata,
      ip_address: admin_audit_logs.ip_address,
      created_at: admin_audit_logs.created_at,
    })
    .from(admin_audit_logs)
    .where(and(query.actor_id ? eq(admin_audit_logs.actor_id, query.actor_id) : undefined, query.action ? eq(admin_audit_logs.action, query.action) : undefined))
    .orderBy(desc(admin_audit_logs.created_at))
    .limit(query.limit)
    .offset(query.offset);
  return c.json(ok({ logs: rows.map((row) => ({ ...row, created_at: row.created_at.toISOString() })), page: pageInfo(query, rows.length) }));
});

router.get('/settings', requirePermission('settings.view'), async (c) => {
  const settings = await db.select().from(platform_settings);
  const flags = await db.select().from(feature_flags);
  await audit(c, { action: 'admin.settings.view' });
  return c.json(ok({ settings, feature_flags: flags }));
});

router.post('/settings', requirePermission('settings.manage'), async (c) => {
  const actor = await requireAuth(c);
  const body = await readJson(
    c,
    z.object({
      key: z.string().min(1).max(100),
      value: z.record(z.string(), z.unknown()),
      description: z.string().max(2000).optional(),
      feature_flag: z.boolean().optional(),
      enabled: z.boolean().optional(),
    }),
  );
  if (body.feature_flag) {
    await db
      .insert(feature_flags)
      .values({ key: body.key, enabled: body.enabled ?? false })
      .onConflictDoUpdate({ target: feature_flags.key, set: { enabled: body.enabled ?? false, updated_at: new Date() } });
  } else {
    await db
      .insert(platform_settings)
      .values({ key: body.key, value: body.value, description: body.description, updated_by: actor.id })
      .onConflictDoUpdate({
        target: platform_settings.key,
        set: { value: body.value, description: body.description, updated_by: actor.id, updated_at: new Date() },
      });
  }
  await audit(c, { action: 'admin.settings.set', target_type: 'setting', target_id: body.key, changes: { key: body.key } });
  return c.json(ok({ saved: true }));
});

router.get('/admins', requirePermission('admins.view'), async (c) => {
  const query = parseAdminList(c);
  const rows = await db
    .select({
      user_id: admin_user_roles.user_id,
      role_key: admin_user_roles.role_key,
      is_active: admin_user_roles.is_active,
      assigned_by: admin_user_roles.assigned_by,
      created_at: admin_user_roles.created_at,
      email: users.email,
      username: users.username,
      display_name: users.display_name,
      account_status: users.account_status,
      avatar_url: profiles.avatar_url,
      label: admin_roles.label,
    })
    .from(admin_user_roles)
    .innerJoin(admin_roles, eq(admin_roles.key, admin_user_roles.role_key))
    .innerJoin(users, eq(users.id, admin_user_roles.user_id))
    .leftJoin(profiles, eq(profiles.id, users.id))
    .where(query.role_key ? eq(admin_user_roles.role_key, query.role_key) : undefined)
    .orderBy(desc(admin_user_roles.created_at))
    .limit(query.limit)
    .offset(query.offset);
  await audit(c, { action: 'admin.admins.view', metadata: { count: rows.length } });
  return c.json(ok({ admins: rows.map((row) => ({ ...row, created_at: row.created_at.toISOString() })), page: pageInfo(query, rows.length) }));
});

function parseAdminList(c: Parameters<typeof readQuery>[0]) {
  return readQuery(c, paginationSchema.extend({ role_key: z.string().max(64).optional() }));
}

router.post('/admins/create', requirePermission('admins.create'), async (c) => {
  const actor = await requireAuth(c);
  const access = await getAdminAccess(actor.id);
  const body = await readJson(c, z.object({ user_id: uuid, role_key: z.string().min(2).max(64) }));
  if (body.role_key === 'super_admin' && access?.role !== 'super_admin') {
    throw fail('FORBIDDEN', 'Only a Super Admin can assign the Super Admin role.', 403);
  }
  await assertAdminTargetModifiable(actor.id, body.user_id);
  const role = await db.select({ key: admin_roles.key }).from(admin_roles).where(eq(admin_roles.key, body.role_key)).limit(1);
  if (!role[0]) throw fail('INVALID_ROLE', 'Role not found.', 404);
  await db
    .insert(admin_user_roles)
    .values({ user_id: body.user_id, role_key: body.role_key, assigned_by: actor.id, is_active: true })
    .onConflictDoUpdate({ target: [admin_user_roles.user_id, admin_user_roles.role_key], set: { is_active: true, assigned_by: actor.id, updated_at: new Date() } });
  await audit(c, { action: 'admin.admins.create', action_kind: 'role_change', target_type: 'user', target_id: body.user_id, changes: { role_key: body.role_key } });
  return c.json(ok({ assigned: true }), 201);
});

router.post('/admins/edit', requirePermission('admins.edit'), async (c) => {
  const actor = await requireAuth(c);
  const body = await readJson(
    c,
    z.object({ user_id: uuid, from_role_key: z.string().max(64), to_role_key: z.string().max(64) }),
  );
  await assertAdminTargetModifiable(actor.id, body.user_id);
  if (body.from_role_key === 'super_admin' || body.to_role_key === 'super_admin') {
    await assertNotLastSuperAdmin(body.user_id);
  }
  await db
    .update(admin_user_roles)
    .set({ role_key: body.to_role_key, updated_at: new Date() })
    .where(and(eq(admin_user_roles.user_id, body.user_id), eq(admin_user_roles.role_key, body.from_role_key)));
  await audit(c, { action: 'admin.admins.edit', action_kind: 'role_change', target_type: 'user', target_id: body.user_id, changes: { from: body.from_role_key, to: body.to_role_key } });
  return c.json(ok({ updated: true }));
});

router.post('/admins/deactivate', requirePermission('admins.deactivate'), async (c) => {
  const actor = await requireAuth(c);
  const body = await readJson(c, z.object({ user_id: uuid, role_key: z.string().max(64) }));
  await assertAdminTargetModifiable(actor.id, body.user_id);
  await assertNotLastSuperAdmin(body.user_id);
  await db
    .update(admin_user_roles)
    .set({ is_active: false, updated_at: new Date() })
    .where(and(eq(admin_user_roles.user_id, body.user_id), eq(admin_user_roles.role_key, body.role_key)));
  await audit(c, { action: 'admin.admins.deactivate', target_type: 'user', target_id: body.user_id });
  return c.json(ok({ deactivated: true }));
});

router.post('/admins/reactivate', requirePermission('admins.edit'), async (c) => {
  const actor = await requireAuth(c);
  const body = await readJson(c, z.object({ user_id: uuid, role_key: z.string().max(64) }));
  await assertAdminTargetModifiable(actor.id, body.user_id);
  await db
    .update(admin_user_roles)
    .set({ is_active: true, updated_at: new Date() })
    .where(and(eq(admin_user_roles.user_id, body.user_id), eq(admin_user_roles.role_key, body.role_key)));
  await audit(c, { action: 'admin.admins.reactivate', target_type: 'user', target_id: body.user_id });
  return c.json(ok({ reactivated: true }));
});

router.get('/admins/assignments', requirePermission('admins.view'), async (c) => {
  const id = uuid.parse(readQuery(c, z.object({ user_id: z.string().uuid() })).user_id);
  const roles = await db
    .select({ role_key: admin_user_roles.role_key, is_active: admin_user_roles.is_active })
    .from(admin_user_roles)
    .where(eq(admin_user_roles.user_id, id));
  const overrides = await db
    .select({ permission_key: admin_permission_overrides.permission_key, effect: admin_permission_overrides.effect })
    .from(admin_permission_overrides)
    .where(eq(admin_permission_overrides.user_id, id));
  await audit(c, { action: 'admin.admins.assignments.view', target_type: 'user', target_id: id });
  return c.json(ok({ roles, overrides }));
});

router.post('/admins/assignments', requirePermission('permissions.assign'), async (c) => {
  const actor = await requireAuth(c);
  const body = await readJson(
    c,
    z.object({ user_id: uuid, permission_key: z.string().min(2).max(100), effect: z.enum(['grant', 'revoke']) }),
  );
  await assertAdminTargetModifiable(actor.id, body.user_id);
  if (!PERMISSIONS.includes(body.permission_key as (typeof PERMISSIONS)[number])) {
    throw fail('INVALID_PERMISSION', 'Unknown permission.', 400);
  }
  await db
    .insert(admin_permission_overrides)
    .values({ user_id: body.user_id, permission_key: body.permission_key, effect: body.effect, granted_by: actor.id })
    .onConflictDoUpdate({
      target: [admin_permission_overrides.user_id, admin_permission_overrides.permission_key],
      set: { effect: body.effect, granted_by: actor.id },
    });
  await audit(c, {
    action: body.effect === 'grant' ? 'admin.permissions.grant' : 'admin.permissions.revoke',
    action_kind: body.effect === 'grant' ? 'permission_grant' : 'permission_revoke',
    target_type: 'user',
    target_id: body.user_id,
    metadata: { permission_key: body.permission_key },
  });
  return c.json(ok({ saved: true }));
});

router.get('/roles', requirePermission('roles.view'), async (c) => {
  await ensureRbacSeed();
  const roles = await db.select().from(admin_roles).orderBy(admin_roles.label);
  const permissions = await db.select().from(admin_permissions).orderBy(admin_permissions.key);
  const matrix = await db.select().from(admin_role_permissions);
  await audit(c, { action: 'admin.roles.view' });
  return c.json(ok({ roles, permissions, matrix }));
});

router.post('/roles', requirePermission('roles.create'), async (c) => {
  const body = await readJson(
    c,
    z.object({ key: z.string().min(2).max(64).regex(/^[a-z0-9_]+$/), label: z.string().min(1), description: z.string().max(2000).optional(), permissions: z.array(z.string().max(100)).max(100).default([]) }),
  );
  await db.insert(admin_roles).values({ key: body.key, label: body.label, description: body.description, is_system: false, role: null });
  if (body.permissions.length) {
    await db.insert(admin_role_permissions).values(
      body.permissions.map((permission_key) => ({ role_key: body.key, permission_key })),
    );
  }
  await audit(c, { action: 'admin.roles.create', action_kind: 'create', target_type: 'role', target_id: body.key });
  return c.json(ok({ key: body.key }), 201);
});

router.post('/roles/duplicate', requirePermission('roles.create'), async (c) => {
  const body = await readJson(c, z.object({ from_key: z.string().max(64), key: z.string().min(2).max(64).regex(/^[a-z0-9_]+$/), label: z.string().min(1) }));
  const permissions = await db.select({ permission_key: admin_role_permissions.permission_key }).from(admin_role_permissions).where(eq(admin_role_permissions.role_key, body.from_key));
  await db.insert(admin_roles).values({ key: body.key, label: body.label, is_system: false, role: null });
  if (permissions.length) {
    await db.insert(admin_role_permissions).values(permissions.map((row) => ({ role_key: body.key, permission_key: row.permission_key })));
  }
  await audit(c, { action: 'admin.roles.duplicate', action_kind: 'create', target_type: 'role', target_id: body.key });
  return c.json(ok({ key: body.key }), 201);
});

router.post('/roles/:key/edit', requirePermission('roles.edit'), async (c) => {
  const key = c.req.param('key');
  await assertRoleMutable(key);
  const body = await readJson(c, z.object({ label: z.string().min(1), description: z.string().max(2000).optional() }));
  await db.update(admin_roles).set({ label: body.label, description: body.description }).where(eq(admin_roles.key, key));
  await audit(c, { action: 'admin.roles.edit', target_type: 'role', target_id: key });
  return c.json(ok({ updated: true }));
});

router.post('/roles/:key/delete', requirePermission('roles.delete'), async (c) => {
  const key = c.req.param('key');
  await assertRoleMutable(key);
  await db.delete(admin_roles).where(eq(admin_roles.key, key));
  await audit(c, { action: 'admin.roles.delete', action_kind: 'delete', target_type: 'role', target_id: key });
  return c.json(ok({ deleted: true }));
});

router.get('/roles/:key/permissions', requirePermission('roles.view'), async (c) => {
  const key = c.req.param('key');
  const rows = await db.select({ permission_key: admin_role_permissions.permission_key }).from(admin_role_permissions).where(eq(admin_role_permissions.role_key, key));
  await audit(c, { action: 'admin.roles.permissions.view', target_type: 'role', target_id: key });
  return c.json(ok({ permissions: rows.map((row) => row.permission_key) }));
});

router.post('/roles/:key/permissions', requirePermission('roles.edit'), async (c) => {
  const key = c.req.param('key');
  await assertRoleMutable(key);
  const body = await readJson(c, z.object({ permissions: z.array(z.string().max(100)).max(100) }));
  await db.delete(admin_role_permissions).where(eq(admin_role_permissions.role_key, key));
  if (body.permissions.length) {
    await db.insert(admin_role_permissions).values(body.permissions.map((permission_key) => ({ role_key: key, permission_key })));
  }
  await audit(c, { action: 'admin.roles.permissions.set', target_type: 'role', target_id: key, changes: { count: body.permissions.length } });
  return c.json(ok({ saved: true }));
});

router.get('/security/sessions', requirePermission('security.view'), async (c) => {
  const query = parsePagination(c);
  const rows = await db
    .select({
      id: sessions.id,
      user_id: sessions.userId,
      ipAddress: sessions.ipAddress,
      userAgent: sessions.userAgent,
      expiresAt: sessions.expiresAt,
      createdAt: sessions.createdAt,
      email: users.email,
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .orderBy(desc(sessions.createdAt))
    .limit(query.limit)
    .offset(query.offset);
  await audit(c, { action: 'admin.security.sessions.view' });
  return c.json(ok({ sessions: rows.map((row) => ({ ...row, expiresAt: row.expiresAt.toISOString(), createdAt: row.createdAt.toISOString() })), page: pageInfo(query, rows.length) }));
});

router.get('/security/failed-logins', requirePermission('security.view'), async (c) => {
  const query = parsePagination(c);
  const result = await pool.query<Record<string, unknown>>(
    `SELECT id, event_type, severity, created_at, metadata FROM system_events
      WHERE event_type = 'auth.login_failed' ORDER BY created_at DESC LIMIT $1 OFFSET $2`,
    [query.limit, query.offset],
  );
  const rows = parseRows(result.rows, z.object({ id: z.string().uuid(), event_type: z.string(), severity: z.string(), created_at: z.coerce.date(), metadata: z.unknown() }));
  await audit(c, { action: 'admin.security.failed_logins.view' });
  return c.json(ok({ events: rows.map((row) => ({ ...row, created_at: row.created_at.toISOString() })), page: pageInfo(query, rows.length) }));
});

router.get('/security/events', requirePermission('security.view'), async (c) => {
  const query = readQuery(c, paginationSchema.extend({ event_type: z.string().max(100).optional() }));
  const rows = await db
    .select({ id: system_events.id, event_type: system_events.event_type, severity: system_events.severity, message: system_events.message, metadata: system_events.metadata, created_at: system_events.created_at })
    .from(system_events)
    .where(query.event_type ? eq(system_events.event_type, query.event_type) : undefined)
    .orderBy(desc(system_events.created_at))
    .limit(query.limit)
    .offset(query.offset);
  await audit(c, { action: 'admin.security.events.view' });
  return c.json(ok({ events: rows.map((row) => ({ ...row, created_at: row.created_at.toISOString() })), page: pageInfo(query, rows.length) }));
});

router.post('/security/sessions/:id/revoke', requirePermission('security.manage'), async (c) => {
  const id = uuid.parse(c.req.param('id'));
  await db.delete(sessions).where(eq(sessions.id, id));
  await audit(c, { action: 'admin.security.session.revoke', action_kind: 'delete', target_type: 'session', target_id: id });
  return c.json(ok({ revoked: true }));
});

function parsePagination(c: Parameters<typeof readQuery>[0]) {
  return readQuery(c, paginationSchema);
}

export default router;
