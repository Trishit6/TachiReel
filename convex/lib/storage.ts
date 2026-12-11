import { ConvexError } from "convex/values";
import type { Id } from "../_generated/dataModel";
import { isB2ObjectKey, type MediaBucket } from "./mediaPolicy";

/**
 * Media ownership helpers.
 *
 * New uploads are Backblaze B2 objects whose keys are recorded in
 * `media_uploads`. The Convex-storage helpers below are kept only so existing
 * rows written before the B2 migration stay readable; no new Convex storage
 * objects are created or registered.
 */

export function convexStorageId(value: string | null | undefined): Id<"_storage"> | null {
  if (!value || !/^[A-Za-z0-9_-]+$/.test(value)) return null;
  return value as Id<"_storage">;
}

export function privateMediaReference(storageId: Id<"_storage"> | string): string {
  return `tachireel-private-media:${String(storageId)}`;
}

/** Stable, server-authorized URL for public avatar objects. */
export function publicMediaUrl(objectKey: string): string {
  const site = (process.env.CONVEX_SITE_URL ?? "").replace(/\/+$/, "");
  return `${site}/media?storageId=${encodeURIComponent(objectKey)}`;
}

/** Legacy Convex-storage URL (existing avatars only). */
export async function mediaUrl(ctx: any, value: string | null | undefined): Promise<string | null> {
  if (!value) return null;
  const storageId = convexStorageId(value);
  if (!storageId) return null;
  const metadata = await ctx.db.system.get("_storage", storageId);
  if (!metadata) return null;
  return await ctx.storage.getUrl(storageId);
}

/** Legacy Convex-storage upload row for an existing file. */
export async function uploadForStorageId(ctx: any, storageId: Id<"_storage">): Promise<any | null> {
  return await ctx.db
    .query("media_uploads")
    .withIndex("by_storage_id", (q: any) => q.eq("storage_id", storageId))
    .first();
}

export async function b2UploadForObjectKey(ctx: any, objectKey: string): Promise<any | null> {
  if (!isB2ObjectKey(objectKey)) return null;
  return await ctx.db
    .query("media_uploads")
    .withIndex("by_object_key", (q: any) => q.eq("object_key", objectKey))
    .first();
}

/**
 * Verify that an object key belongs to an upload the caller owns in the
 * requested bucket. The provider flag is never trusted from the client.
 */
export async function requireOwnedB2Upload(
  ctx: any,
  user: any,
  value: string,
  bucket: MediaBucket,
): Promise<any> {
  if (!isB2ObjectKey(value)) throw new ConvexError("MEDIA_UPLOAD_NOT_FOUND");
  const upload = await b2UploadForObjectKey(ctx, value);
  if (
    !upload ||
    upload.provider !== "b2" ||
    upload.bucket !== bucket ||
    String(upload.user_id) !== String(user._id)
  ) {
    throw new ConvexError("MEDIA_UPLOAD_NOT_FOUND");
  }
  return upload;
}

/** Verify post media or a thumbnail (both live in the post-media bucket). */
export async function requireOwnedPostMedia(
  ctx: any,
  user: any,
  value: string,
): Promise<any> {
  return await requireOwnedB2Upload(ctx, user, value, "post-media");
}
