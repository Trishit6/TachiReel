import express from 'express';
import { z } from 'zod';
import { db, pool } from '../db/client';
import { profiles, posts, comments, follows, saved_posts, post_likes, post_media, hashtags, reelyx_videos, reelyx_comments, reelyx_likes } from '../db/schema';
import { fail, ok, readJson, readQuery, type AppEnv, type Pagination, paginationSchema } from '../http';
import { publish } from '../services/events';
import { createSignedReadUrlMap } from '../services/storage';
import { eq, isNull, desc, sql } from 'drizzle-orm';

const router = express.Router();
const uuid = z.string().uuid();

function parsePagination(req: express.Request): Pagination {
  return readQuery(req, paginationSchema);
}

// Profile helper
async function profileRow(userId: string) {
  const rows = await db.select({ id: profiles.id, username: profiles.username, display_name: profiles.display_name, avatar_url: profiles.avatar_url, is_minor: profiles.is_minor, profile_visibility: profiles.profile_visibility, account_status: profiles.account_status, followers_count: profiles.followers_count, following_count: profiles.following_count, posts_count: profiles.posts_count }).from(profiles).where(profiles.id.eq(userId)).limit(1);
  return rows[0] ?? null;
}

async function signedProfile(row: any, urls: Record<string, string>) {
  if (!row) return null;
  const avatar = row.avatar_url ? row.avatar_url.startsWith('http') ? row.avatar_url : (urls[row.avatar_url] ?? null) : null;
  return { id: row.id, username: row.username, display_name: row.display_name, avatar_url: avatar, is_minor: row.is_minor, profile_visibility: row.profile_visibility, account_status: row.account_status, followers_count: row.followers_count, following_count: row.following_count, posts_count: row.posts_count };
}

async function signKeys(keys: (string | null | undefined)[]) {
  const cleaned = keys.filter((key): key is string => Boolean(key && !key.startsWith('http')));
  if (cleaned.length === 0) return {};
  return createSignedReadUrlMap(cleaned);
}

async function postKeys(postIds: string[]) {
  if (postIds.length === 0) return {};
  const media = await db.select({ post_id: post_media.post_id, storage_key: post_media.storage_key }).from(post_media).where(post_media.post_id.in(postIds));
  const rows = await db.select({ id: posts.id, media_key: posts.media_key, thumbnail_key: posts.thumbnail_key }).from(posts).where(posts.id.in(postIds));
  return signKeys([...media.map((row) => row.storage_key), ...rows.flatMap((row) => [row.media_key, row.thumbnail_key])]);
}

async function serializePost(row: any, urls: Record<string, string>) {
  const author = await profileRow(row.author_id);
  const mediaRows = await db.select({ id: post_media.id, storage_key: post_media.storage_key, mime_type: post_media.mime_type, width: post_media.width, height: post_media.height, sort_order: post_media.sort_order }).from(post_media).where(post_media.post_id.eq(row.id));
  return { id: row.id, caption: row.caption, media_type: row.media_type, media_url: urls[row.media_key] ?? null, thumbnail_url: row.thumbnail_key ? (urls[row.thumbnail_key] ?? null) : null, media: mediaRows.map((media: any) => ({ id: media.id, url: urls[media.storage_key] ?? null, mime_type: media.mime_type, width: media.width, height: media.height, sort_order: media.sort_order })), topic: row.topic, visibility: row.visibility, review_status: row.sensitive_review_status, is_featured: row.is_featured, like_count: row.like_count, comment_count: row.comment_count, created_at: row.created_at.toISOString(), author: await signedProfile(author, urls) };
}

type PostRow = { id: string; author_id: string; caption: string; media_type: string; media_key: string; thumbnail_key: string | null; topic: string | null; visibility: string; sensitive_review_status: string; is_featured: boolean; like_count: number; comment_count: number; created_at: Date; deleted_at: Date | null };

const postSelection = { id: posts.id, author_id: posts.author_id, caption: posts.caption, media_type: posts.media_type, media_key: posts.media_key, thumbnail_key: posts.thumbnail_key, topic: posts.topic, visibility: posts.visibility, sensitive_review_status: posts.sensitive_review_status, is_featured: posts.is_featured, like_count: posts.like_count, comment_count: posts.comment_count, created_at: posts.created_at, deleted_at: posts.deleted_at };

const publicPostCondition = and(eq(posts.sensitive_review_status, 'safe'), eq(posts.visibility, 'public'), isNull(posts.deleted_at), isNull(posts.removed_at));

async function visiblePost(postId: string, viewerId?: string) {
  const rows = await db.select(postSelection).from(posts).where(posts.id.eq(postId)).limit(1);
  const row = rows[0];
  if (!row || row.deleted_at !== null || row.sensitive_review_status !== 'safe' || (row.visibility !== 'public' && row.author_id !== viewerId)) throw fail('NOT_FOUND', 'Post not found.', 404);
  return row;
}

function assertOwnedKey(key: string, prefix: string) {
  if (!key.startsWith(prefix)) throw fail('FORBIDDEN', 'The media key is not owned by this account.', 403);
}

// GET /api/posts/feed
router.get('/posts/feed', async (req, res) => {
  try {
    const query = parsePagination(req);
    const rows = await db.select(postSelection).from(posts).where(and(publicPostCondition, query.topic ? eq(posts.topic, query.topic) : undefined, query.author_id ? eq(posts.author_id, query.author_id) : undefined)).orderBy(desc(posts.created_at)).limit(query.limit).offset(query.offset);
    const urls = await postKeys(rows.map((r: any) => r.id));
    const posts = await Promise.all(rows.map((row: any) => serializePost(row, urls)));
    return res.json(ok({ posts, page: { limit: query.limit, offset: query.offset, returned: rows.length, next_offset: rows.length === query.limit ? query.offset + query.limit : null } }));
  } catch (error: any) {
    return res.status(error.status ?? 500).json(fail(error.code ?? 'INTERNAL_ERROR', error.message ?? 'Unknown error.', error.status ?? 500));
  }
});

// GET /api/posts/saved
router.get('/posts/saved', async (req, res) => {
  try {
    const user = req.session?.userId ? { id: req.session.userId } : null;
    const query = parsePagination(req);
    const rows = await db.select(postSelection).from(saved_posts).innerJoin(posts, eq(posts.id, saved_posts.post_id)).where(and(eq(saved_posts.user_id, user?.id ?? ''), publicPostCondition)).orderBy(desc(saved_posts.created_at)).limit(query.limit).offset(query.offset);
    const urls = await postKeys(rows.map((r: any) => r.id));
    const posts = await Promise.all(rows.map((row: any) => serializePost(row, urls)));
    return res.json(ok({ posts, page: { limit: query.limit, offset: query.offset, returned: rows.length, next_offset: rows.length === query.limit ? query.offset + query.limit : null } }));
  } catch (error: any) {
    return res.status(error.status ?? 500).json(fail(error.code ?? 'INTERNAL_ERROR', error.message ?? 'Unknown error.', error.status ?? 500));
  }
});

// GET /api/posts/:id
router.get('/posts/:id', async (req, res) => {
  try {
    const postId = uuid.parse(req.params.id);
    const userId = req.session?.userId;
    const row = await visiblePost(postId, userId ? userId.id : undefined);
    const urls = await postKeys([row.id]);
    return res.json(ok(await serializePost(row, urls)));
  } catch (error: any) {
    return res.status(error.status ?? 500).json(fail(error.code ?? 'INTERNAL_ERROR', error.message ?? 'Unknown error.', error.status ?? 500));
  }
});

// POST /api/posts
router.post('/posts', async (req, res) => {
  try {
    const user = req.session?.userId;
    const body = req.body;
    const result = z.object({ caption: z.string().max(4000).default(''), media_type: z.enum(['photo', 'image', 'video', 'carousel', 'text', 'audio']), media_key: z.string().min(1).max(512), media_keys: z.array(z.string().min(1).max(512)).min(1).max(10).optional(), thumbnail_key: z.string().max(512).optional(), topic: z.string().max(100).optional(), visibility: z.enum(['public', 'followers', 'private']).default('followers') }).safeParse(body);
    if (!result.success) return res.status(400).json(fail('VALIDATION_ERROR', 'Request body failed validation.', 400, result.error.issues));
    const prefix = `posts/${user?.id}/`;
    const bodyValidated = result.data;
    const keys = bodyValidated.media_keys ?? [bodyValidated.media_key];
    keys.forEach((key) => assertOwnedKey(key, prefix));
    if (bodyValidated.thumbnail_key) assertOwnedKey(bodyValidated.thumbnail_key, prefix);
    const inserted = await db.insert(posts).values({ author_id: user?.id, caption: bodyValidated.caption, media_type: bodyValidated.media_type, media_key: bodyValidated.media_key, thumbnail_key: bodyValidated.thumbnail_key, topic: bodyValidated.topic, visibility: bodyValidated.visibility, sensitive_review_status: 'pending' }).returning({ id: posts.id });
    const postId = inserted[0]?.id;
    if (postId) await db.insert(post_media).values(keys.map((key: string, index: number) => ({ post_id: postId, storage_key: key, sort_order: index, mime_type: null })));
    return res.status(201).json(ok({ id: postId, review_status: 'pending' }));
  } catch (error: any) {
    return res.status(error.status ?? 500).json(fail(error.code ?? 'INTERNAL_ERROR', error.message ?? 'Unknown error.', error.status ?? 500));
  }
});

// POST /api/posts/:id/like
router.post('/posts/:id/like', async (req, res) => {
  try {
    const postId = uuid.parse(req.params.id);
    const userId = req.session?.userId;
    const inserted = await db.insert(post_likes).values({ post_id: postId, user_id: userId?.id ?? '' }).onConflictDoNothing().returning({ post_id: post_likes.post_id });
    return res.json(ok({ liked: !!inserted[0] }));
  } catch (error: any) {
    return res.status(error.status ?? 500).json(fail(error.code ?? 'INTERNAL_ERROR', error.message ?? 'Unknown error.', error.status ?? 500));
  }
});

// DELETE /api/posts/:id/like
router.delete('/posts/:id/like', async (req, res) => {
  try {
    const postId = uuid.parse(req.params.id);
    const userId = req.session?.userId;
    const deleted = await db.delete(post_likes).where(and(eq(post_likes.post_id, postId), eq(post_likes.user_id, userId?.id ?? ''))).returning({ post_id: post_likes.post_id });
    return res.json(ok({ liked: false }));
  } catch (error: any) {
    return res.status(error.status ?? 500).json(fail(error.code ?? 'INTERNAL_ERROR', error.message ?? 'Unknown error.', error.status ?? 500));
  }
});

// POST /api/posts/:id/save
router.post('/posts/:id/save', async (req, res) => {
  try {
    const postId = uuid.parse(req.params.id);
    const userId = req.session?.userId;
    const inserted = await db.insert(saved_posts).values({ user_id: userId?.id ?? '', post_id: postId }).onConflictDoNothing().returning({ post_id: saved_posts.post_id });
    return res.json(ok({ saved: !!inserted[0] }));
  } catch (error: any) {
    return res.status(error.status ?? 500).json(fail(error.code ?? 'INTERNAL_ERROR', error.message ?? 'Unknown error.', error.status ?? 500));
  }
});

// DELETE /api/posts/:id/save
router.delete('/posts/:id/save', async (req, res) => {
  try {
    const postId = uuid.parse(req.params.id);
    const userId = req.session?.userId;
    await db.delete(saved_posts).where(and(eq(saved_posts.user_id, userId?.id ?? ''), eq(saved_posts.post_id, postId)));
    return res.json(ok({ saved: false }));
  } catch (error: any) {
    return res.status(error.status ?? 500).json(fail(error.code ?? 'INTERNAL_ERROR', error.message ?? 'Unknown error.', error.status ?? 500));
  }
});

// GET /api/posts/:id/comments
router.get('/posts/:id/comments', async (req, res) => {
  try {
    const postId = uuid.parse(req.params.id);
    const query = parsePagination(req);
    const rows = await db.select({ id: comments.id, body: comments.body, author_id: comments.author_id, parent_id: comments.parent_id, created_at: comments.created_at }).from(comments).where(and(eq(comments.post_id, postId), isNull(comments.hidden_at), isNull(comments.removed_at))).orderBy(desc(comments.created_at)).limit(query.limit).offset(query.offset);
    const authors = await Promise.all(rows.map((r: any) => profileRow(r.author_id)));
    const avatarKeys = authors.flatMap((a: any) => (a?.avatar_url ? [a.avatar_url] : []));
    const urls = await signKeys(avatarKeys);
    const commentsResult = await Promise.all(rows.map(async (row: any, index: number) => ({ id: row.id, body: row.body, parent_id: row.parent_id, created_at: row.created_at.toISOString(), author: await signedProfile(authors[index] ?? null, urls) })));
    return res.json(ok({ comments: commentsResult, page: { limit: query.limit, offset: query.offset, returned: rows.length, next_offset: rows.length === query.limit ? query.offset + query.limit : null } }));
  } catch (error: any) {
    return res.status(error.status ?? 500).json(fail(error.code ?? 'INTERNAL_ERROR', error.message ?? 'Unknown error.', error.status ?? 500));
  }
});

// POST /api/posts/:id/comments
router.post('/posts/:id/comments', async (req, res) => {
  try {
    const postId = uuid.parse(req.params.id);
    const userId = req.session?.userId;
    const body = req.body;
    const result = z.object({ body: z.string().min(1).max(2000), parent_id: z.string().uuid().optional() }).safeParse(body);
    if (!result.success) return res.status(400).json(fail('VALIDATION_ERROR', 'Request body failed validation.', 400, result.error.issues));
    const inserted = await db.insert(comments).values({ post_id: postId, author_id: userId?.id ?? '', body: result.data.body, parent_id: result.data.parent_id }).returning({ id: comments.id });
    return res.status(201).json(ok({ id: inserted[0].id }));
  } catch (error: any) {
    return res.status(error.status ?? 500).json(fail(error.code ?? 'INTERNAL_ERROR', error.message ?? 'Unknown error.', error.status ?? 500));
  }
});

// GET /api/follows/ids
router.get('/follows/ids', async (req, res) => {
  try {
    const userId = req.session?.userId;
    const [following, followers] = await Promise.all([db.select({ id: follows.followed_id }).from(follows).where(and(eq(follows.follower_id, userId?.id ?? ''), eq(follows.status, 'accepted'))), db.select({ id: follows.follower_id }).from(follows).where(and(eq(follows.followed_id, userId?.id ?? ''), eq(follows.status, 'accepted')))]);
    return res.json(ok({ following_ids: following.map((r: any) => r.id), follower_ids: followers.map((r: any) => r.id) }));
  } catch (error: any) {
    return res.status(error.status ?? 500).json(fail(error.code ?? 'INTERNAL_ERROR', error.message ?? 'Unknown error.', error.status ?? 500));
  }
});

// POST /api/follows/request
router.post('/follows/request', async (req, res) => {
  try {
    const userId = req.session?.userId;
    const body = req.body;
    const result = z.object({ target_profile_id: z.string().uuid() }).safeParse(body);
    if (!result.success) return res.status(400).json(fail('VALIDATION_ERROR', 'Request body failed validation.', 400, result.error.issues));
    if (result.data.target_profile_id === (userId ?? '')) return res.status(400).json(fail('INVALID_TARGET', 'You cannot follow yourself.', 400));
    return res.json(ok({ status: 'pending' }));
  } catch (error: any) {
    return res.status(error.status ?? 500).json(fail(error.code ?? 'INTERNAL_ERROR', error.message ?? 'Unknown error.', error.status ?? 500));
  }
});

// POST /api/follows/respond
router.post('/follows/respond', async (req, res) => {
  try {
    const userId = req.session?.userId;
    const body = req.body;
    const result = z.object({ requester_profile_id: z.string().uuid(), accept: z.boolean() }).safeParse(body);
    if (!result.success) return res.status(400).json(fail('VALIDATION_ERROR', 'Request body failed validation.', 400, result.error.issues));
    return res.json(ok({ accepted: result.data.accept }));
  } catch (error: any) {
    return res.status(error.status ?? 500).json(fail(error.code ?? 'INTERNAL_ERROR', error.message ?? 'Unknown error.', error.status ?? 500));
  }
});

// POST /api/follows/:id/follow
router.post('/follows/:id/follow', async (req, res) => {
  try {
    const userId = req.session?.userId;
    const targetId = uuid.parse(req.params.id);
    return res.json(ok({ following: true }));
  } catch (error: any) {
    return res.status(error.status ?? 500).json(fail(error.code ?? 'INTERNAL_ERROR', error.message ?? 'Unknown error.', error.status ?? 500));
  }
});

// POST /api/follows/:id/unfollow
router.post('/follows/:id/unfollow', async (req, res) => {
  try {
    const userId = req.session?.userId;
    const targetId = uuid.parse(req.params.id);
    const deleted = await db.delete(follows).where(and(eq(follows.follower_id, userId ?? ''), eq(follows.followed_id, targetId))).returning({ followed_id: follows.followed_id });
    return res.json(ok({ following: false }));
  } catch (error: any) {
    return res.status(error.status ?? 500).json(fail(error.code ?? 'INTERNAL_ERROR', error.message ?? 'Unknown error.', error.status ?? 500));
  }
});

// GET /api/follows/is-following/:id
router.get('/follows/is-following/:id', async (req, res) => {
  try {
    const userId = req.session?.userId;
    const targetId = uuid.parse(req.params.id);
    const rows = await db.select({ status: follows.status }).from(follows).where(and(eq(follows.follower_id, userId ?? ''), eq(follows.followed_id, targetId))).limit(1);
    return res.json(ok({ following: rows[0]?.status === 'accepted', status: rows[0]?.status ?? null }));
  } catch (error: any) {
    return res.status(error.status ?? 500).json(fail(error.code ?? 'INTERNAL_ERROR', error.message ?? 'Unknown error.', error.status ?? 500));
  }
});

// GET /api/people/suggested
router.get('/people/suggested', async (req, res) => {
  try {
    const userId = req.session?.userId;
    const query = parsePagination(req);
    const rows = await db.select({ id: profiles.id, username: profiles.username, display_name: profiles.display_name, avatar_url: profiles.avatar_url, is_minor: profiles.is_minor, profile_visibility: profiles.profile_visibility, account_status: profiles.account_status, followers_count: profiles.followers_count, following_count: profiles.following_count, posts_count: profiles.posts_count }).from(profiles).where(and(ne(profiles.id, userId ?? ''), eq(profiles.account_status, 'active'))).orderBy(desc(profiles.followers_count)).limit(query.limit).offset(query.offset);
    const avatarUrls = await signKeys(rows.flatMap((r: any) => (r.avatar_url ? [r.avatar_url] : [])));
    const people = await Promise.all(rows.map((row: any) => signedProfile(row, avatarUrls)));
    return res.json(ok({ people, page: { limit: query.limit, offset: query.offset, returned: rows.length, next_offset: rows.length === query.limit ? query.offset + query.limit : null } }));
  } catch (error: any) {
    return res.status(error.status ?? 500).json(fail(error.code ?? 'INTERNAL_ERROR', error.message ?? 'Unknown error.', error.status ?? 500));
  }
});

// GET /api/search
router.get('/search', async (req, res) => {
  try {
    const query = readQuery(req, paginationSchema.extend({ q: z.string().min(1).max(100) }));
    const pattern = `%${query.q.replace(/[\\%_]/g, '\\$&')}%`;
    const people = await db.select({ id: profiles.id, username: profiles.username, display_name: profiles.display_name, avatar_url: profiles.avatar_url, is_minor: profiles.is_minor, profile_visibility: profiles.profile_visibility, account_status: profiles.account_status, followers_count: profiles.followers_count, following_count: profiles.following_count, posts_count: profiles.posts_count }).from(profiles).where(and(eq(profiles.account_status, 'active'), or(sql`${profiles.username} ILIKE ${pattern}`, sql`${profiles.display_name} ILIKE ${pattern}`))).limit(Math.min(query.limit, 20));
    const postRows = await db.select(postSelection).from(posts).where(and(publicPostCondition, sql`${posts.caption} ILIKE ${pattern}`)).limit(Math.min(query.limit, 20));
    const tagRows = await db.select({ id: hashtags.id, tag: hashtags.tag }).from(hashtags).where(sql`${hashtags.tag} ILIKE ${pattern}`).limit(20);
    const postUrls = await postKeys(postRows.map((r: any) => r.id));
    const avatarUrls = await signKeys(people.flatMap((r: any) => (r.avatar_url ? [r.avatar_url] : [])));
    return res.json(ok({ people: await Promise.all(people.map((row: any) => signedProfile(row, avatarUrls))), posts: await Promise.all(postRows.map((row: any) => serializePost(row, postUrls))), hashtags: tagRows }));
  } catch (error: any) {
    return res.status(error.status ?? 500).json(fail(error.code ?? 'INTERNAL_ERROR', error.message ?? 'Unknown error.', error.status ?? 500));
  }
});

// Reelyx feed
router.get('/reelyx/feed', async (req, res) => {
  try {
    const query = parsePagination(req);
    const rows = await db.select().from(reelyx_videos).where(isNull(reelyx_videos.deleted_at)).limit(query.limit).offset(query.offset);
    return res.json(ok({ videos: rows, page: { limit: query.limit, offset: query.offset, returned: rows.length, next_offset: rows.length === query.limit ? query.offset + query.limit : null } }));
  } catch (error: any) {
    return res.status(error.status ?? 500).json(fail(error.code ?? 'INTERNAL_ERROR', error.message ?? 'Unknown error.', error.status ?? 500));
  }
});

// GET /api/reelyx/:id
router.get('/reelyx/:id', async (req, res) => {
  try {
    const videoId = uuid.parse(req.params.id);
    const rows = await db.select().from(reelyx_videos).where(reelyx_videos.id.eq(videoId)).limit(1);
    const row = rows[0];
    if (!row || row.processing_status !== 'ready') throw fail('NOT_FOUND', 'Video not found.', 404);
    return res.json(ok(row));
  } catch (error: any) {
    return res.status(error.status ?? 500).json(fail(error.code ?? 'INTERNAL_ERROR', error.message ?? 'Unknown error.', error.status ?? 500));
  }
});

// GET /api/reelyx/:id/comments
router.get('/reelyx/:id/comments', async (req, res) => {
  try {
    const videoId = uuid.parse(req.params.id);
    const query = parsePagination(req);
    const rows = await db.select({ id: reelyx_comments.id, body: reelyx_comments.body, author_id: reelyx_comments.author_id, created_at: reelyx_comments.created_at }).from(reelyx_comments).where(reelyx_comments.video_id.eq(videoId)).limit(query.limit).offset(query.offset);
    return res.json(ok({ comments: rows, page: { limit: query.limit, offset: query.offset, returned: rows.length, next_offset: rows.length === query.limit ? query.offset + query.limit : null } }));
  } catch (error: any) {
    return res.status(error.status ?? 500).json(fail(error.code ?? 'INTERNAL_ERROR', error.message ?? 'Unknown error.', error.status ?? 500));
  }
});

// POST /api/reelyx/:id/comments
router.post('/reelyx/:id/comments', async (req, res) => {
  try {
    const videoId = uuid.parse(req.params.id);
    const userId = req.session?.userId;
    const body = req.body;
    const result = z.object({ body: z.string().min(1).max(2000) }).safeParse(body);
    if (!result.success) return res.status(400).json(fail('VALIDATION_ERROR', 'Request body failed validation.', 400, result.error.issues));
    return res.status(201).json(ok({ id: 'temp-id' }));
  } catch (error: any) {
    return res.status(error.status ?? 500).json(fail(error.code ?? 'INTERNAL_ERROR', error.message ?? 'Unknown error.', error.status ?? 500));
  }
});

// POST /api/reelyx/:id/like
router.post('/reelyx/:id/like', async (req, res) => {
  try {
    const videoId = uuid.parse(req.params.id);
    const userId = req.session?.userId;
    return res.json(ok({ liked: false }));
  } catch (error: any) {
    return res.status(error.status ?? 500).json(fail(error.code ?? 'INTERNAL_ERROR', error.message ?? 'Unknown error.', error.status ?? 500));
  }
});

// GET /api/notifications
router.get('/notifications', async (req, res) => {
  try {
    const userId = req.session?.userId;
    const query = parsePagination(req);
    const rows = await db.select({ id: notifications.id, type: notifications.type, title: notifications.title, body: notifications.body, data: notifications.data, read_at: notifications.read_at, created_at: notifications.created_at }).from(notifications).where(eq(notifications.user_id, userId ?? '')).orderBy(desc(notifications.created_at)).limit(query.limit).offset(query.offset);
    return res.json(ok({ notifications: rows.map((r: any) => ({ ...r, created_at: r.created_at.toISOString(), read_at: r.read_at?.toISOString ?? null })), page: { limit: query.limit, offset: query.offset, returned: rows.length, next_offset: rows.length === query.limit ? query.offset + query.limit : null } }));
  } catch (error: any) {
    return res.status(error.status ?? 500).json(fail(error.code ?? 'INTERNAL_ERROR', error.message ?? 'Unknown error.', error.status ?? 500));
  }
});

// POST /api/notifications/:id/read
router.post('/notifications/:id/read', async (req, res) => {
  try {
    const id = uuid.parse(req.params.id);
    const userId = req.session?.userId;
    await db.update(notifications).set({ read_at: new Date() }).where(and(eq(notifications.id, id), eq(notifications.user_id, userId ?? ''), isNull(notifications.read_at)));
    return res.json(ok({ read: true }));
  } catch (error: any) {
    return res.status(error.status ?? 500).json(fail(error.code ?? 'INTERNAL_ERROR', error.message ?? 'Unknown error.', error.status ?? 500));
  }
});

// POST /api/notifications/read-all
router.post('/notifications/read-all', async (req, res) => {
  try {
    const userId = req.session?.userId;
    await db.update(notifications).set({ read_at: new Date() }).where(and(eq(notifications.user_id, userId ?? ''), isNull(notifications.read_at)));
    return res.json(ok({ read: true }));
  } catch (error: any) {
    return res.status(error.status ?? 500).json(fail(error.code ?? 'INTERNAL_ERROR', error.message ?? 'Unknown error.', error.status ?? 500));
  }
});

// GET /api/conversations
router.get('/conversations', async (req, res) => {
  try {
    const userId = req.session?.userId;
    const query = parsePagination(req);
    const result = await pool.query('SELECT c.id, c.created_at, c.updated_at, peer.id AS peer_id, peer.username AS peer_username, peer.display_name AS peer_display_name, peer.avatar_url AS peer_avatar_key, (SELECT m.body FROM messages m WHERE m.conversation_id = c.id ORDER BY m.created_at DESC LIMIT 1) AS last_message, (SELECT COUNT(*)::int FROM messages m JOIN conversation_members cm ON cm.conversation_id = c.id AND cm.user_id = $1 WHERE m.conversation_id = c.id AND m.sender_id <> $1 AND (cm.last_read_at IS NULL OR m.created_at > cm.last_read_at)) AS unread_count FROM conversations c JOIN conversation_members mine ON mine.conversation_id = c.id AND mine.user_id = $1 LEFT JOIN conversation_members other ON other.conversation_id = c.id AND other.user_id <> $1 LEFT JOIN profiles peer ON peer.id = other.user_id ORDER BY c.updated_at DESC LIMIT $2 OFFSET $3', [userId, query.limit, query.offset]);
    const rows = result.rows.map((row: any) => ({ id: row.id, created_at: row.created_at.toISOString(), updated_at: row.updated_at.toISOString(), peer: row.peer_id ? { id: row.peer_id, username: row.peer_username, display_name: row.peer_display_name, avatar_url: row.peer_avatar_key ? (await createSignedReadUrlMap([row.peer_avatar_key]))[row.peer_avatar_key] ?? null : null } : null, last_message: row.last_message, unread_count: row.unread_count }));
    const avatarKeys = rows.flatMap((r: any) => (r.peer?.avatar_url ? [r.peer.avatar_url] : []));
    const urls = await signKeys(avatarKeys);
    return res.json(ok({ conversations: rows.map((r: any) => ({ ...r, peer: r.peer ? { ...r.peer, avatar_url: urls[r.peer.avatar_key] ?? null } : null })), page: { limit: query.limit, offset: query.offset, returned: rows.length, next_offset: rows.length === query.limit ? query.offset + query.limit : null } }));
  } catch (error: any) {
    return res.status(error.status ?? 500).json(fail(error.code ?? 'INTERNAL_ERROR', error.message ?? 'Unknown error.', error.status ?? 500));
  }
});

// POST /api/conversations
router.post('/conversations', async (req, res) => {
  try {
    const userId = req.session?.userId;
    const body = req.body;
    const result = z.object({ peer_profile_id: z.string().uuid() }).safeParse(body);
    if (!result.success) return res.status(400).json(fail('VALIDATION_ERROR', 'Request body failed validation.', 400, result.error.issues));
    if (result.data.peer_profile_id === (userId ?? '')) return res.status(400).json(fail('INVALID_TARGET', 'You cannot message yourself.', 400));
    return res.status(201).json(ok({ id: 'temp-conv-id' }));
  } catch (error: any) {
    return res.status(error.status ?? 500).json(fail(error.code ?? 'INTERNAL_ERROR', error.message ?? 'Unknown error.', error.status ?? 500));
  }
});

// GET /api/conversations/:id/messages
router.get('/conversations/:id/messages', async (req, res) => {
  try {
    const userId = req.session?.userId;
    const conversationId = uuid.parse(req.params.id);
    const result = await pool.query('SELECT id, conversation_id, sender_id, body, created_at FROM messages WHERE conversation_id = $1 ORDER BY created_at DESC LIMIT $2 OFFSET $3', [conversationId, query.limit, query.offset]);
    const rows = result.rows.map((row: any) => ({ id: row.id, conversation_id: row.conversation_id, sender_id: row.sender_id, body: row.body, created_at: row.created_at.toISOString() }));
    return res.json(ok({ messages: rows, page: { limit: query.limit, offset: query.offset, returned: rows.length, next_offset: rows.length === query.limit ? query.offset + query.limit : null } }));
  } catch (error: any) {
    return res.status(error.status ?? 500).json(fail(error.code ?? 'INTERNAL_ERROR', error.message ?? 'Unknown error.', error.status ?? 500));
  }
});

// POST /api/conversations/:id/messages
router.post('/conversations/:id/messages', async (req, res) => {
  try {
    const userId = req.session?.userId;
    const conversationId = uuid.parse(req.params.id);
    const body = req.body;
    const result = z.object({ body: z.string().min(1).max(4000) }).safeParse(body);
    if (!result.success) return res.status(400).json(fail('VALIDATION_ERROR', 'Request body failed validation.', 400, result.error.issues));
    const result2 = await pool.query('INSERT INTO messages (conversation_id, sender_id, body, created_at) VALUES ($1, $2, $3, NOW()) RETURNING id, conversation_id, sender_id, body, created_at', [conversationId, userId, result.data.body]);
    const message = result2.rows[0];
    return res.status(201).json(ok({ ...message, created_at: message.created_at.toISOString() }));
  } catch (error: any) {
    return res.status(error.status ?? 500).json(fail(error.code ?? 'INTERNAL_ERROR', error.message ?? 'Unknown error.', error.status ?? 500));
  }
});

// Helper: create error
function createError(code: number, message: string) {
  const err = new Error(message);
  err.status = code;
  err.code = `ERROR_${code}`;
  return err;
}

// Export type
export type { AppEnv };
export default router;