/**
 * User/Profile routes.
 */

import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../middleware/error';
import type { AuthenticatedRequest } from '../types';
import { eq, desc, and, or, count, sql } from 'drizzle-orm';
import { randomUUID } from 'crypto';
import * as schema from '@tachireel/shared/db';
import { config } from '../config';
import { storeUpload, deleteFile, getMaxSizeForBucket, isAllowedMimeType, MediaBucket } from '../services/storage';
import { io } from '../index';

const router = Router();

// Validation schemas
const updateProfileSchema = z.object({
  displayName: z.string().min(1).max(100).optional(),
  username: z.string().min(3).max(30).regex(/^[a-zA-Z0-9_]+$/).optional(),
  bio: z.string().max(160).optional(),
  profileVisibility: z.enum(['public', 'followers', 'private']).optional(),
  sensitiveContentOptIn: z.boolean().optional(),
  showActivityStatus: z.boolean().optional(),
});

// GET /users/me - Get current user
router.get('/me', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const userId = req.auth!.userId;

  const [user] = await db
    .select()
    .from(schema.users)
    .where(eq(schema.users.clerkUserId, userId))
    .limit(1);

  if (!user) {
    return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'User not found' } });
  }

  res.json({ success: true, data: user });
}));

// PATCH /users/me - Update profile
router.patch('/me', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const userId = req.auth!.userId;

  const data = updateProfileSchema.parse(req.body);

  // Check username uniqueness
  if (data.username) {
    const [existing] = await db
      .select()
      .from(schema.users)
      .where(and(
        eq(schema.users.username, data.username.toLowerCase()),
        sql`${schema.users.clerkUserId} != ${userId}`
      ))
      .limit(1);

    if (existing) {
      return res.status(409).json({ success: false, error: { code: 'CONFLICT', message: 'Username already taken' } });
    }
  }

  const updateData: Record<string, unknown> = {};
  if (data.displayName !== undefined) updateData.displayName = data.displayName;
  if (data.username !== undefined) updateData.username = data.username.toLowerCase();
  if (data.bio !== undefined) updateData.bio = data.bio;
  if (data.profileVisibility !== undefined) updateData.profileVisibility = data.profileVisibility;
  if (data.sensitiveContentOptIn !== undefined) updateData.sensitiveContentOptIn = data.sensitiveContentOptIn;
  if (data.showActivityStatus !== undefined) updateData.showActivityStatus = data.showActivityStatus;

  if (Object.keys(updateData).length === 0) {
    return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'No valid fields to update' } });
  }

  updateData.updatedAt = Date.now();

  await db
    .update(schema.users)
    .set(updateData)
    .where(eq(schema.users.clerkUserId, userId));

  const [updated] = await db.select().from(schema.users).where(eq(schema.users.clerkUserId, userId)).limit(1);

  if (!updated) {
    return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'User not found' } });
  }

  res.json({ success: true, data: updated });
}));

// POST /users/me/avatar - Upload avatar
router.post('/me/avatar', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const userId = req.auth!.userId;

  // Parse multipart form
  const busboy = (await import('busboy')).default;
  const bb = busboy({ headers: req.headers, limits: { fileSize: getMaxSizeForBucket('avatars') } });

  return new Promise((resolve, reject) => {
    let fileBuffer: Buffer | null = null;
    let mimeType = '';
    let fileName = '';

    bb.on('file', (name, file, info) => {
      mimeType = info.mimeType;
      fileName = info.filename;
      const chunks: Buffer[] = [];
      file.on('data', (chunk) => chunks.push(chunk));
      file.on('end', () => {
        fileBuffer = Buffer.concat(chunks);
      });
    });

    bb.on('finish', async () => {
      if (!fileBuffer) {
        res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'No file uploaded' } });
        resolve();
        return;
      }

      if (!isAllowedMimeType('avatars', mimeType)) {
        res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Invalid file type for avatar' } });
        resolve();
        return;
      }

      try {
        // Get current user to delete old avatar
        const [currentUser] = await db
          .select()
          .from(schema.users)
          .where(eq(schema.users.clerkUserId, userId))
          .limit(1);

        if (currentUser?.avatarStorageId) {
          await deleteFile(currentUser.avatarStorageId).catch(() => {});
        }

        // Store new avatar
        const stored = await storeUpload(fileBuffer, {
          bucket: 'avatars',
          userId: currentUser!.id,
          mimeType,
        });

        // Update user
        await db
          .update(schema.users)
          .set({ avatarUrl: stored.publicUrl, avatarStorageId: stored.objectKey, updatedAt: Date.now() })
          .where(eq(schema.users.clerkUserId, userId));

        // Emit socket event
        io.to(`user:${currentUser!.id}`).emit('user:avatar-updated', { avatarUrl: stored.publicUrl });

        res.json({ success: true, data: { avatarUrl: stored.publicUrl } });
      } catch (error) {
        console.error('Avatar upload failed:', error);
        res.status(500).json({ success: false, error: { code: 'UPLOAD_FAILED', message: 'Failed to upload avatar' } });
      }
      resolve();
    });

    bb.on('error', (error) => {
      reject(error);
    });

    req.pipe(bb);
  });
}));

// PATCH /users/me/avatar - Point the profile at an already uploaded avatar.
router.patch('/me/avatar', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const userId = req.auth!.userId;
  const key = typeof req.body?.key === 'string' ? req.body.key : '';

  if (!key.startsWith('avatars/')) {
    return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Choose an uploaded profile picture.' } });
  }

  const [current] = await db.select().from(schema.users).where(eq(schema.users.clerkUserId, userId)).limit(1);
  if (!current) {
    return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'User not found' } });
  }

  const [upload] = await db.select().from(schema.mediaUploads)
    .where(and(eq(schema.mediaUploads.objectKey, key), eq(schema.mediaUploads.userId, current.id)))
    .limit(1);
  if (!upload) {
    return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Upload not found' } });
  }

  await db.update(schema.users)
    .set({ avatarUrl: upload.objectKey, avatarStorageId: upload.objectKey, updatedAt: Date.now() })
    .where(eq(schema.users.id, current.id));

  const [updated] = await db.select().from(schema.users).where(eq(schema.users.id, current.id)).limit(1);
  res.json({ success: true, data: updated });
}));

// GET /users/me/followers - the caller's followers
router.get('/me/followers', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;
  const limit = Math.min(Number(req.query.limit) || 100, 200);

  const rows = await db
    .select({ user: schema.users, followedAt: schema.follows.createdAt })
    .from(schema.follows)
    .innerJoin(schema.users, eq(schema.follows.followerId, schema.users.id))
    .where(and(eq(schema.follows.followedId, userId!), eq(schema.follows.status, 'accepted')))
    .orderBy(desc(schema.follows.createdAt))
    .limit(limit);

  res.json({ success: true, data: rows.map((row) => ({ ...row.user, createdAt: row.followedAt })) });
}));

// DELETE /users/me/followers/:followerId - remove one of your followers
router.delete('/me/followers/:followerId', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;

  await db.delete(schema.follows).where(
    and(eq(schema.follows.followerId, req.params.followerId), eq(schema.follows.followedId, userId!)),
  );

  res.json({ success: true, data: { removed: true } });
}));

// GET /users/me/playback-prefs
router.get('/me/playback-prefs', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;

  const [row] = await db.select().from(schema.userSettings).where(eq(schema.userSettings.userId, userId!)).limit(1);
  let prefs: Record<string, unknown> = {};
  if (row?.playbackPrefs) {
    try {
      prefs = JSON.parse(row.playbackPrefs) as Record<string, unknown>;
    } catch {
      prefs = {};
    }
  }
  res.json({ success: true, data: prefs });
}));

// GET /users/me/deletion-request
router.get('/me/deletion-request', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;

  const [row] = await db.select().from(schema.deletionRequests)
    .where(and(eq(schema.deletionRequests.userId, userId!), eq(schema.deletionRequests.cancelled, false)))
    .limit(1);

  res.json({ success: true, data: row ? { id: row.id, due_at: new Date(row.dueAt).toISOString(), reason: row.reason ?? '', cancelled: false } : null });
}));

// POST /users/me/deactivate and /reactivate
router.post('/me/deactivate', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const userId = req.auth!.userId;
  await db.update(schema.users).set({ accountStatus: 'deactivated', updatedAt: Date.now() }).where(eq(schema.users.clerkUserId, userId));
  res.json({ success: true, data: { account_status: 'deactivated' } });
}));

router.post('/me/reactivate', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const userId = req.auth!.userId;
  await db.update(schema.users).set({ accountStatus: 'active', updatedAt: Date.now() }).where(eq(schema.users.clerkUserId, userId));
  res.json({ success: true, data: { account_status: 'active' } });
}));

// DELETE /users/me - Delete account (requires confirmation)
router.delete('/me', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const userId = req.auth!.userId;

  const { confirmation } = req.body;
  if (confirmation !== 'DELETE MY ACCOUNT') {
    return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Please type "DELETE MY ACCOUNT" to confirm' } });
  }

  // Soft delete - mark as deactivated
  await db
    .update(schema.users)
    .set({ accountStatus: 'deactivated', updatedAt: Date.now() })
    .where(eq(schema.users.clerkUserId, userId));

  // TODO: Schedule hard deletion after grace period

  res.json({ success: true, data: { deleted: true } });
}));

// GET /users/:username - Get public profile
router.get('/:username', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUserId = req.auth?.userId ? (await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1))[0]?.id : null;

  const [user] = await db
    .select()
    .from(schema.users)
    .where(eq(schema.users.username, req.params.username))
    .limit(1);

  if (!user) {
    return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'User not found' } });
  }

  // Check visibility
  if (user.profileVisibility === 'private' && user.id !== currentUserId) {
    return res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'This account is private' } });
  }

  // Get stats
  const [postCount] = await db.select({ count: count() }).from(schema.posts).where(eq(schema.posts.authorId, user.id));
  const [followerCount] = await db.select({ count: count() }).from(schema.follows).where(and(eq(schema.follows.followedId, user.id), eq(schema.follows.status, 'accepted')));
  const [followingCount] = await db.select({ count: count() }).from(schema.follows).where(and(eq(schema.follows.followerId, user.id), eq(schema.follows.status, 'accepted')));

  // Check follow/block status
  let isFollowing = false;
  let isFollowedBy = false;
  let isBlocked = false;

  if (currentUserId && currentUserId !== user.id) {
    const [follow] = await db.select().from(schema.follows).where(and(eq(schema.follows.followerId, currentUserId), eq(schema.follows.followedId, user.id))).limit(1);
    isFollowing = follow?.status === 'accepted';

    const [followBack] = await db.select().from(schema.follows).where(and(eq(schema.follows.followerId, user.id), eq(schema.follows.followedId, currentUserId))).limit(1);
    isFollowedBy = followBack?.status === 'accepted';

    const [block] = await db.select().from(schema.blocks).where(or(
      and(eq(schema.blocks.blockerId, currentUserId), eq(schema.blocks.blockedId, user.id)),
      and(eq(schema.blocks.blockerId, user.id), eq(schema.blocks.blockedId, currentUserId))
    )).limit(1);
    isBlocked = !!block;
  }

  const profile = {
    ...user,
    isFollowing,
    isFollowedBy,
    isBlocked,
    followerCount: followerCount.count,
    followingCount: followingCount.count,
    postCount: postCount.count,
  };

  res.json({ success: true, data: profile });
}));

// POST /users/:userId/follow - Follow user
router.post('/:userId/follow', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const followerId = currentUser[0]?.id;
  const followedId = req.params.userId;

  if (!followerId || followerId === followedId) {
    return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Cannot follow yourself' } });
  }

  // Check if target user exists
  const [target] = await db.select({ id: schema.users.id, profileVisibility: schema.users.profileVisibility }).from(schema.users).where(eq(schema.users.id, followedId)).limit(1);
  if (!target) {
    return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'User not found' } });
  }

  // Check if blocked
  const [block] = await db.select().from(schema.blocks).where(or(
    and(eq(schema.blocks.blockerId, followerId), eq(schema.blocks.blockedId, followedId)),
    and(eq(schema.blocks.blockerId, followedId), eq(schema.blocks.blockedId, followerId))
  )).limit(1);
  if (block) {
    return res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'Cannot follow this user' } });
  }

  // Check existing follow
  const [existing] = await db.select().from(schema.follows).where(and(eq(schema.follows.followerId, followerId), eq(schema.follows.followedId, followedId))).limit(1);

  let status: 'pending' | 'accepted' = 'accepted';
  if (target.profileVisibility === 'private') {
    status = 'pending';
  }

  if (existing) {
    if (existing.status === 'accepted') {
      return res.status(409).json({ success: false, error: { code: 'CONFLICT', message: 'Already following' } });
    }
    // Update existing
    await db.update(schema.follows).set({ status }).where(eq(schema.follows.id, existing.id));
  } else {
    await db.insert(schema.follows).values({ id: randomUUID(), followerId, followedId, status, createdAt: Date.now() });
  }

  // Notify via socket
  io.to(`user:${followedId}`).emit('follow:requested', { followerId, followedId });

  if (status === 'accepted') {
    io.to(`user:${followedId}`).emit('follow:accepted', { followerId, followedId });
    io.to(`user:${followerId}`).emit('follow:accepted', { followerId, followedId });
  }

  // Get updated count
  const [countResult] = await db.select({ count: count() }).from(schema.follows).where(and(eq(schema.follows.followedId, followedId), eq(schema.follows.status, 'accepted')));

  res.json({ success: true, data: { status, followerCount: countResult.count } });
}));

// DELETE /users/:userId/follow - Unfollow user
router.delete('/:userId/follow', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const followerId = currentUser[0]?.id;
  const followedId = req.params.userId;

  if (!followerId) {
    return res.status(401).json({ success: false, error: { code: 'UNAUTHENTICATED', message: 'Not authenticated' } });
  }

  await db.delete(schema.follows).where(and(eq(schema.follows.followerId, followerId), eq(schema.follows.followedId, followedId)));

  // Notify via socket
  io.to(`user:${followedId}`).emit('follow:removed', { followerId, followedId });
  io.to(`user:${followerId}`).emit('follow:removed', { followerId, followedId });

  const [countResult] = await db.select({ count: count() }).from(schema.follows).where(and(eq(schema.follows.followedId, followedId), eq(schema.follows.status, 'accepted')));

  res.json({ success: true, data: { followerCount: countResult.count } });
}));

// POST /users/:userId/block - Block user
router.post('/:userId/block', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const blockerId = currentUser[0]?.id;
  const blockedId = req.params.userId;

  if (!blockerId || blockerId === blockedId) {
    return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Cannot block yourself' } });
  }

  // Remove any existing follows
  await db.delete(schema.follows).where(or(
    and(eq(schema.follows.followerId, blockerId), eq(schema.follows.followedId, blockedId)),
    and(eq(schema.follows.followerId, blockedId), eq(schema.follows.followedId, blockerId))
  ));

  // Add block
  await db.insert(schema.blocks).values({ id: randomUUID(), blockerId, blockedId, createdAt: Date.now() }).onDuplicateKeyUpdate({ set: { createdAt: Date.now() } });

  res.json({ success: true, data: { blocked: true } });
}));

// DELETE /users/:userId/block - Unblock user
router.delete('/:userId/block', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const blockerId = currentUser[0]?.id;
  const blockedId = req.params.userId;

  await db.delete(schema.blocks).where(and(eq(schema.blocks.blockerId, blockerId), eq(schema.blocks.blockedId, blockedId)));

  res.json({ success: true, data: { unblocked: true } });
}));

// POST /users/:userId/report - Report a user
router.post('/:userId/report', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const reporterId = currentUser[0]?.id;
  const { kind = 'user', category = 'other', details = '' } = req.body ?? {};

  if (!reporterId) {
    return res.status(401).json({ success: false, error: { code: 'UNAUTHENTICATED', message: 'Authentication required' } });
  }

  const reportId = randomUUID();
  await db.insert(schema.reports).values({
    id: reportId,
    reporterId,
    kind,
    targetId: req.params.userId,
    category,
    details,
    status: 'open',
    createdAt: Date.now(),
    updatedAt: Date.now(),
  });

  res.status(201).json({ success: true, data: { id: reportId } });
}));

// GET /users/:userId/followers
router.get('/:userId/followers', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const cursor = req.query.cursor ? BigInt(req.query.cursor as string) : null;
  const limit = Math.min(Number(req.query.limit) || 20, 100);

  const where = and(
    eq(schema.follows.followedId, req.params.userId),
    eq(schema.follows.status, 'accepted'),
    cursor ? sql`${schema.follows.createdAt} < ${cursor}` : undefined
  );

  const followers = await db
    .select({
      user: schema.users,
      followedAt: schema.follows.createdAt,
    })
    .from(schema.follows)
    .innerJoin(schema.users, eq(schema.follows.followerId, schema.users.id))
    .where(where)
    .orderBy(desc(schema.follows.createdAt))
    .limit(limit + 1);

  const hasMore = followers.length > limit;
  if (hasMore) followers.pop();

  const nextCursor = followers.length > 0 ? followers[followers.length - 1].followedAt : null;

  res.json({
    success: true,
    data: followers.map(f => f.user),
    meta: { pagination: { cursor: nextCursor?.toString(), limit, hasMore, hasPrev: !!cursor } },
  });
}));

// GET /users/:userId/following
router.get('/:userId/following', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const cursor = req.query.cursor ? BigInt(req.query.cursor as string) : null;
  const limit = Math.min(Number(req.query.limit) || 20, 100);

  const where = and(
    eq(schema.follows.followerId, req.params.userId),
    eq(schema.follows.status, 'accepted'),
    cursor ? sql`${schema.follows.createdAt} < ${cursor}` : undefined
  );

  const following = await db
    .select({
      user: schema.users,
      followedAt: schema.follows.createdAt,
    })
    .from(schema.follows)
    .innerJoin(schema.users, eq(schema.follows.followedId, schema.users.id))
    .where(where)
    .orderBy(desc(schema.follows.createdAt))
    .limit(limit + 1);

  const hasMore = following.length > limit;
  if (hasMore) following.pop();

  const nextCursor = following.length > 0 ? following[following.length - 1].followedAt : null;

  res.json({
    success: true,
    data: following.map(f => f.user),
    meta: { pagination: { cursor: nextCursor?.toString(), limit, hasMore, hasPrev: !!cursor } },
  });
}));

// GET /users/me/saved-posts
router.get('/me/saved-posts', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;
  const cursor = req.query.cursor ? BigInt(req.query.cursor as string) : null;
  const limit = Math.min(Number(req.query.limit) || 20, 100);

  const where = and(
    eq(schema.savedPosts.userId, userId!),
    cursor ? sql`${schema.savedPosts.createdAt} < ${cursor}` : undefined
  );

  const saved = await db
    .select({
      post: schema.posts,
      author: schema.users,
      savedAt: schema.savedPosts.createdAt,
    })
    .from(schema.savedPosts)
    .innerJoin(schema.posts, eq(schema.savedPosts.postId, schema.posts.id))
    .innerJoin(schema.users, eq(schema.posts.authorId, schema.users.id))
    .where(where)
    .orderBy(desc(schema.savedPosts.createdAt))
    .limit(limit + 1);

  const hasMore = saved.length > limit;
  if (hasMore) saved.pop();

  const nextCursor = saved.length > 0 ? saved[saved.length - 1].savedAt : null;

  res.json({
    success: true,
    data: saved.map(s => ({ ...s.post, author: s.author })),
    meta: { pagination: { cursor: nextCursor?.toString(), limit, hasMore, hasPrev: !!cursor } },
  });
}));

// GET /users/me/notifications
router.get('/me/notifications', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;
  const cursor = req.query.cursor ? BigInt(req.query.cursor as string) : null;
  const limit = Math.min(Number(req.query.limit) || 20, 100);
  const unreadOnly = req.query.unreadOnly === 'true';

  const where = and(
    eq(schema.notifications.userId, userId!),
    unreadOnly ? eq(schema.notifications.read, false) : undefined,
    cursor ? sql`${schema.notifications.createdAt} < ${cursor}` : undefined
  );

  const notifications = await db
    .select()
    .from(schema.notifications)
    .where(where)
    .orderBy(desc(schema.notifications.createdAt))
    .limit(limit + 1);

  const hasMore = notifications.length > limit;
  if (hasMore) notifications.pop();

  const nextCursor = notifications.length > 0 ? notifications[notifications.length - 1].createdAt : null;

  res.json({
    success: true,
    data: notifications,
    meta: { pagination: { cursor: nextCursor?.toString(), limit, hasMore, hasPrev: !!cursor } },
  });
}));

// POST /users/me/notifications/read
router.post('/me/notifications/read', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;
  const { notificationIds, readAll } = req.body;

  if (readAll) {
    await db.update(schema.notifications).set({ read: true }).where(eq(schema.notifications.userId, userId!));
    return res.json({ success: true, data: { readCount: 'all' } });
  }

  if (notificationIds?.length) {
    await db.update(schema.notifications).set({ read: true }).where(
      and(eq(schema.notifications.userId, userId!), sql`${schema.notifications.id} IN (${notificationIds.map(() => '?').join(',')})`, notificationIds)
    );
    return res.json({ success: true, data: { readCount: notificationIds.length } });
  }

  res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Provide notificationIds or readAll' } });
}));

// GET /users/me/reports
router.get('/me/reports', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;
  const cursor = req.query.cursor ? BigInt(req.query.cursor as string) : null;
  const limit = Math.min(Number(req.query.limit) || 20, 100);

  const where = and(
    eq(schema.reports.reporterId, userId!),
    cursor ? sql`${schema.reports.createdAt} < ${cursor}` : undefined
  );

  const reports = await db.select().from(schema.reports).where(where).orderBy(desc(schema.reports.createdAt)).limit(limit + 1);

  const hasMore = reports.length > limit;
  if (hasMore) reports.pop();

  const nextCursor = reports.length > 0 ? reports[reports.length - 1].createdAt : null;

  res.json({
    success: true,
    data: reports,
    meta: { pagination: { cursor: nextCursor?.toString(), limit, hasMore, hasPrev: !!cursor } },
  });
}));

// POST /users/me/deletion-request
router.post('/me/deletion-request', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;
  const { reason } = req.body;

  // Check if already has pending request
  const [existing] = await db.select().from(schema.deletionRequests).where(and(eq(schema.deletionRequests.userId, userId!), eq(schema.deletionRequests.cancelled, false))).limit(1);
  if (existing) {
    return res.status(409).json({ success: false, error: { code: 'CONFLICT', message: 'Deletion request already pending' } });
  }

  const dueAt = Date.now() + 30 * 24 * 60 * 60 * 1000; // 30 days
  const requestId = randomUUID();
  await db.insert(schema.deletionRequests).values({
    id: requestId,
    userId: userId!,
    reason,
    dueAt,
    cancelled: false,
    createdAt: Date.now(),
  });

  const [request] = await db.select().from(schema.deletionRequests).where(eq(schema.deletionRequests.id, requestId)).limit(1);

  // Schedule account deactivation
  // TODO: Add cron job to process due deletion requests

  res.json({ success: true, data: request });
}));

// DELETE /users/me/deletion-request
router.delete('/me/deletion-request', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;

  await db.update(schema.deletionRequests).set({ cancelled: true }).where(and(eq(schema.deletionRequests.userId, userId!), eq(schema.deletionRequests.cancelled, false)));

  res.json({ success: true, data: { cancelled: true } });
}));

// PATCH /users/me/settings
router.patch('/me/settings', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;
  const { key, value } = req.body;

  // Validate known settings
  const allowedSettings = ['theme', 'language', 'emailNotifications', 'pushNotifications'];
  if (!allowedSettings.includes(key)) {
    return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Invalid setting key' } });
  }

  // Store in user_settings or a separate settings table
  // For now, just return success
  res.json({ success: true, data: { key, value } });
}));

// PATCH /users/me/playback-prefs
router.patch('/me/playback-prefs', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;
  const prefs = req.body;

  await db.insert(schema.userSettings).values({
    id: randomUUID(),
    userId: userId!,
    playbackPrefs: JSON.stringify(prefs),
  }).onDuplicateKeyUpdate({ set: { playbackPrefs: JSON.stringify(prefs) } });

  res.json({ success: true, data: prefs });
}));

export { router as userRoutes };
