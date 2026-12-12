/**
 * Shared media policy for every Backblaze B2 upload.
 *
 * This file is imported by both the Convex runtime (V8 and Node) and the React
 * Native client, so it must stay free of runtime-specific imports. Keep the
 * allowlists, size caps and object-key rules in one place: the client checks
 * them for fast feedback and the backend re-checks them because it never trusts
 * a client-supplied type, size or key.
 */

export const AVATAR_MAX_BYTES = 5 * 1024 * 1024;
export const SUPPORT_MAX_BYTES = 10 * 1024 * 1024;
export const POST_MAX_BYTES = 50 * 1024 * 1024;

export const SUPPORTED_B2_BUCKET_NAMES = ["TachiReel", "TachiReel-key"] as const;

export const AVATAR_CONTENT_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

export const SUPPORT_CONTENT_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
  "text/plain",
] as const;

export const POST_CONTENT_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
  "video/mp4",
  "video/quicktime",
  "video/webm",
] as const;

export const MEDIA_BUCKETS = ["avatars", "post-media", "support-attachments"] as const;
export type MediaBucket = (typeof MEDIA_BUCKETS)[number];
const B2_OBJECT_KEY_PATTERN = new RegExp(
  `^(${MEDIA_BUCKETS.join("|")})/[A-Za-z0-9_-]+/[A-Za-z0-9_-]+\\.[A-Za-z0-9]{2,5}$`,
);

export function isSupportedB2BucketName(value: string): boolean {
  return SUPPORTED_B2_BUCKET_NAMES.some((supported) => supported === value);
}

const EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/heic": "heic",
  "image/heif": "heif",
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/webm": "webm",
  "application/pdf": "pdf",
  "text/plain": "txt",
};

/** B2 object keys created by this app: <bucket>/<user>/<id>.<ext>. */
export function isB2ObjectKey(value: string | null | undefined): boolean {
  return Boolean(value && B2_OBJECT_KEY_PATTERN.test(value));
}

/** The bucket encoded in an object key, or null for anything else. */
export function bucketForObjectKey(value: string | null | undefined): MediaBucket | null {
  if (!isB2ObjectKey(value)) return null;
  return value!.slice(0, value!.indexOf("/")) as MediaBucket;
}

export function isAllowedMediaType(bucket: MediaBucket, contentType: string): boolean {
  const type = contentType.toLowerCase();
  if (bucket === "avatars") return (AVATAR_CONTENT_TYPES as readonly string[]).includes(type);
  if (bucket === "support-attachments") {
    return (SUPPORT_CONTENT_TYPES as readonly string[]).includes(type);
  }
  return (POST_CONTENT_TYPES as readonly string[]).includes(type);
}

export function maxBytesForBucket(bucket: MediaBucket): number {
  if (bucket === "avatars") return AVATAR_MAX_BYTES;
  if (bucket === "support-attachments") return SUPPORT_MAX_BYTES;
  return POST_MAX_BYTES;
}

/** Kept for the post-specific call sites and older imports. */
export function isAllowedPostType(contentType: string): boolean {
  return isAllowedMediaType("post-media", contentType);
}

export function extensionForType(contentType: string): string {
  return EXTENSIONS[contentType.toLowerCase()] ?? "bin";
}
