import { and, desc, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { requireAuth } from '../auth';
import { db } from '../db/client';
import { reports } from '../db/schema';
import { fail, ok, pageInfo, paginationSchema, readJson, readQuery, type AppEnv } from '../http';
import { publishToPermissionHolders } from '../services/events';

const router = new Hono<AppEnv>();

const requestedCategories = [
  'harassment',
  'bullying',
  'spam',
  'impersonation',
  'inappropriate_content',
  'copyright',
  'threats',
  'other',
] as const;

type RequestedCategory = (typeof requestedCategories)[number];

const dbCategory: Record<RequestedCategory, 'harassment' | 'spam' | 'other' | 'sexual' | 'copyright' | 'violence'> = {
  harassment: 'harassment',
  bullying: 'harassment',
  spam: 'spam',
  impersonation: 'other',
  inappropriate_content: 'sexual',
  copyright: 'copyright',
  threats: 'violence',
  other: 'other',
};

router.post('/', async (c) => {
  const user = await requireAuth(c);
  const body = await readJson(
    c,
    z.object({
      category: z.enum(requestedCategories),
      reason: z.string().min(5).max(4000),
      reported_user_id: z.string().uuid().optional(),
      post_id: z.string().uuid().optional(),
      reelyx_id: z.string().uuid().optional(),
      comment_id: z.string().uuid().optional(),
    }),
  );
  const targets = [body.reported_user_id, body.post_id, body.reelyx_id, body.comment_id].filter(Boolean);
  if (targets.length !== 1) {
    throw fail('INVALID_REPORT', 'Exactly one report target is required.', 400);
  }
  const inserted = await db
    .insert(reports)
    .values({
      reporter_id: user.id,
      reported_user_id: body.reported_user_id,
      post_id: body.post_id,
      reelyx_id: body.reelyx_id,
      comment_id: body.comment_id,
      category: dbCategory[body.category],
      reason: body.reason,
      status: 'open',
      priority: 'normal',
    })
    .returning({ id: reports.id });
  await publishToPermissionHolders('reports.view', 'report.created', {
    report_id: inserted[0]!.id,
    category: body.category,
  });
  return c.json(ok({ id: inserted[0]!.id, status: 'open' }), 201);
});

router.get('/mine', async (c) => {
  const user = await requireAuth(c);
  const query = readQuery(c, paginationSchema);
  const rows = await db
    .select({
      id: reports.id,
      category: reports.category,
      reason: reports.reason,
      status: reports.status,
      created_at: reports.created_at,
      resolved_at: reports.resolved_at,
    })
    .from(reports)
    .where(and(eq(reports.reporter_id, user.id)))
    .orderBy(desc(reports.created_at))
    .limit(query.limit)
    .offset(query.offset);
  return c.json(
    ok({
      reports: rows.map((row) => ({
        ...row,
        created_at: row.created_at.toISOString(),
        resolved_at: row.resolved_at?.toISOString() ?? null,
      })),
      page: pageInfo(query, rows.length),
    }),
  );
});

export default router;
