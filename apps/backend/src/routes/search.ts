/**
 * Search routes.
 */

import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../middleware/error';
import type { AuthenticatedRequest } from '../types';
import { eq, desc, and, or, like, limit, sql } from 'drizzle-orm';
import * as schema from '@tachireel/shared/db';

const router = Router();

const searchSchema = z.object({
  q: z.string().min(1).max(100),
  type: z.enum(['users', 'posts', 'reelyx', 'all']).optional(),
  limit: z.coerce.number().min(1).max(50).optional(),
  cursor: z.string().optional(),
});

// GET /search - Global search
router.get('/', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const { q, type = 'all', limit: limitParam = 20, cursor } = searchSchema.parse(req.query);

  const results: any = { users: [], posts: [], reelyx: [] };

  // Search users
  if (type === 'all' || type === 'users') {
    let where = and(
      or(
        like(schema.users.username, `%${q}%`),
        like(schema.users.displayName, `%${q}%`)
      ),
      eq(schema.users.accountStatus, 'active')
    );

    if (cursor) {
      where = and(where, sql`${schema.users.id} > ${cursor}`);
    }

    const users = await db
      .select({ id: schema.users.id, username: schema.users.username, displayName: schema.users.displayName, avatarUrl: schema.users.avatarUrl })
      .from(schema.users)
      .where(where)
      .orderBy(schema.users.username)
      .limit(limitParam + 1);

    const hasMore = users.length > limitParam;
    if (hasMore) users.pop();

    results.users = users;
    if (hasMore && users.length > 0) {
      results.nextCursor = users[users.length - 1].id;
    }
  }

  // Search posts
  if (type === 'all' || type === 'posts') {
    let where = and(
      like(schema.posts.caption, `%${q}%`),
      eq(schema.posts.sensitiveReviewStatus, 'safe'),
      eq(schema.posts.publishStatus, 'published')
    );

    if (cursor) {
      where = and(where, sql`${schema.posts.id} > ${cursor}`);
    }

    const posts = await db
      .select({ post: schema.posts, author: schema.users })
      .from(schema.posts)
      .innerJoin(schema.users, eq(schema.posts.authorId, schema.users.id))
      .where(where)
      .orderBy(desc(schema.posts.createdAt))
      .limit(limitParam + 1);

    const hasMore = posts.length > limitParam;
    if (hasMore) posts.pop();

    results.posts = posts.map(({ post, author }) => ({ ...post, author }));
  }

  // Search reelyx (videos)
  if (type === 'all' || type === 'reelyx') {
    let where = and(
      like(schema.posts.caption, `%${q}%`),
      eq(schema.posts.mediaType, 'video'),
      eq(schema.posts.sensitiveReviewStatus, 'safe'),
      eq(schema.posts.publishStatus, 'published')
    );

    if (cursor) {
      where = and(where, sql`${schema.posts.id} > ${cursor}`);
    }

    const reelyx = await db
      .select({ post: schema.posts, author: schema.users })
      .from(schema.posts)
      .innerJoin(schema.users, eq(schema.posts.authorId, schema.users.id))
      .where(where)
      .orderBy(desc(schema.posts.createdAt))
      .limit(limitParam + 1);

    const hasMore = reelyx.length > limitParam;
    if (hasMore) reelyx.pop();

    results.reelyx = reelyx.map(({ post, author }) => ({ ...post, author }));
  }

  res.json({ success: true, data: results });
}));

// GET /search/users - Search users only
router.get('/users', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const { q, limit: limitParam = 20, cursor } = searchSchema.parse(req.query);

  let where = and(
    or(
      like(schema.users.username, `%${q}%`),
      like(schema.users.displayName, `%${q}%`)
    ),
    eq(schema.users.accountStatus, 'active')
  );

  if (cursor) {
    where = and(where, sql`${schema.users.id} > ${cursor}`);
  }

  const users = await db
    .select({ id: schema.users.id, username: schema.users.username, displayName: schema.users.displayName, avatarUrl: schema.users.avatarUrl })
    .from(schema.users)
    .where(where)
    .orderBy(schema.users.username)
    .limit(limitParam + 1);

  const hasMore = users.length > limitParam;
  if (hasMore) users.pop();

  const nextCursor = users.length > 0 ? users[users.length - 1].id : null;

  res.json({
    success: true,
    data: users,
    meta: { pagination: { cursor: nextCursor, limit: limitParam, hasMore, hasPrev: !!cursor } },
  });
}));

// GET /search/posts - Search posts only
router.get('/posts', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;
  const { q, limit: limitParam = 20, cursor } = searchSchema.parse(req.query);

  let where = and(
    like(schema.posts.caption, `%${q}%`),
    eq(schema.posts.sensitiveReviewStatus, 'safe'),
    eq(schema.posts.publishStatus, 'published')
  );

  if (cursor) {
    where = and(where, sql`${schema.posts.id} > ${cursor}`);
  }

  const posts = await db
    .select({ post: schema.posts, author: schema.users })
    .from(schema.posts)
    .innerJoin(schema.users, eq(schema.posts.authorId, schema.users.id))
    .where(where)
    .orderBy(desc(schema.posts.createdAt))
    .limit(limitParam + 1);

  const hasMore = posts.length > limitParam;
  if (hasMore) posts.pop();

  const nextCursor = posts.length > 0 ? posts[posts.length - 1].post.id : null;

  // Enrich with engagement
  const postIds = posts.map(p => p.post.id);
  let likeSet = new Set<string>();
  let savedSet = new Set<string>();

  if (userId && postIds.length > 0) {
    const likes = await db.select().from(schema.postLikes).where(and(eq(schema.postLikes.userId, userId), sql`${schema.postLikes.postId} IN (${postIds.map(() => '?').join(',')})`, ...postIds));
    const saved = await db.select().from(schema.savedPosts).where(and(eq(schema.savedPosts.userId, userId), sql`${schema.savedPosts.postId} IN (${postIds.map(() => '?').join(',')})`, ...postIds));
    likeSet = new Set(likes.map(l => l.postId));
    savedSet = new Set(saved.map(s => s.postId));
  }

  const enriched = posts.map(({ post, author }) => ({
    ...post,
    author,
    isLiked: likeSet.has(post.id),
    isSaved: savedSet.has(post.id),
    likeCount: 0, // Would need separate query
    commentCount: 0,
  }));

  res.json({
    success: true,
    data: enriched,
    meta: { pagination: { cursor: nextCursor, limit: limitParam, hasMore, hasPrev: !!cursor } },
  });
}));

// GET /search/reelyx - Search reelyx only
router.get('/reelyx', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const { q, limit: limitParam = 20, cursor } = searchSchema.parse(req.query);

  let where = and(
    like(schema.posts.caption, `%${q}%`),
    eq(schema.posts.mediaType, 'video'),
    eq(schema.posts.sensitiveReviewStatus, 'safe'),
    eq(schema.posts.publishStatus, 'published')
  );

  if (cursor) {
    where = and(where, sql`${schema.posts.id} > ${cursor}`);
  }

  const reelyx = await db
    .select({ post: schema.posts, author: schema.users })
    .from(schema.posts)
    .innerJoin(schema.users, eq(schema.posts.authorId, schema.users.id))
    .where(where)
    .orderBy(desc(schema.posts.createdAt))
    .limit(limitParam + 1);

  const hasMore = reelyx.length > limitParam;
  if (hasMore) reelyx.pop();

  const nextCursor = reelyx.length > 0 ? reelyx[reelyx.length - 1].post.id : null;

  res.json({
    success: true,
    data: reelyx.map(({ post, author }) => ({ ...post, author })),
    meta: { pagination: { cursor: nextCursor, limit: limitParam, hasMore, hasPrev: !!cursor } },
  });
}));

export { router as searchRoutes };
