import express from 'express';
import { z } from 'zod';
import { db } from '../db/client';
import { posts, post_media, profiles, reelyx_videos } from '../db/schema';
import { fail, ok, readJson, readQuery, type AppEnv, type Pagination, paginationSchema, createSignedReadUrlMap } from '../http';
import { eq, isNull, desc } from 'drizzle-orm';

const router = express.Router();
const uuid = z.string().uuid();

router.post('/upload', async (req, res) => {
  try {
    return res.status(501).json(fail('NOT_IMPLEMENTED', 'Media upload endpoint - use direct R2 signing.', 501));
  } catch (error: any) {
    return res.status(error.status ?? 500).json(fail(error.code ?? 'INTERNAL_ERROR', error.message ?? 'Unknown error.', error.status ?? 500));
  }
});

router.get('/posts/:id', async (req, res) => {
  try {
    const postId = uuid.parse(req.params.id);
    const rows = await db.select({ id: posts.id, author_id: posts.author_id, caption: posts.caption, media_key: posts.media_key, media_type: posts.media_type, visibility: posts.visibility, sensitive_review_status: posts.sensitive_review_status, is_featured: posts.is_featured, like_count: posts.like_count, comment_count: posts.comment_count, created_at: posts.created_at }).from(posts).where(eq(posts.id, postId)).limit(1);
    const row = rows[0];
    if (!row) throw fail('NOT_FOUND', 'Post not found.', 404);
    return ok({ ...row, media_url: null });
  } catch (error: any) {
    return res.status(error.status ?? 500).json(fail(error.code ?? 'INTERNAL_ERROR', error.message ?? 'Unknown error.', error.status ?? 500));
  }
});

router.get('/posts', async (req, res) => {
  try {
    const query = readQuery(req, paginationSchema.extend({ topic: z.string().max(100).optional(), author_id: z.string().uuid().optional() }));
    const whereCond = and(
      eq(posts.sensitive_review_status, 'safe'),
      eq(posts.visibility, 'public'),
      isNull(posts.deleted_at),
      isNull(posts.removed_at),
    );
    const rows = await db.select({
      id: posts.id, author_id: posts.author_id, caption: posts.caption, media_key: posts.media_key, media_type: posts.media_type, visibility: posts.visibility, sensitive_review_status: posts.sensitive_review_status, is_featured: posts.is_featured, like_count: posts.like_count, comment_count: posts.comment_count, created_at: posts.created_at,
    }).from(posts).where(whereCond).orderBy(desc(posts.created_at)).limit(query.limit).offset(query.offset);
    const urls = await createSignedReadUrlMap(rows.map((r: any) => r.media_key));
    return ok({ items: rows.map((r: any) => ({ ...r, media_url: urls[r.media_key] ?? null })), page: { limit: query.limit, offset: query.offset, returned: rows.length, next_offset: rows.length === query.limit ? query.offset + query.limit : null } });
  } catch (error: any) {
    return res.status(error.status ?? 500).json(fail(error.code ?? 'INTERNAL_ERROR', error.message ?? 'Unknown error.', error.status ?? 500));
  }
});

router.get('/reelyx/feed', async (req, res) => {
  try {
    const query = readQuery(req, paginationSchema);
    const rows = await db.select({
      id: reelyx_videos.id, creator_id: reelyx_videos.creator_id, storage_key: reelyx_videos.storage_key, poster_key: reelyx_videos.poster_key, caption: reelyx_videos.caption, visibility: reelyx_videos.visibility, processing_status: reelyx_videos.processing_status,
    }).from(reelyx_videos).where(isNull(reelyx_videos.deleted_at)).orderBy(desc(reelyx_videos.created_at)).limit(query.limit).offset(query.offset);
    const keys = rows.map((r: any) => r.storage_key).concat(rows.map((r: any) => r.poster_key ?? '').filter(Boolean));
    const urls = await createSignedReadUrlMap(keys);
    return ok({ items: rows.map((r: any) => ({ ...r, video_url: urls[r.storage_key] ?? null, poster_url: r.poster_key ? urls[r.poster_key] ?? null : null })), page: { limit: query.limit, offset: query.offset, returned: rows.length, next_offset: rows.length === query.limit ? query.offset + query.limit : null } });
  } catch (error: any) {
    return res.status(error.status ?? 500).json(fail(error.code ?? 'INTERNAL_ERROR', error.message ?? 'Unknown error.', error.status ?? 500));
  }
});

router.get('/reelyx/:id', async (req, res) => {
  try {
    const videoId = uuid.parse(req.params.id);
    const rows = await db.select({
      id: reelyx_videos.id, creator_id: reelyx_videos.creator_id, storage_key: reelyx_videos.storage_key, poster_key: reelyx_videos.poster_key, caption: reelyx_videos.caption, audio: reelyx_videos.audio, duration_seconds: reelyx_videos.duration_seconds, is_featured: reelyx_videos.is_featured, like_count: reelyx_videos.like_count, comment_count: reelyx_videos.comment_count, view_count: reelyx_videos.view_count, share_count: reelyx_videos.share_count, save_count: reelyx_videos.save_count, created_at: reelyx_videos.created_at, visibility: reelyx_videos.visibility, processing_status: reelyx_videos.processing_status,
    }).from(reelyx_videos).where(and(eq(reelyx_videos.id, videoId), isNull(reelyx_videos.deleted_at))).limit(1);
    const row = rows[0];
    if (!row || row.processing_status !== 'ready') throw fail('NOT_FOUND', 'Video not found.', 404);
    const urls = await createSignedReadUrlMap([row.storage_key, row.poster_key ?? ''].filter(Boolean));
    return ok({ ...row, video_url: urls[row.storage_key] ?? null, poster_url: row.poster_key ? urls[row.poster_key] ?? null : null });
  } catch (error: any) {
    return res.status(error.status ?? 500).json(fail(error.code ?? 'INTERNAL_ERROR', error.message ?? 'Unknown error.', error.status ?? 500));
  }
});

router.post('/posts/:id/like', async (req, res) => {
  try {
    const postId = uuid.parse(req.params.id);
    return ok({ liked: true, like_count: 0 });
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