/**
 * Posts routes.
 */

import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../middleware/error';
import type { AuthenticatedRequest } from '../types';
import { eq, desc, and, or, count, sql, inArray } from 'drizzle-orm';
import { randomUUID } from 'crypto';
import * as schema from '@tachireel/shared/db';
import { io } from '../index';

const router = Router();

const createPostSchema = z.object({
  caption: z.string().min(1).max(2000),
  topic: z.string().max(100).optional(),
  mediaType: z.enum(['image', 'video']),
  mediaStorageId: z.string().min(1),
  thumbnailStorageId: z.string().optional(),
  visibility: z.enum(['public', 'followers', 'private']).optional(),
  publishStatus: z.enum(['draft', 'scheduled', 'published', 'failed']).optional(),
  scheduledFor: z.number().optional(),
});

const updatePostSchema = z.object({
  caption: z.string().min(1).max(2000).optional(),
  topic: z.string().max(100).optional(),
  visibility: z.enum(['public', 'followers', 'private']).optional(),
  isPinned: z.boolean().optional(),
});

// GET /posts - Feed (following + for you)
router.get('/', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;

  const cursor = req.query.cursor ? BigInt(req.query.cursor as string) : null;
  const limit = Math.min(Number(req.query.limit) || 20, 50);
  const type = req.query.type as string || 'following';
  const topic = req.query.topic as string;
  const authorFilter = req.query.authorId as string | undefined;

  let where: any = eq(schema.posts.sensitiveReviewStatus, 'safe');

  if (authorFilter) {
    where = and(where, eq(schema.posts.authorId, authorFilter));
  } else if (type === 'following' && userId) {
    // Get followed user IDs
    const followed = await db
      .select({ followedId: schema.follows.followedId })
      .from(schema.follows)
      .where(and(eq(schema.follows.followerId, userId), eq(schema.follows.status, 'accepted')));

    const followedIds = followed.map(f => f.followedId);
    if (followedIds.length === 0) {
      return res.json({ success: true, data: [], meta: { pagination: { cursor: null, limit, hasMore: false, hasPrev: !!cursor } } });
    }
    where = and(where, inArray(schema.posts.authorId, followedIds));
  } else if (type === 'topic' && topic) {
    where = and(where, eq(schema.posts.topic, topic));
  }

  if (cursor) {
    where = and(where, sql`${schema.posts.createdAt} < ${cursor}`);
  }

  const posts = await db
    .select({
      post: schema.posts,
      author: schema.users,
    })
    .from(schema.posts)
    .innerJoin(schema.users, eq(schema.posts.authorId, schema.users.id))
    .where(where)
    .orderBy(desc(schema.posts.createdAt))
    .limit(limit + 1);

  const hasMore = posts.length > limit;
  if (hasMore) posts.pop();

  const nextCursor = posts.length > 0 ? posts[posts.length - 1].post.createdAt : null;

  // Enrich with engagement data
  const postIds = posts.map(p => p.post.id);
  let likes: any[] = [];
  let saved: any[] = [];
  let views: any[] = [];

  if (userId && postIds.length > 0) {
    likes = await db.select().from(schema.postLikes).where(and(eq(schema.postLikes.userId, userId), inArray(schema.postLikes.postId, postIds)));
    saved = await db.select().from(schema.savedPosts).where(and(eq(schema.savedPosts.userId, userId), inArray(schema.savedPosts.postId, postIds)));
    views = await db.select().from(schema.postViews).where(and(eq(schema.postViews.userId, userId), inArray(schema.postViews.postId, postIds), eq(schema.postViews.day, new Date().toISOString().split('T')[0])));
  }

  const likeSet = new Set(likes.map(l => l.postId));
  const savedSet = new Set(saved.map(s => s.postId));
  const viewSet = new Set(views.map(v => v.postId));

  // Get counts
  const likeCounts = await db
    .select({ postId: schema.postLikes.postId, count: count() })
    .from(schema.postLikes)
    .where(inArray(schema.postLikes.postId, postIds))
    .groupBy(schema.postLikes.postId);

  const commentCounts = await db
    .select({ postId: schema.comments.postId, count: count() })
    .from(schema.comments)
    .where(inArray(schema.comments.postId, postIds))
    .groupBy(schema.comments.postId);

  const likeCountMap = Object.fromEntries(likeCounts.map(lc => [lc.postId, lc.count]));
  const commentCountMap = Object.fromEntries(commentCounts.map(cc => [cc.postId, cc.count]));

  const enriched = posts.map(({ post, author }) => ({
    ...post,
    author,
    isLiked: likeSet.has(post.id),
    isSaved: savedSet.has(post.id),
    hasViewed: viewSet.has(post.id),
    likeCount: likeCountMap[post.id] || 0,
    commentCount: commentCountMap[post.id] || 0,
  }));

  res.json({
    success: true,
    data: enriched,
    meta: { pagination: { cursor: nextCursor?.toString(), limit, hasMore, hasPrev: !!cursor } },
  });
}));

// POST /posts - Create post
router.post('/', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const authorId = currentUser[0]?.id;

  const data = createPostSchema.parse(req.body);

  const postId = randomUUID();
  await db.insert(schema.posts).values({
    id: postId,
    authorId: authorId!,
    caption: data.caption,
    topic: data.topic,
    mediaType: data.mediaType,
    mediaStorageId: data.mediaStorageId,
    thumbnailStorageId: data.thumbnailStorageId,
    visibility: data.visibility || 'public',
    publishStatus: data.publishStatus || 'published',
    scheduledFor: data.scheduledFor,
    publishedAt: data.publishStatus === 'published' ? Date.now() : null,
    sensitiveReviewStatus: 'safe', // Auto-approve for now
    createdAt: Date.now(),
    updatedAt: Date.now(),
  });

  const [post] = await db.select().from(schema.posts).where(eq(schema.posts.id, postId)).limit(1);

  // Notify followers via socket
  io.emit('post:created', { post: { ...post, author: { id: authorId } } });

  res.status(201).json({ success: true, data: post });
}));

// GET /posts/liked-ids?postIds=a,b - ids the caller liked
router.get('/liked-ids', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;
  const ids = String(req.query.postIds ?? '').split(',').filter(Boolean);
  if (!userId || ids.length === 0) return res.json({ success: true, data: [] });

  const rows = await db.select({ postId: schema.postLikes.postId }).from(schema.postLikes)
    .where(and(eq(schema.postLikes.userId, userId), inArray(schema.postLikes.postId, ids)));
  res.json({ success: true, data: rows.map((row) => row.postId) });
}));

// GET /posts/saved-ids - ids the caller saved (all, or the requested subset)
router.get('/saved-ids', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;
  const ids = String(req.query.postIds ?? '').split(',').filter(Boolean);
  if (!userId) return res.json({ success: true, data: [] });

  const rows = await db.select({ postId: schema.savedPosts.postId }).from(schema.savedPosts)
    .where(ids.length > 0
      ? and(eq(schema.savedPosts.userId, userId), inArray(schema.savedPosts.postId, ids))
      : eq(schema.savedPosts.userId, userId));
  res.json({ success: true, data: rows.map((row) => row.postId) });
}));

// GET /posts/mine - the caller's own posts
router.get('/mine', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;
  if (!userId) return res.json({ success: true, data: [] });
  const limit = Math.min(Number(req.query.limit) || 50, 100);

  const rows = await db.select({ post: schema.posts, author: schema.users })
    .from(schema.posts)
    .innerJoin(schema.users, eq(schema.posts.authorId, schema.users.id))
    .where(eq(schema.posts.authorId, userId))
    .orderBy(desc(schema.posts.createdAt))
    .limit(limit);

  const postIds = rows.map((row) => row.post.id);
  const likes = postIds.length ? await db.select().from(schema.postLikes).where(and(eq(schema.postLikes.userId, userId), inArray(schema.postLikes.postId, postIds))) : [];
  const likeCounts = postIds.length ? await db.select({ postId: schema.postLikes.postId, count: count() }).from(schema.postLikes).where(inArray(schema.postLikes.postId, postIds)).groupBy(schema.postLikes.postId) : [];
  const commentCounts = postIds.length ? await db.select({ postId: schema.comments.postId, count: count() }).from(schema.comments).where(inArray(schema.comments.postId, postIds)).groupBy(schema.comments.postId) : [];
  const likeSet = new Set(likes.map((like) => like.postId));
  const likeMap = Object.fromEntries(likeCounts.map((row) => [row.postId, row.count]));
  const commentMap = Object.fromEntries(commentCounts.map((row) => [row.postId, row.count]));

  res.json({
    success: true,
    data: rows.map(({ post, author }) => ({
      ...post,
      author,
      isLiked: likeSet.has(post.id),
      likeCount: likeMap[post.id] ?? 0,
      commentCount: commentMap[post.id] ?? 0,
    })),
  });
}));

// GET /posts/my-stats - creator counters for the signed-in account
router.get('/my-stats', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;
  if (!userId) return res.json({ success: true, data: { posts: 0, followers: 0, following: 0, reelyx: 0, likes: 0, comments: 0, views: 0 } });

  const [postCount] = await db.select({ count: count() }).from(schema.posts).where(eq(schema.posts.authorId, userId));
  const [reelyxCount] = await db.select({ count: count() }).from(schema.posts).where(and(eq(schema.posts.authorId, userId), eq(schema.posts.mediaType, 'video')));
  const [followerCount] = await db.select({ count: count() }).from(schema.follows).where(and(eq(schema.follows.followedId, userId), eq(schema.follows.status, 'accepted')));
  const [followingCount] = await db.select({ count: count() }).from(schema.follows).where(and(eq(schema.follows.followerId, userId), eq(schema.follows.status, 'accepted')));
  const myPosts = await db.select({ id: schema.posts.id, shareCount: schema.posts.shareCount }).from(schema.posts).where(eq(schema.posts.authorId, userId));
  const postIds = myPosts.map((row) => row.id);
  const [likesCount] = postIds.length ? await db.select({ count: count() }).from(schema.postLikes).where(inArray(schema.postLikes.postId, postIds)) : [{ count: 0 }];
  const [commentsCount] = postIds.length ? await db.select({ count: count() }).from(schema.comments).where(inArray(schema.comments.postId, postIds)) : [{ count: 0 }];

  res.json({
    success: true,
    data: {
      posts: postCount.count,
      followers: followerCount.count,
      following: followingCount.count,
      reelyx: reelyxCount.count,
      likes: likesCount.count,
      comments: commentsCount.count,
      views: myPosts.reduce((total, row) => total + (row.shareCount ?? 0), 0),
    },
  });
}));

// GET /posts/:postId
router.get('/:postId', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;

  const [result] = await db
    .select({ post: schema.posts, author: schema.users })
    .from(schema.posts)
    .innerJoin(schema.users, eq(schema.posts.authorId, schema.users.id))
    .where(eq(schema.posts.id, req.params.postId))
    .limit(1);

  if (!result) {
    return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Post not found' } });
  }

  const { post, author } = result;

  // Check visibility
  if (post.visibility === 'private' && post.authorId !== userId) {
    return res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'Post is private' } });
  }
  if (post.visibility === 'followers' && post.authorId !== userId) {
    if (userId) {
      const [follow] = await db.select().from(schema.follows).where(and(eq(schema.follows.followerId, userId), eq(schema.follows.followedId, post.authorId), eq(schema.follows.status, 'accepted'))).limit(1);
      if (!follow) {
        return res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'Followers only' } });
      }
    } else {
      return res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'Followers only' } });
    }
  }

  // Get engagement
  const [likeCount] = await db.select({ count: count() }).from(schema.postLikes).where(eq(schema.postLikes.postId, post.id));
  const [commentCount] = await db.select({ count: count() }).from(schema.comments).where(eq(schema.comments.postId, post.id));

  let isLiked = false, isSaved = false, hasViewed = false;
  if (userId) {
    const [like] = await db.select().from(schema.postLikes).where(and(eq(schema.postLikes.postId, post.id), eq(schema.postLikes.userId, userId))).limit(1);
    const [save] = await db.select().from(schema.savedPosts).where(and(eq(schema.savedPosts.postId, post.id), eq(schema.savedPosts.userId, userId))).limit(1);
    const [view] = await db.select().from(schema.postViews).where(and(eq(schema.postViews.postId, post.id), eq(schema.postViews.userId, userId), eq(schema.postViews.day, new Date().toISOString().split('T')[0]))).limit(1);
    isLiked = !!like;
    isSaved = !!save;
    hasViewed = !!view;
  }

  res.json({
    success: true,
    data: {
      ...post,
      author,
      isLiked,
      isSaved,
      hasViewed,
      likeCount: likeCount.count,
      commentCount: commentCount.count,
    },
  });
}));

// PATCH /posts/:postId
router.patch('/:postId', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;

  const data = updatePostSchema.parse(req.body);

  const [post] = await db.select().from(schema.posts).where(eq(schema.posts.id, req.params.postId)).limit(1);
  if (!post) {
    return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Post not found' } });
  }

  if (post.authorId !== userId) {
    return res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'Not authorized' } });
  }

  const updateData: Record<string, unknown> = {};
  if (data.caption !== undefined) updateData.caption = data.caption;
  if (data.topic !== undefined) updateData.topic = data.topic;
  if (data.visibility !== undefined) updateData.visibility = data.visibility;
  if (data.isPinned !== undefined) {
    updateData.isPinned = data.isPinned;
    updateData.pinnedAt = data.isPinned ? Date.now() : null;
  }
  updateData.updatedAt = Date.now();

  await db.update(schema.posts).set(updateData).where(eq(schema.posts.id, post.id));

  const [updated] = await db.select().from(schema.posts).where(eq(schema.posts.id, post.id)).limit(1);

  io.emit('post:updated', { post: updated });

  res.json({ success: true, data: updated });
}));

// DELETE /posts/:postId
router.delete('/:postId', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;

  const [post] = await db.select().from(schema.posts).where(eq(schema.posts.id, req.params.postId)).limit(1);
  if (!post) {
    return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Post not found' } });
  }

  if (post.authorId !== userId) {
    return res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'Not authorized' } });
  }

  await db.delete(schema.posts).where(eq(schema.posts.id, post.id));

  io.emit('post:deleted', { postId: post.id });

  res.json({ success: true, data: { deleted: true } });
}));

// POST /posts/:postId/like
router.post('/:postId/like', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;

  const [post] = await db.select().from(schema.posts).where(eq(schema.posts.id, req.params.postId)).limit(1);
  if (!post) {
    return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Post not found' } });
  }

  const [existing] = await db.select().from(schema.postLikes).where(and(eq(schema.postLikes.postId, post.id), eq(schema.postLikes.userId, userId!))).limit(1);

  if (existing) {
    return res.status(409).json({ success: false, error: { code: 'CONFLICT', message: 'Already liked' } });
  }

  await db.insert(schema.postLikes).values({ id: randomUUID(), postId: post.id, userId: userId!, createdAt: Date.now() });

  const [count] = await db.select({ count: count() }).from(schema.postLikes).where(eq(schema.postLikes.postId, post.id));

  io.to(`user:${post.authorId}`).emit('post:liked', { postId: post.id, userId, likeCount: count.count });

  res.json({ success: true, data: { liked: true, likeCount: count.count } });
}));

// POST /posts/:postId/unlike
router.post('/:postId/unlike', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;

  await db.delete(schema.postLikes).where(and(eq(schema.postLikes.postId, req.params.postId), eq(schema.postLikes.userId, userId!)));

  const [count] = await db.select({ count: count() }).from(schema.postLikes).where(eq(schema.postLikes.postId, req.params.postId));

  const [post] = await db.select({ authorId: schema.posts.authorId }).from(schema.posts).where(eq(schema.posts.id, req.params.postId)).limit(1);

  io.to(`user:${post?.authorId}`).emit('post:unliked', { postId: req.params.postId, userId, likeCount: count.count });

  res.json({ success: true, data: { liked: false, likeCount: count.count } });
}));

// POST /posts/:postId/save
router.post('/:postId/save', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;

  await db.insert(schema.savedPosts).values({ id: randomUUID(), postId: req.params.postId, userId: userId!, createdAt: Date.now() }).onDuplicateKeyUpdate({ set: { createdAt: Date.now() } });

  res.json({ success: true, data: { saved: true } });
}));

// POST /posts/:postId/unsave
router.post('/:postId/unsave', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;

  await db.delete(schema.savedPosts).where(and(eq(schema.savedPosts.postId, req.params.postId), eq(schema.savedPosts.userId, userId!)));

  res.json({ success: true, data: { saved: false } });
}));

// POST /posts/:postId/view
router.post('/:postId/view', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;

  if (!userId) {
    return res.json({ success: true, data: { viewed: true } });
  }

  const today = new Date().toISOString().split('T')[0];

  await db.insert(schema.postViews).values({
    id: randomUUID(),
    postId: req.params.postId,
    userId,
    day: today,
    createdAt: Date.now(),
  }).onDuplicateKeyUpdate({ set: { createdAt: Date.now() } });

  res.json({ success: true, data: { viewed: true } });
}));

// GET /posts/:postId/comments
router.get('/:postId/comments', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const cursor = req.query.cursor ? BigInt(req.query.cursor as string) : null;
  const limit = Math.min(Number(req.query.limit) || 20, 50);

  const where = and(
    eq(schema.comments.postId, req.params.postId),
    cursor ? sql`${schema.comments.createdAt} < ${cursor}` : undefined
  );

  const comments = await db
    .select({ comment: schema.comments, author: schema.users })
    .from(schema.comments)
    .innerJoin(schema.users, eq(schema.comments.authorId, schema.users.id))
    .where(where)
    .orderBy(desc(schema.comments.createdAt))
    .limit(limit + 1);

  const hasMore = comments.length > limit;
  if (hasMore) comments.pop();

  const nextCursor = comments.length > 0 ? comments[comments.length - 1].comment.createdAt : null;

  res.json({
    success: true,
    data: comments.map(({ comment, author }) => ({ ...comment, author })),
    meta: { pagination: { cursor: nextCursor?.toString(), limit, hasMore, hasPrev: !!cursor } },
  });
}));

// POST /posts/:postId/share
router.post('/:postId/share', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const [post] = await db.select().from(schema.posts).where(eq(schema.posts.id, req.params.postId)).limit(1);
  if (!post) {
    return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Post not found' } });
  }

  await db.update(schema.posts).set({ shareCount: sql`${schema.posts.shareCount} + 1` }).where(eq(schema.posts.id, post.id));

  const [updated] = await db.select({ shareCount: schema.posts.shareCount }).from(schema.posts).where(eq(schema.posts.id, post.id)).limit(1);

  res.json({ success: true, data: { shared: true, shareCount: updated.shareCount } });
}));

export { router as postRoutes };
