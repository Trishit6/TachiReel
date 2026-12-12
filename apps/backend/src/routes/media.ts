/**
 * Media upload routes.
 * Handles presigned URLs and direct uploads for local storage.
 */

import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../middleware/error';
import type { AuthenticatedRequest } from '../types';
import { eq, and } from 'drizzle-orm';
import { randomUUID } from 'crypto';
import * as schema from '@tachireel/shared/db';
import { config } from '../config';
import { storeUpload, deleteFile, getMaxSizeForBucket, isAllowedMimeType, MediaBucket, StoredFile } from '../services/storage';
import * as fs from 'fs';

const router = Router();

const createUploadUrlSchema = z.object({
  bucket: z.enum(['avatars', 'post-media', 'support-attachments']),
  contentType: z.string().min(1),
  size: z.number().positive(),
});

// POST /media/upload-url - Get direct upload info (for local storage, we return a session ID)
router.post('/upload-url', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;

  const data = createUploadUrlSchema.parse(req.body);
  const { bucket, contentType, size } = data;

  // Validate
  const maxSize = getMaxSizeForBucket(bucket);
  if (size > maxSize) {
    return res.status(400).json({ success: false, error: { code: 'TOO_LARGE', message: `File size exceeds ${maxSize} bytes` } });
  }

  if (!isAllowedMimeType(bucket, contentType)) {
    return res.status(400).json({ success: false, error: { code: 'INVALID_TYPE', message: `File type ${contentType} not allowed for ${bucket}` } });
  }

  // Create upload record
  const uploadId = randomUUID();
  const ext = getExtensionFromMimeType(contentType);
  const objectKey = `${getBucketDir(bucket)}/${userId}/${uploadId}.${ext}`;

  await db.insert(schema.mediaUploads).values({
    id: uploadId,
    userId: userId!,
    bucket,
    contentType,
    expiresAt: Date.now() + 15 * 60 * 1000, // 15 minutes
    provider: 'local',
    objectKey,
    size,
    createdAt: Date.now(),
  });

  // For local storage, we return the upload endpoint directly
  // Client will POST the file to /media/upload/:uploadId
  const uploadUrl = `${config.app.url}/api/v1/media/upload/${uploadId}`;

  res.json({
    success: true,
    data: {
      uploadUrl,
      uploadId,
      objectKey,
      expiresAt: Date.now() + 15 * 60 * 1000,
    },
  });
}));

// POST /media/upload/:uploadId - Direct file upload
router.post('/upload/:uploadId', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;

  const uploadId = req.params.uploadId;

  // Get upload record
  const [upload] = await db.select().from(schema.mediaUploads).where(and(eq(schema.mediaUploads.id, uploadId), eq(schema.mediaUploads.userId, userId!))).limit(1);
  if (!upload) {
    return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Upload session not found' } });
  }

  if (upload.expiresAt < Date.now()) {
    return res.status(410).json({ success: false, error: { code: 'EXPIRED', message: 'Upload session expired' } });
  }

  // Parse multipart
  const busboy = (await import('busboy')).default;
  const bb = busboy({ headers: req.headers, limits: { fileSize: upload.size } });

  return new Promise((resolve, reject) => {
    let fileBuffer: Buffer | null = null;

    bb.on('file', (_name, file, info) => {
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

      if (fileBuffer.length !== upload.size) {
        res.status(400).json({ success: false, error: { code: 'SIZE_MISMATCH', message: 'File size mismatch' } });
        resolve();
        return;
      }

      try {
        // Store file
        const stored = await storeUpload(fileBuffer, {
          bucket: upload.bucket,
          userId: userId!,
          mimeType: upload.contentType,
        });

        // Update upload record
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
      resolve();
    });

    bb.on('error', reject);
    req.pipe(bb);
  });
}));

// POST /media/confirm - Confirm upload (for compatibility with B2 flow)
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
    data: {
      objectKey: upload.objectKey,
      contentType: upload.contentType,
      size: upload.size,
    },
  });
}));

// GET /media/:storageId - Get signed URL for private media
router.get('/:storageId', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;

  const storageId = req.params.storageId;

  // Check if user has access to this media
  const [upload] = await db.select().from(schema.mediaUploads).where(eq(schema.mediaUploads.objectKey, storageId)).limit(1);
  if (!upload) {
    return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Media not found' } });
  }

  // For avatars, allow public access
  const isAvatar = storageId.startsWith('avatars/');
  if (!isAvatar && upload.userId !== userId) {
    // Check if referenced in a post the user can see
    const [post] = await db.select().from(schema.posts).where(eq(schema.posts.mediaStorageId, storageId)).limit(1);
    if (post) {
      if (post.visibility === 'private' && post.authorId !== userId) {
        return res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'Private post' } });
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
    } else {
      return res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'Not authorized' } });
    }
  }

  // Generate signed URL (valid for 1 minute)
  const signedUrl = `${config.app.url}/api/v1/media/serve/${storageId}?t=${Date.now() + 60000}&s=${generateSignature(storageId, Date.now() + 60000)}`;

  res.json({ success: true, data: { url: signedUrl, expiresAt: Date.now() + 60000 } });
}));

// GET /media/serve/:storageId - Serve file with signature verification
router.get('/serve/:storageId', asyncHandler(async (req, res) => {
  const storageId = req.params.storageId;
  const t = req.query.t;
  const s = req.query.s;

  if (!t || !s) {
    return res.status(401).json({ success: false, error: { code: 'UNAUTHORIZED', message: 'Missing signature' } });
  }

  const expiry = Number(t);
  if (Date.now() > expiry) {
    return res.status(410).json({ success: false, error: { code: 'EXPIRED', message: 'URL expired' } });
  }

  const expectedSignature = generateSignature(storageId, expiry);
  if (s !== expectedSignature) {
    return res.status(403).json({ success: false, error: { code: 'INVALID_SIGNATURE', message: 'Invalid signature' } });
  }

  // Serve file
  const filePath = `${config.storage.uploadDir}/${storageId}`;
  if (!fs.existsSync(filePath)) {
    return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'File not found' } });
  }

  // Get mime type from upload record or infer from extension
  const db = req.db!;
  const [upload] = await db.select().from(schema.mediaUploads).where(eq(schema.mediaUploads.objectKey, storageId)).limit(1);
  const mimeType = upload?.contentType || getMimeTypeFromExtension(storageId);

  res.setHeader('Content-Type', mimeType);
  res.setHeader('Cache-Control', 'public, max-age=3600');

  const stream = fs.createReadStream(filePath);
  stream.pipe(res);
}));

// DELETE /media/:storageId - Delete uploaded file
router.delete('/:storageId', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;

  const storageId = req.params.storageId;

  const [upload] = await db.select().from(schema.mediaUploads).where(and(eq(schema.mediaUploads.objectKey, storageId), eq(schema.mediaUploads.userId, userId!))).limit(1);
  if (!upload) {
    return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Media not found' } });
  }

  // Check if in use
  const [postRef] = await db.select().from(schema.posts).where(eq(schema.posts.mediaStorageId, storageId)).limit(1);
  const [avatarRef] = await db.select().from(schema.users).where(eq(schema.users.avatarStorageId, storageId)).limit(1);

  if (postRef || avatarRef) {
    return res.status(409).json({ success: false, error: { code: 'IN_USE', message: 'Media is still in use' } });
  }

  await deleteFile(storageId);
  await db.delete(schema.mediaUploads).where(eq(schema.mediaUploads.id, upload.id));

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

function getMimeTypeFromExtension(path: string): string {
  const ext = path.split('.').pop()?.toLowerCase();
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

function generateSignature(storageId: string, expiry: number): string {
  // Simple HMAC-like signature for demo - use proper crypto in production
  const crypto = require('crypto');
  const secret = config.storage.uploadDir; // Use a proper secret in production
  return crypto.createHmac('sha256', secret).update(`${storageId}:${expiry}`).digest('hex');
}

export { router as mediaRoutes };
