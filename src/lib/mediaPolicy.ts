/**
 * Media policy shared between client and Convex.
 * Keep free of runtime-specific imports.
 */

export const AVATAR_MAX_BYTES = 5 * 1024 * 1024; // 5 MiB
export const POST_MAX_BYTES = 50 * 1024 * 1024; // 50 MiB
export const SUPPORT_MAX_BYTES = 10 * 1024 * 1024; // 10 MiB

export const SUPPORTED_B2_BUCKET_NAMES = ['TachiReel-key', 'TachiReel'] as const;

export type MediaBucket = 'avatars' | 'post-media' | 'support-attachments';

export const POST_CONTENT_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
  'video/mp4',
  'video/quicktime',
  'video/webm',
] as const;

export const AVATAR_CONTENT_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'] as const;

export const SUPPORT_CONTENT_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
  'application/pdf',
  'text/plain',
] as const;

export function isAllowedMediaType(bucket: MediaBucket, mimeType: string): boolean {
  const normalized = mimeType.toLowerCase();
  switch (bucket) {
    case 'avatars':
      return AVATAR_CONTENT_TYPES.includes(normalized as typeof AVATAR_CONTENT_TYPES[number]);
    case 'post-media':
      return POST_CONTENT_TYPES.includes(normalized as typeof POST_CONTENT_TYPES[number]);
    case 'support-attachments':
      return SUPPORT_CONTENT_TYPES.includes(normalized as typeof SUPPORT_CONTENT_TYPES[number]);
  }
}

export function isAllowedPostType(mimeType: string): boolean {
  return POST_CONTENT_TYPES.includes(mimeType.toLowerCase() as typeof POST_CONTENT_TYPES[number]);
}

export function isB2ObjectKey(key: string): boolean {
  // Must start with one of the known bucket prefixes followed by /
  const prefixes = ['avatars/', 'post-media/', 'support-attachments/'] as const;
  for (const prefix of prefixes) {
    if (key.startsWith(prefix)) {
      // Ensure there's something after the prefix and no path traversal
      const rest = key.slice(prefix.length);
      // Must have a filename (something after the last /)
      const lastSlash = rest.lastIndexOf('/');
      const hasFilename = lastSlash === -1 || lastSlash < rest.length - 1;
      return rest.length > 0 && hasFilename && !rest.includes('..') && !rest.startsWith('/');
    }
  }
  return false;
}

export function bucketForObjectKey(key: string): MediaBucket | null {
  if (key.startsWith('avatars/')) return 'avatars';
  if (key.startsWith('post-media/')) return 'post-media';
  if (key.startsWith('support-attachments/')) return 'support-attachments';
  return null;
}

export function isSupportedB2BucketName(name: string): boolean {
  return SUPPORTED_B2_BUCKET_NAMES.includes(name as typeof SUPPORTED_B2_BUCKET_NAMES[number]);
}

export function maxBytesForBucket(bucket: MediaBucket): number {
  switch (bucket) {
    case 'avatars':
      return AVATAR_MAX_BYTES;
    case 'post-media':
      return POST_MAX_BYTES;
    case 'support-attachments':
      return SUPPORT_MAX_BYTES;
  }
}

export function extensionForType(mimeType: string): string {
  const normalized = mimeType.toLowerCase();
  const extensions: Record<string, string> = {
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
  return extensions[normalized] ?? 'bin';
}