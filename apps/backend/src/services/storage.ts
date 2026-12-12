/**
 * Local file storage service.
 * Handles uploads to local disk with organized directory structure.
 */

import { promises as fs } from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';
import { config } from '../config';
import { MediaBucket } from '@tachireel/shared';

export interface StoredFile {
  objectKey: string;
  filePath: string;
  publicUrl: string;
  size: number;
  mimeType: string;
}

export interface UploadOptions {
  bucket: MediaBucket;
  userId: string;
  mimeType: string;
  maxSize?: number;
}

const BUCKET_DIRS: Record<MediaBucket, string> = {
  avatars: 'avatars',
  'post-media': 'posts',
  'support-attachments': 'support',
};

function getBucketDir(bucket: MediaBucket): string {
  return BUCKET_DIRS[bucket];
}

function generateObjectKey(bucket: MediaBucket, userId: string, mimeType: string): string {
  const ext = getExtensionFromMimeType(mimeType);
  const dir = getBucketDir(bucket);
  return `${dir}/${userId}/${randomUUID()}.${ext}`;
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

export function getMaxSizeForBucket(bucket: MediaBucket): number {
  switch (bucket) {
    case 'avatars':
      return config.storage.avatarMaxSize;
    case 'support-attachments':
      return config.storage.supportMaxSize;
    case 'post-media':
    default:
      return config.storage.postMaxSize;
  }
}

export function isAllowedMimeType(bucket: MediaBucket, mimeType: string): boolean {
  if (!config.storage.allowedMimeTypes.includes(mimeType)) {
    return false;
  }

  const allowedByBucket: Record<MediaBucket, string[]> = {
    avatars: ['image/jpeg', 'image/png', 'image/webp'],
    'post-media': [
      'image/jpeg',
      'image/png',
      'image/webp',
      'image/heic',
      'image/heif',
      'video/mp4',
      'video/quicktime',
      'video/webm',
    ],
    'support-attachments': [
      'image/jpeg',
      'image/png',
      'image/webp',
      'application/pdf',
      'text/plain',
    ],
  };

  return allowedByBucket[bucket]?.includes(mimeType) ?? false;
}

export async function storeUpload(
  fileBuffer: Buffer,
  options: UploadOptions
): Promise<StoredFile> {
  const { bucket, userId, mimeType } = options;
  const maxSize = options.maxSize || getMaxSizeForBucket(bucket);

  // Validate
  if (!isAllowedMimeType(bucket, mimeType)) {
    throw new Error(`File type ${mimeType} not allowed for ${bucket}`);
  }

  if (fileBuffer.length > maxSize) {
    throw new Error(`File size ${fileBuffer.length} exceeds limit ${maxSize}`);
  }

  // Generate paths
  const objectKey = generateObjectKey(bucket, userId, mimeType);
  const uploadDir = path.join(config.storage.uploadDir, path.dirname(objectKey));
  const filePath = path.join(config.storage.uploadDir, objectKey);

  // Ensure directory exists
  await fs.mkdir(uploadDir, { recursive: true });

  // Write file
  await fs.writeFile(filePath, fileBuffer);

  // Generate public URL (served via nginx)
  const publicUrl = `${config.app.webUrl}/media/${objectKey}`;

  return {
    objectKey,
    filePath,
    publicUrl,
    size: fileBuffer.length,
    mimeType,
  };
}

export async function deleteFile(objectKey: string): Promise<void> {
  const filePath = path.join(config.storage.uploadDir, objectKey);
  try {
    await fs.unlink(filePath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw error;
    }
  }
}

export async function fileExists(objectKey: string): Promise<boolean> {
  const filePath = path.join(config.storage.uploadDir, objectKey);
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

export async function getFileStream(objectKey: string) {
  const filePath = path.join(config.storage.uploadDir, objectKey);
  const { createReadStream } = await import('fs');
  return createReadStream(filePath);
}

export async function getFileStats(objectKey: string) {
  const filePath = path.join(config.storage.uploadDir, objectKey);
  return fs.stat(filePath);
}
