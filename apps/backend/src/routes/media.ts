/**
 * Media routes for the local file storage.
 *
 * Upload flow used by the app:
 *   POST /media/upload-url  -> { uploadUrl, uploadId, objectKey }
 *   PUT  <uploadUrl>        -> raw bytes, answered with { objectKey, contentType, size }
 *   POST /media/confirm     -> { objectKey, contentType, size }
 *
 * Reads go through POST /media/urls (a map of object key -> absolute URL) and
 * GET /media/file?key=... (the signed bytes). URLs are built from the request
 * host, so a phone on the LAN gets `http://<pc-ip>:3000/...` automatically.
 */

import { Router, raw } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../middleware/error';
import type { AuthenticatedRequest } from '../types';
import { eq, and, inArray } from 'drizzle-orm';
import { randomUUID } from 'crypto';
import { createHmac } from 'crypto';
import * as schema from '@tachireel/shared/db';
import { config } from '../config';
import { storeUpload, deleteFile, getMaxSizeForBucket, isAllowedMimeType, MediaBucket } from '../services/storage';
import * as fs from 'fs';
import * as path from 'path';

const router = Router();

const createUploadUrlSchema = z.object({
  bucket: z.enum(['avatars', 'post-media', 'support-attachments']),
  contentType: z.string().min(1),
  size: z.number().positive(),
});

/** Absolute prefix for this API, taken from the request so LAN clients work. */
function apiBase(req: AuthenticatedRequest): string {
  const host = req.get('host');
  return `${req.protocol}://${host}${config.apiPrefix}`;
}

function sign(key: string, expiry: number): string {
  return createHmac('sha256', config.jwt.secret).update(`${key}:${expiry}`).digest('hex');
}

function signedFileUrl(req: AuthenticatedRequest, key: string): string {
  const expiry = Date.now() + 60 * 60 * 1000;
  return `${apiBase(req)}/media/file?key=${encodeURIComponent(key)}&t=${expiry}&s=${sign(key, expiry)}`;
}

function isExternalUrl(value: string): boolean {
  return /^https?:\/\//i.test(value);
}

// POST /media/upload-url - Reserve an upload slot and return where to PUT the bytes.
router.post('/upload-url', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;

  const data = createUploadUrlSchema.parse(req.body);
  const { bucket, contentType, size } = data;

  const maxSize = getMaxSizeForBucket(bucket);
  if (size > maxSize) {
    return res.status(400).json({ success: false, error: { code: 'TOO_LARGE', message: `File size exceeds ${maxSize} bytes` } });
  }
  if (!isAllowedMimeType(bucket, contentType)) {
    return res.status(400).json({ success: false, error: { code: 'INVALID_TYPE', message: `File type ${contentType} not allowed for ${bucket}` } });
  }

  const uploadId = randomUUID();
  const ext = getExtensionFromMimeType(contentType);
  const objectKey = `${getBucketDir(bucket)}/${userId}/${uploadId}.${ext}`;

  await db.insert(schema.mediaUploads).values({
    id: uploadId,
    userId: userId!,
    bucket,
    contentType,
    expiresAt: Date.now() + 15 * 60 * 1000,
    provider: 'local',
    objectKey,
    size,
    createdAt: Date.now(),
  });

  res.json({
    success: true,
    data: {
      uploadUrl: `${apiBase(req)}/media/upload/${uploadId}`,
      uploadId,
      objectKey,
      expiresAt: Date.now() + 15 * 60 * 1000,
    },
  });
}));

// PUT /media/upload/:uploadId - Raw body upload (the client sends the file bytes).
router.put(
  '/upload/:uploadId',
  raw({ type: () => true, limit: config.storage.maxFileSize }),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const db = req.db!;
    const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
    const userId = currentUser[0]?.id;
    const uploadId = req.params.uploadId;

    const [upload] = await db.select().from(schema.mediaUploads).where(and(eq(schema.mediaUploads.id, uploadId), eq(schema.mediaUploads.userId, userId!))).limit(1);
    if (!upload) {
      return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Upload session not found' } });
    }
    if (upload.expiresAt < Date.now()) {
      return res.status(410).json({ success: false, error: { code: 'EXPIRED', message: 'Upload session expired' } });
    }

    const body = req.body as Buffer | undefined;
    if (!body || !Buffer.isBuffer(body) || body.length === 0) {
      return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'No file uploaded' } });
    }

    try {
      const stored = await storeUpload(body, {
        bucket: upload.bucket as MediaBucket,
        userId: userId!,
        mimeType: upload.contentType,
      });

      const [previous] = await db.select({ objectKey: schema.mediaUploads.objectKey }).from(schema.mediaUploads).where(eq(schema.mediaUploads.id, uploadId)).limit(1);
      if (previous?.objectKey && previous.objectKey !== stored.objectKey) {
        await deleteFile(previous.objectKey).catch(() => undefined);
      }

      await db.update(schema.mediaUploads).set({
        confirmedAt: Date.now(),
        objectKey: stored.objectKey,
        size: stored.size,
      }).where(eq(schema.mediaUploads.id, uploadId));

      res.json({
        success: true,
        data: {
          objectKey: stored.objectKey,
          contentType: stored.mimeType,
          size: stored.size,
        },
      });
    } catch (error) {
      console.error('Upload failed:', error);
      res.status(500).json({ success: false, error: { code: 'UPLOAD_FAILED', message: 'Failed to store file' } });
    }
  }),
);

// POST /media/confirm - Confirm an upload and read back its object key.
router.post('/confirm', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;
  const { uploadId } = req.body;

  const [upload] = await db.select().from(schema.mediaUploads).where(and(eq(schema.mediaUploads.id, uploadId), eq(schema.mediaUploads.userId, userId!))).limit(1);
  if (!upload) {
    return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Upload not found' } });
  }
  if (!upload.confirmedAt) {
    return res.status(400).json({ success: false, error: { code: 'NOT_CONFIRMED', message: 'Upload not yet confirmed' } });
  }

  res.json({
    success: true,
    data: { objectKey: upload.objectKey, contentType: upload.contentType, size: upload.size },
  });
}));

// POST /media/urls - Resolve a list of object keys to displayable URLs.
router.post('/urls', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const ids = Array.isArray(req.body?.storageIds) ? (req.body.storageIds as string[]) : [];
  const map: Record<string, string | null> = {};
  for (const id of ids) {
    if (!id) {
      map[id] = null;
      continue;
    }
    map[id] = isExternalUrl(id) ? id : signedFileUrl(req, id);
  }
  res.json({ success: true, data: map });
}));

// GET /media/file?key=... - Serve the bytes of a signed object key.
router.get('/file', asyncHandler(async (req, res) => {
  const key = typeof req.query.key === 'string' ? req.query.key : '';
  const expiry = Number(req.query.t);
  const signature = typeof req.query.s === 'string' ? req.query.s : '';

  if (!key || !expiry || !signature) {
    return res.status(401).json({ success: false, error: { code: 'UNAUTHORIZED', message: 'Missing signature' } });
  }
  if (Date.now() > expiry) {
    return res.status(410).json({ success: false, error: { code: 'EXPIRED', message: 'URL expired' } });
  }
  if (signature !== sign(key, expiry)) {
    return res.status(403).json({ success: false, error: { code: 'INVALID_SIGNATURE', message: 'Invalid signature' } });
  }

  const filePath = path.resolve(config.storage.uploadDir, key);
  const root = path.resolve(config.storage.uploadDir);
  if (!filePath.startsWith(root) || !fs.existsSync(filePath)) {
    return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'File not found' } });
  }

  const db = req.db as AuthenticatedRequest['db'];
  let mimeType = getMimeTypeFromExtension(key);
  if (db) {
    const [upload] = await db.select({ contentType: schema.mediaUploads.contentType }).from(schema.mediaUploads).where(eq(schema.mediaUploads.objectKey, key)).limit(1);
    if (upload?.contentType) mimeType = upload.contentType;
  }

  res.setHeader('Content-Type', mimeType);
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  fs.createReadStream(filePath).pipe(res);
}));

// GET /media/:storageId - Legacy single-key lookup. Accepts a key with slashes.
router.get('/*', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const storageId = decodeURIComponent(req.path.replace(/^\//, ''));
  if (!storageId) {
    return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Missing storage id' } });
  }
  res.json({ success: true, data: { url: isExternalUrl(storageId) ? storageId : signedFileUrl(req, storageId) } });
}));

// DELETE /media/:storageId - Delete an unused uploaded file.
router.delete('/*', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;
  const storageId = decodeURIComponent(req.path.replace(/^\//, ''));

  const [upload] = await db.select().from(schema.mediaUploads).where(and(eq(schema.mediaUploads.objectKey, storageId), eq(schema.mediaUploads.userId, userId!))).limit(1);
  if (!upload) {
    return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Media not found' } });
  }

  const [postRef] = await db.select({ id: schema.posts.id }).from(schema.posts).where(eq(schema.posts.mediaStorageId, storageId)).limit(1);
  const [avatarRef] = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.avatarStorageId, storageId)).limit(1);
  if (postRef || avatarRef) {
    return res.status(409).json({ success: false, error: { code: 'IN_USE', message: 'Media is still in use' } });
  }

  await deleteFile(storageId);
  await db.delete(schema.mediaUploads).where(inArray(schema.mediaUploads.id, [upload.id]));

  res.json({ success: true, data: { deleted: true } });
}));

function getBucketDir(bucket: MediaBucket): string {
  const map: Record<MediaBucket, string> = {
    avatars: 'avatars',
    'post-media': 'posts',
    'support-attachments': 'support',
  };
  return map[bucket];
}

function getExtensionFromMimeType(mimeType: string): string {
  const map: Record<string, string> = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'image/heic': 'heic',
    'image/heif': 'heif',
    'video/mp4': 'mp4',
    'video/quicktime': 'mov',
    'video/webm': 'webm',
    'application/pdf': 'pdf',
    'text/plain': 'txt',
  };
  return map[mimeType] || 'bin';
}

function getMimeTypeFromExtension(file: string): string {
  const ext = file.split('.').pop()?.toLowerCase();
  const map: Record<string, string> = {
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
    heic: 'image/heic',
    heif: 'image/heif',
    mp4: 'video/mp4',
    mov: 'video/quicktime',
    webm: 'video/webm',
    pdf: 'application/pdf',
    txt: 'text/plain',
  };
  return map[ext || ''] || 'application/octet-stream';
}

export { router as mediaRoutes };
