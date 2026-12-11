import { internal } from "../_generated/api";
import { isB2ObjectKey } from "./mediaPolicy";
import { b2UploadForObjectKey, convexStorageId } from "./storage";

/** True when a profile, another post or a support ticket still uses the key. */
async function referencedElsewhere(ctx: any, key: string): Promise<boolean> {
  const avatar = await ctx.db
    .query("users")
    .withIndex("by_avatar_storage_id", (q: any) => q.eq("avatar_storage_id", key))
    .first();
  if (avatar) return true;

  const post =
    (await ctx.db
      .query("posts")
      .withIndex("by_media_storage_id", (q: any) => q.eq("media_storage_id", key))
      .first()) ??
    (await ctx.db
      .query("posts")
      .withIndex("by_thumbnail_storage_id", (q: any) => q.eq("thumbnail_storage_id", key))
      .first());
  if (post) return true;

  const attachment = await ctx.db
    .query("support_ticket_attachments")
    .withIndex("by_storage_id", (q: any) => q.eq("storage_id", key))
    .first();
  return Boolean(attachment);
}

/**
 * Remove a post's media after the post row is gone. B2 deletes are network
 * calls, so the object delete is scheduled; the upload record is removed in
 * this mutation. Legacy Convex-storage files are deleted inline.
 */
export async function scheduleMediaCleanup(ctx: any, key: string): Promise<void> {
  if (!key || (await referencedElsewhere(ctx, key))) return;

  if (isB2ObjectKey(key)) {
    const upload = await b2UploadForObjectKey(ctx, key);
    if (upload) await ctx.db.delete(upload._id);
    await ctx.scheduler.runAfter(0, internal.b2.deleteObject, { objectKey: key });
    return;
  }

  const storageId = convexStorageId(key);
  if (!storageId) return;
  const metadata = await ctx.db.system.get("_storage", storageId);
  if (!metadata) return;
  await ctx.storage.delete(storageId);
  const upload = await ctx.db
    .query("media_uploads")
    .withIndex("by_storage_id", (q: any) => q.eq("storage_id", storageId))
    .first();
  if (upload) await ctx.db.delete(upload._id);
}
