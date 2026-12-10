import { ConvexError } from "convex/values";
import type { Id } from "../_generated/dataModel";

export type MediaBucket = "avatars" | "post-media" | "support-attachments";

export function convexStorageId(value: string | null | undefined): Id<"_storage"> | null {
  if (!value || !/^[A-Za-z0-9_-]+$/.test(value)) return null;
  return value as Id<"_storage">;
}

export function privateMediaReference(storageId: Id<"_storage"> | string): string {
  return `tachireel-private-media:${String(storageId)}`;
}

export async function mediaUrl(ctx: any, value: string | null | undefined): Promise<string | null> {
  if (!value) return null;
  const storageId = convexStorageId(value);
  if (!storageId) return null;
  const metadata = await ctx.db.system.get("_storage", storageId);
  if (!metadata) return null;
  return await ctx.storage.getUrl(storageId);
}

export async function uploadForStorageId(ctx: any, storageId: Id<"_storage">): Promise<any | null> {
  return await ctx.db
    .query("media_uploads")
    .withIndex("by_storage_id", (q: any) => q.eq("storage_id", storageId))
    .first();
}

export async function requireOwnedUpload(
  ctx: any,
  user: any,
  value: string,
  bucket: MediaBucket,
): Promise<{ storageId: Id<"_storage">; upload: any }> {
  const storageId = convexStorageId(value);
  if (!storageId) throw new ConvexError("MEDIA_UPLOAD_NOT_FOUND");
  const upload = await uploadForStorageId(ctx, storageId);
  if (!upload || String(upload.user_id) !== String(user._id) || upload.bucket !== bucket) {
    throw new ConvexError("MEDIA_UPLOAD_NOT_FOUND");
  }
  const metadata = await ctx.db.system.get("_storage", storageId);
  if (!metadata) throw new ConvexError("MEDIA_UPLOAD_NOT_FOUND");
  return { storageId, upload };
}
