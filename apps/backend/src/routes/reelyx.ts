/**
 * Reelyx (short video) routes.
 * Similar to posts but video-specific.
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

const createReelyxSchema = z.object({
  caption: z.string().min(1).max(2000),
  mediaStorageId: z.string().min(1),
  thumbnailStorageId: z.string().optional(),
});

// GET /reelyx/feed - Smart feed
router.get('/feed', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;

  const cursor = req.query.cursor ? BigInt(req.query.cursor as string) : null;
  const limit = Math.min(Number(req.query.limit) || 10, 20);
  const excludeIds = req.query.excludeIds ? (req.query.excludeIds as string).split(',') : [];

  // Build smart feed query - for now simple chronological
  let where = and(
    eq(schema.posts.mediaType, 'video'),
    eq(schema.posts.sensitiveReviewStatus, 'safe'),
    eq(schema.posts.publishStatus, 'published')
  );

  if (excludeIds.length > 0) {
    where = and(where, sql`${schema.posts.id} NOT IN (${excludeIds.map(() => '?').join(',')})`, ...excludeIds);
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

  // Enrich with engagement
  const postIds = posts.map(p => p.post.id);
  let likes: any[] = [];
  let saved: any[] = [];
  let followed: any[] = [];
  let requested: any[] = [];

  if (userId && postIds.length > 0) {
    likes = await db.select().from(schema.postLikes).where(and(eq(schema.postLikes.userId, userId), inArray(schema.postLikes.postId, postIds)));
    saved = await db.select().from(schema.savedPosts).where(and(eq(schema.savedPosts.userId, userId), inArray(schema.savedPosts.postId, postIds)));

    const authorIds = [...new Set(posts.map(p => p.post.authorId))];
    followed = await db.select().from(schema.follows).where(and(eq(schema.follows.followerId, userId), inArray(schema.follows.followedId, authorIds), eq(schema.follows.status, 'accepted')));
    requested = await db.select().from(schema.follows).where(and(eq(schema.follows.followerId, userId), inArray(schema.follows.followedId, authorIds), eq(schema.follows.status, 'pending')));
  }

  const likeSet = new Set(likes.map(l => l.postId));
  const savedSet = new Set(saved.map(s => s.postId));
  const followedSet = new Set(followed.map(f => f.followedId));
  const requestedSet = new Set(requested.map(r => r.followedId));

  // Get counts
  const likeCounts = await db.select({ postId: schema.postLikes.postId, count: count() }).from(schema.postLikes).where(inArray(schema.postLikes.postId, postIds)).groupBy(schema.postLikes.postId);
  const commentCounts = await db.select({ postId: schema.comments.postId, count: count() }).from(schema.comments).where(inArray(schema.comments.postId, postIds)).groupBy(schema.comments.postId);
  const viewCounts = await db.select({ postId: schema.postViews.postId, count: count() }).from(schema.postViews).where(and(inArray(schema.postViews.postId, postIds), eq(schema.postViews.day, new Date().toISOString().split('T')[0]))).groupBy(schema.postViews.postId);
  const shareCounts = await db.select({ postId: schema.posts.id, shareCount: schema.posts.shareCount }).from(schema.posts).where(inArray(schema.posts.id, postIds));

  const likeCountMap = Object.fromEntries(likeCounts.map(lc => [lc.postId, lc.count]));
  const commentCountMap = Object.fromEntries(commentCounts.map(cc => [cc.postId, cc.count]));
  const viewCountMap = Object.fromEntries(viewCounts.map(vc => [vc.postId, vc.count]));
  const shareCountMap = Object.fromEntries(shareCounts.map(sc => [sc.postId, sc.shareCount]));

  // Get follower counts for authors
  const authorIds = [...new Set(posts.map(p => p.post.authorId))];
  const followerCounts = await db.select({ followedId: schema.follows.followedId, count: count() }).from(schema.follows).where(and(inArray(schema.follows.followedId, authorIds), eq(schema.follows.status, 'accepted'))).groupBy(schema.follows.followedId);
  const followerCountMap = Object.fromEntries(followerCounts.map(fc => [fc.followedId, fc.count]));

  const enriched = posts.map(({ post, author }) => ({
    ...post,
    author,
    isLiked: likeSet.has(post.id),
    isSaved: savedSet.has(post.id),
    isFollowed: followedSet.has(post.authorId),
    isRequested: requestedSet.has(post.authorId),
    likeCount: likeCountMap[post.id] || 0,
    commentCount: commentCountMap[post.id] || 0,
    viewCount: viewCountMap[post.id] || 0,
    shareCount: shareCountMap[post.id] || 0,
    followerCount: followerCountMap[post.authorId] || 0,
  }));

  res.json({
    success: true,
    data: enriched,
    meta: { pagination: { cursor: nextCursor?.toString(), limit, hasMore, hasPrev: !!cursor } },
  });
}));

// GET /reelyx/:videoId
router.get('/:videoId', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;

  const [result] = await db
    .select({ post: schema.posts, author: schema.users })
    .from(schema.posts)
    .innerJoin(schema.users, eq(schema.posts.authorId, schema.users.id))
    .where(and(eq(schema.posts.id, req.params.videoId), eq(schema.posts.mediaType, 'video')))
    .limit(1);

  if (!result) {
    return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Reelyx not found' } });
  }

  const { post, author } = result;

  // Get engagement (same as feed)
  const likeCounts = await db.select({ postId: schema.postLikes.postId, count: count() }).from(schema.postLikes).where(eq(schema.postLikes.postId, post.id));
  const commentCounts = await db.select({ postId: schema.comments.postId, count: count() }).from(schema.comments).where(eq(schema.comments.postId, post.id));
  const viewCounts = await db.select({ postId: schema.postViews.postId, count: count() }).from(schema.postViews).where(and(eq(schema.postViews.postId, post.id), eq(schema.postViews.day, new Date().toISOString().split('T')[0])));
  const shareCounts = await db.select({ postId: schema.posts.id, shareCount: schema.posts.shareCount }).from(schema.posts).where(eq(schema.posts.id, post.id));
  const followerCounts = await db.select({ followedId: schema.follows.followedId, count: count() }).from(schema.follows).where(and(eq(schema.follows.followedId, post.authorId), eq(schema.follows.status, 'accepted')));

  let isLiked = false, isSaved = false, isFollowed = false, isRequested = false;
  if (userId) {
    const [like] = await db.select().from(schema.postLikes).where(and(eq(schema.postLikes.postId, post.id), eq(schema.postLikes.userId, userId))).limit(1);
    const [save] = await db.select().from(schema.savedPosts).where(and(eq(schema.savedPosts.postId, post.id), eq(schema.savedPosts.userId, userId))).limit(1);
    const [follow] = await db.select().from(schema.follows).where(and(eq(schema.follows.followerId, userId), eq(schema.follows.followedId, post.authorId))).limit(1);
    isLiked = !!like;
    isSaved = !!save;
    isFollowed = follow?.status === 'accepted';
    isRequested = follow?.status === 'pending';
  }

  res.json({
    success: true,
    data: {
      ...post,
      author,
      isLiked,
      isSaved,
      isFollowed,
      isRequested,
      likeCount: likeCounts[0]?.count || 0,
      commentCount: commentCounts[0]?.count || 0,
      viewCount: viewCounts[0]?.count || 0,
      shareCount: shareCounts[0]?.shareCount || 0,
      followerCount: followerCounts[0]?.count || 0,
    },
  });
}));

// POST /reelyx - Create Reelyx (video post)
router.post('/', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const authorId = currentUser[0]?.id;

  const data = createReelyxSchema.parse(req.body);

  const postId = randomUUID();
  await db.insert(schema.posts).values({
    id: postId,
    authorId: authorId!,
    caption: data.caption,
    mediaType: 'video',
    mediaStorageId: data.mediaStorageId,
    thumbnailStorageId: data.thumbnailStorageId,
    visibility: 'public',
    publishStatus: 'published',
    publishedAt: Date.now(),
    sensitiveReviewStatus: 'safe',
    createdAt: Date.now(),
    updatedAt: Date.now(),
  });
  const [post] = await db.select().from(schema.posts).where(eq(schema.posts.id, postId)).limit(1);

  // Notify via socket
  io.emit('reelyx:new', { video: { ...post, author: { id: authorId } } });

  res.status(201).json({ success: true, data: post });
}));

// POST /reelyx/:videoId/like
router.post('/:videoId/like', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;

  const [post] = await db.select().from(schema.posts).where(and(eq(schema.posts.id, req.params.videoId), eq(schema.posts.mediaType, 'video'))).limit(1);
  if (!post) {
    return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Reelyx not found' } });
  }

  const [existing] = await db.select().from(schema.postLikes).where(and(eq(schema.postLikes.postId, post.id), eq(schema.postLikes.userId, userId!))).limit(1);
  if (existing) {
    return res.status(409).json({ success: false, error: { code: 'CONFLICT', message: 'Already liked' } });
  }

  await db.insert(schema.postLikes).values({ id: randomUUID(), postId: post.id, userId: userId!, createdAt: Date.now() });
  const [count] = await db.select({ count: count() }).from(schema.postLikes).where(eq(schema.postLikes.postId, post.id));

  io.to(`user:${post.authorId}`).emit('reelyx:liked', { videoId: post.id, userId, likeCount: count.count });

  res.json({ success: true, data: { liked: true, likeCount: count.count } });
}));

// POST /reelyx/:videoId/unlike
router.post('/:videoId/unlike', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;

  await db.delete(schema.postLikes).where(and(eq(schema.postLikes.postId, req.params.videoId), eq(schema.postLikes.userId, userId!)));
  const [count] = await db.select({ count: count() }).from(schema.postLikes).where(eq(schema.postLikes.postId, req.params.videoId));

  const [post] = await db.select({ authorId: schema.posts.authorId }).from(schema.posts).where(eq(schema.posts.id, req.params.videoId)).limit(1);

  io.to(`user:${post?.authorId}`).emit('reelyx:unliked', { videoId: req.params.videoId, userId, likeCount: count.count });

  res.json({ success: true, data: { liked: false, likeCount: count.count } });
}));

// POST /reelyx/:videoId/save
router.post('/:videoId/save', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;

  await db.insert(schema.savedPosts).values({ id: randomUUID(), postId: req.params.videoId, userId: userId!, createdAt: Date.now() }).onDuplicateKeyUpdate({ set: { createdAt: Date.now() } });
  res.json({ success: true, data: { saved: true } });
}));

// POST /reelyx/:videoId/unsave
router.post('/:videoId/unsave', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;

  await db.delete(schema.savedPosts).where(and(eq(schema.savedPosts.postId, req.params.videoId), eq(schema.savedPosts.userId, userId!)));
  res.json({ success: true, data: { saved: false } });
}));

// POST /reelyx/:videoId/view
router.post('/:videoId/view', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;

  if (userId) {
    const today = new Date().toISOString().split('T')[0];
    await db.insert(schema.postViews).values({ id: randomUUID(), postId: req.params.videoId, userId, day: today, createdAt: Date.now() }).onDuplicateKeyUpdate({ set: { createdAt: Date.now() } });
  }

  res.json({ success: true, data: { viewed: true } });
}));

// POST /reelyx/:videoId/share
router.post('/:videoId/share', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  await db.update(schema.posts).set({ shareCount: sql`${schema.posts.shareCount} + 1` }).where(eq(schema.posts.id, req.params.videoId));
  const [updated] = await db.select({ shareCount: schema.posts.shareCount }).from(schema.posts).where(eq(schema.posts.id, req.params.videoId)).limit(1);
  res.json({ success: true, data: { shared: true, shareCount: updated.shareCount } });
}));

// POST /reelyx/:videoId/follow-author
router.post('/:videoId/follow-author', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const followerId = currentUser[0]?.id;

  const [post] = await db.select({ authorId: schema.posts.authorId, profileVisibility: schema.users.profileVisibility }).from(schema.posts).innerJoin(schema.users, eq(schema.posts.authorId, schema.users.id)).where(eq(schema.posts.id, req.params.videoId)).limit(1);
  if (!post) {
    return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Reelyx not found' } });
  }

  if (followerId === post.authorId) {
    return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Cannot follow yourself' } });
  }

  let status: 'pending' | 'accepted' = 'accepted';
  if (post.profileVisibility === 'private') {
    status = 'pending';
  }

  await db.insert(schema.follows).values({ id: randomUUID(), followerId: followerId!, followedId: post.authorId, status, createdAt: Date.now() }).onDuplicateKeyUpdate({ set: { status, updatedAt: Date.now() } });

  io.to(`user:${post.authorId}`).emit('follow:requested', { followerId, followedId: post.authorId });
  if (status === 'accepted') {
    io.to(`user:${post.authorId}`).emit('follow:accepted', { followerId, followedId: post.authorId });
  }

  const [count] = await db.select({ count: count() }).from(schema.follows).where(and(eq(schema.follows.followedId, post.authorId), eq(schema.follows.status, 'accepted')));

  res.json({ success: true, data: { status, followerCount: count.count } });
}));

// POST /reelyx/:videoId/unfollow-author
router.post('/:videoId/unfollow-author', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const followerId = currentUser[0]?.id;

  const [post] = await db.select({ authorId: schema.posts.authorId }).from(schema.posts).where(eq(schema.posts.id, req.params.videoId)).limit(1);
  if (!post) {
    return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Reelyx not found' } });
  }

  await db.delete(schema.follows).where(and(eq(schema.follows.followerId, followerId!), eq(schema.follows.followedId, post.authorId)));

  io.to(`user:${post.authorId}`).emit('follow:removed', { followerId, followedId: post.authorId });

  const [count] = await db.select({ count: count() }).from(schema.follows).where(and(eq(schema.follows.followedId, post.authorId), eq(schema.follows.status, 'accepted')));

  res.json({ success: true, data: { followerCount: count.count } });
}));

// GET /reelyx/:videoId/comments
router.get('/:videoId/comments', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const cursor = req.query.cursor ? BigInt(req.query.cursor as string) : null;
  const limit = Math.min(Number(req.query.limit) || 20, 50);

  const where = and(
    eq(schema.comments.postId, req.params.videoId),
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

export { router as reelyxRoutes };
