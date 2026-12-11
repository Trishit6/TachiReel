/**
 * Shared media policy for post media.
 *
 * Both the Convex storage path (V8 functions) and the Backblaze B2 path
 * (Node action in convex/b2.ts) validate the same allowlist and size caps.
 * Keep this file free of runtime-specific imports so both runtimes can use it.
 */

export const POST_MAX_BYTES = 50 * 1024 * 1024;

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

const EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/heic": "heic",
  "image/heif": "heif",
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/webm": "webm",
};

/** B2 object keys created by this app: post-media/<user>/<uuid>.<ext>. */
export function isB2ObjectKey(value: string | null | undefined): boolean {
  if (!value) return false;
  return /^post-media\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+\.[A-Za-z0-9]{2,5}$/.test(value);
}

export function isAllowedPostType(contentType: string): boolean {
  return (POST_CONTENT_TYPES as readonly string[]).includes(contentType.toLowerCase());
}

export function extensionForType(contentType: string): string {
  return EXTENSIONS[contentType.toLowerCase()] ?? "bin";
}
