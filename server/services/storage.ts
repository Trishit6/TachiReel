import { randomUUID } from 'node:crypto';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { fail } from '../http';
import { optionalEnv, requireEnv } from './env';

const MAX_BYTES = 50 * 1024 * 1024;
const SIGNED_URL_TTL = 15 * 60;

const ALLOWED_TYPES: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/heic': 'heic',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a',
  'application/pdf': 'pdf',
  'text/plain': 'txt',
};

let client: S3Client | null = null;

function getClient(): S3Client {
  if (client) return client;
  const endpoint = requireEnv('S3_ENDPOINT');
  const region = requireEnv('S3_REGION');
  const accessKeyId = requireEnv('S3_ACCESS_KEY_ID');
  const secretAccessKey = requireEnv('S3_SECRET_ACCESS_KEY');
  client = new S3Client({
    endpoint,
    region,
    forcePathStyle: true,
    credentials: { accessKeyId, secretAccessKey },
  });
  return client;
}

function getBucket(bucket?: string): string {
  return bucket && bucket.length > 0 ? bucket : requireEnv('S3_BUCKET');
}

function assertKey(key: string): string {
  const value = key.trim();
  if (
    value.length === 0 ||
    value.length > 512 ||
    value.includes('..') ||
    value.includes('\\') ||
    value.startsWith('/')
  ) {
    throw fail('INVALID_MEDIA_KEY', 'Invalid media key.', 400);
  }
  return value;
}

export function generateMediaKey(prefix: string, contentType: string): string {
  const extension = ALLOWED_TYPES[contentType];
  if (!extension) {
    throw fail('UNSUPPORTED_MEDIA_TYPE', 'This media type is not allowed.', 415);
  }
  const folder = prefix
    .toLowerCase()
    .replace(/[^a-z0-9/_-]/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  if (!folder) {
    throw fail('INVALID_MEDIA_KEY', 'A media folder is required.', 400);
  }
  return `${folder}/${randomUUID()}.${extension}`;
}

export function validateMediaSize(byteSize: number, maxBytes = MAX_BYTES): number {
  if (!Number.isInteger(byteSize) || byteSize <= 0 || byteSize > maxBytes || maxBytes > MAX_BYTES) {
    throw fail('MEDIA_TOO_LARGE', `Media must be between 1 byte and ${MAX_BYTES} bytes.`, 413);
  }
  return byteSize;
}

export async function createPresignedUpload(
  key: string,
  contentType: string,
  byteSize: number,
  maxBytes = MAX_BYTES,
): Promise<{ key: string; url: string; method: 'PUT'; expires_in: number; content_type: string; byte_size: number }> {
  const safeKey = assertKey(key);
  const size = validateMediaSize(byteSize, maxBytes);
  if (!ALLOWED_TYPES[contentType]) {
    throw fail('UNSUPPORTED_MEDIA_TYPE', 'This media type is not allowed.', 415);
  }
  const command = new PutObjectCommand({
    Bucket: getBucket(),
    Key: safeKey,
    ContentType: contentType,
    ContentLength: size,
  });
  const url = await getSignedUrl(getClient(), command, { expiresIn: SIGNED_URL_TTL });
  return {
    key: safeKey,
    url,
    method: 'PUT',
    expires_in: SIGNED_URL_TTL,
    content_type: contentType,
    byte_size: size,
  };
}

export async function createSignedReadUrls(
  paths: readonly string[],
  bucket?: string,
): Promise<Array<{ path: string; url: string; expires_in: number }>> {
  const targetBucket = getBucket(bucket);
  const clientInstance = getClient();
  const unique = [...new Set(paths.map((path) => assertKey(path)))];
  return Promise.all(
    unique.map(async (path) => {
      const command = new GetObjectCommand({ Bucket: targetBucket, Key: path });
      const url = await getSignedUrl(clientInstance, command, { expiresIn: SIGNED_URL_TTL });
      return { path, url, expires_in: SIGNED_URL_TTL };
    }),
  );
}

export async function createSignedReadUrlMap(
  paths: readonly string[],
  bucket?: string,
): Promise<Record<string, string>> {
  const signed = await createSignedReadUrls(paths, bucket);
  return Object.fromEntries(signed.map((item) => [item.path, item.url]));
}

export async function deleteObject(key: string, bucket?: string): Promise<void> {
  await getClient().send(
    new DeleteObjectCommand({ Bucket: getBucket(bucket), Key: assertKey(key) }),
  );
}

export function publicMediaUrl(key: string): string | null {
  const base = optionalEnv('PUBLIC_MEDIA_BASE_URL');
  if (!base) return null;
  return `${base.replace(/\/$/, '')}/${assertKey(key)}`;
}
