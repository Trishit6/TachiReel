import { ConvexError, v } from "convex/values";
import { internalMutation, internalQuery, mutation, query } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { can as hasAdminPermission } from "./admin";
import { canViewPost, requireUserOrNull } from "./lib/guards";
import {
  isAllowedMediaType,
  isB2ObjectKey,
  maxBytesForBucket,
  type MediaBucket,
} from "./lib/mediaPolicy";
import {
  b2UploadForObjectKey,
  convexStorageId,
  mediaUrl,
  privateMediaReference,
  publicMediaUrl,
  uploadForStorageId,
} from "./lib/storage";

/**
 * The media pipeline stores every uploaded file in a private Backblaze B2
 * bucket. Convex remains the source of truth for ownership and visibility:
 * each pending upload has an owner-bound `media_uploads` row, and every read
 * goes through `getUrl` or the authenticated /media action, which re-apply the
 * rules that used to live in Postgres RLS:
 *
 * - public avatars are served by key only when a user row references the key;
 * - post media is readable only when the post's `sensitive_review_status` is
 *   `"safe"`, the caller is the author, or the caller is staff;
 * - blocked pairs see nothing of each other, so a block between the viewer
 *   and the post author hides the media too;
 * - fresh uploads are readable only by the user who created them;
 * - support attachments are readable only by the ticket owner or staff.
 *
 * The Convex-storage branches in `getUrl` and `authorizePrivateMedia` are
 * read-only compatibility for files written before the B2 migration.
 */

/** Find the post that uses `key` as its media or thumbnail. */
async function findPostByStorageId(ctx: any, key: string): Promise<any | null> {
  const byMedia = await ctx.db
    .query("posts")
    .withIndex("by_media_storage_id", (q: any) => q.eq("media_storage_id", key))
    .first();
  if (byMedia) return byMedia;
  return await ctx.db
    .query("posts")
    .withIndex("by_thumbnail_storage_id", (q: any) => q.eq("thumbnail_storage_id", key))
    .first();
}

/** The user (if any) whose avatar is exactly this key. */
async function findAvatarOwner(ctx: any, key: string): Promise<any | null> {
  return await ctx.db
    .query("users")
    .withIndex("by_avatar_storage_id", (q: any) => q.eq("avatar_storage_id", key))
    .first();
}

async function findAttachmentByStorageId(ctx: any, key: string): Promise<any | null> {
  return await ctx.db
    .query("support_ticket_attachments")
    .withIndex("by_storage_id", (q: any) => q.eq("storage_id", key))
    .first();
}

/** True when the viewer may read a support attachment through its ticket. */
async function canViewAttachment(ctx: any, viewer: any, attachment: any): Promise<boolean> {
  const ticket = await ctx.db.get(attachment.ticket_id as Id<"support_tickets">);
  return Boolean(
    ticket &&
      (String(ticket.user_id) === String(viewer._id) ||
        hasAdminPermission(viewer, "tickets.view")),
  );
}

/**
 * Resolve object keys to readable URLs. Returns a map key -> url | null.
 * Public avatars resolve for anyone; every other key needs a signed-in viewer.
 */
export const getUrl = query({
  args: { storageIds: v.array(v.string()) },
  handler: async (ctx, args) => {
    const result: Record<string, string | null> = {};
    const unique = Array.from(new Set(args.storageIds));
    const viewer = await requireUserOrNull(ctx);

    for (const key of unique) {
      const avatarOwner = await findAvatarOwner(ctx, key);
      if (avatarOwner) {
        result[key] = isB2ObjectKey(key) ? publicMediaUrl(key) : await mediaUrl(ctx, key);
        continue;
      }
      if (!viewer) {
        result[key] = null;
        continue;
      }

      if (isB2ObjectKey(key)) {
        const post = await findPostByStorageId(ctx, key);
        if (post) {
          result[key] = (await canViewPost(ctx, viewer, post))
            ? privateMediaReference(key)
            : null;
          continue;
        }

        const attachment = await findAttachmentByStorageId(ctx, key);
        if (attachment) {
          result[key] = (await canViewAttachment(ctx, viewer, attachment))
            ? privateMediaReference(key)
            : null;
          continue;
        }

        const upload = await b2UploadForObjectKey(ctx, key);
        result[key] =
          upload && String(upload.user_id) === String(viewer._id)
            ? privateMediaReference(key)
            : null;
        continue;
      }

      const storageId = convexStorageId(key);
      if (!storageId) {
        result[key] = null;
        continue;
      }

      const post = await findPostByStorageId(ctx, storageId);
      if (post) {
        result[key] = (await canViewPost(ctx, viewer, post))
          ? privateMediaReference(storageId)
          : null;
        continue;
      }

      const attachment = await findAttachmentByStorageId(ctx, storageId);
      if (attachment) {
        result[key] = (await canViewAttachment(ctx, viewer, attachment))
          ? privateMediaReference(storageId)
          : null;
        continue;
      }

      const upload = await uploadForStorageId(ctx, storageId);
      result[key] =
        upload && String(upload.user_id) === String(viewer._id)
          ? privateMediaReference(storageId)
          : null;
    }

    return result;
  },
});

/** Internal authorization check for legacy Convex-storage files. */
export const authorizePrivateMedia = internalQuery({
  args: { storageId: v.id("_storage"), subject: v.string() },
  handler: async (ctx, args) => {
    const viewer = await ctx.db
      .query("users")
      .withIndex("by_clerk_user_id", (q: any) => q.eq("clerk_user_id", args.subject))
      .first();
    if (!viewer) return null;

    const post = await findPostByStorageId(ctx, args.storageId);
    if (post) {
      if (!(await canViewPost(ctx, viewer, post))) return null;
    } else {
      const attachment = await findAttachmentByStorageId(ctx, args.storageId);
      if (attachment) {
        if (!(await canViewAttachment(ctx, viewer, attachment))) return null;
      } else {
        const upload = await uploadForStorageId(ctx, args.storageId);
        if (!upload || String(upload.user_id) !== String(viewer._id)) return null;
      }
    }

    const metadata = await ctx.db.system.get("_storage", args.storageId);
    return metadata ? { contentType: metadata.contentType ?? "application/octet-stream" } : null;
  },
});

// ============================
// BACKBLAZE B2 UPLOAD RECORDS
// ============================
// The signing and object I/O live in convex/b2.ts ("use node"). These V8
// functions own the database side so the action never touches ctx.db.

/** Resolve a Clerk subject to the app user row (server-only). */
export const userForSubject = internalQuery({
  args: { subject: v.string() },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("users")
      .withIndex("by_clerk_user_id", (q: any) => q.eq("clerk_user_id", args.subject))
      .first();
  },
});

/** Create the owner-bound record for a pending B2 upload. */
export const beginB2Upload = internalMutation({
  args: {
    userId: v.id("users"),
    bucket: v.union(
      v.literal("avatars"),
      v.literal("post-media"),
      v.literal("support-attachments"),
    ),
    contentType: v.string(),
    size: v.number(),
    objectKey: v.string(),
  },
  returns: v.id("media_uploads"),
  handler: async (ctx, args) => {
    const user = await ctx.db.get(args.userId);
    if (!user || user.account_status !== "active") throw new ConvexError("UNAUTHENTICATED");
    const bucket = args.bucket as MediaBucket;
    if (!isAllowedMediaType(bucket, args.contentType)) {
      throw new ConvexError("MEDIA_TYPE_NOT_ALLOWED");
    }
    if (
      !Number.isFinite(args.size) ||
      args.size <= 0 ||
      args.size > maxBytesForBucket(bucket)
    ) {
      throw new ConvexError("MEDIA_TOO_LARGE");
    }
    if (!isB2ObjectKey(args.objectKey) || !args.objectKey.startsWith(`${bucket}/`)) {
      throw new ConvexError("MEDIA_OBJECT_KEY_INVALID");
    }

    return await ctx.db.insert("media_uploads", {
      user_id: user._id,
      bucket,
      content_type: args.contentType.toLowerCase(),
      expires_at: Date.now() + 15 * 60 * 1000,
      provider: "b2",
      object_key: args.objectKey,
      size: args.size,
    });
  },
});

/** The caller's pending B2 upload, for confirmation. */
export const b2UploadForConfirm = internalQuery({
  args: { uploadId: v.id("media_uploads"), userId: v.id("users") },
  handler: async (ctx, args) => {
    const upload = await ctx.db.get(args.uploadId);
    if (
      !upload ||
      upload.provider !== "b2" ||
      !upload.object_key ||
      String(upload.user_id) !== String(args.userId)
    ) {
      return null;
    }
    if (Date.now() > upload.expires_at) return null;
    return upload;
  },
});

/** Mark a B2 upload as verified; the record now authorizes the object. */
export const confirmB2Upload = internalMutation({
  args: { uploadId: v.id("media_uploads") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const upload = await ctx.db.get(args.uploadId);
    if (!upload || upload.provider !== "b2") throw new ConvexError("MEDIA_UPLOAD_NOT_FOUND");
    await ctx.db.patch(args.uploadId, { expires_at: Date.now() + 24 * 60 * 60 * 1000 });
    return null;
  },
});

/** The caller's B2 upload for an object key, for cleanup. */
export const b2UploadForDelete = internalQuery({
  args: { objectKey: v.string(), userId: v.id("users") },
  handler: async (ctx, args) => {
    const upload = await b2UploadForObjectKey(ctx, args.objectKey);
    if (!upload || upload.provider !== "b2") return null;
    if (String(upload.user_id) !== String(args.userId)) return null;
    return upload;
  },
});

/** True when an avatar, post or support attachment still references the key. */
export const b2UploadInUse = internalQuery({
  args: { objectKey: v.string() },
  handler: async (ctx, args) => {
    if (await findPostByStorageId(ctx, args.objectKey)) return true;
    if (await findAvatarOwner(ctx, args.objectKey)) return true;
    return Boolean(await findAttachmentByStorageId(ctx, args.objectKey));
  },
});

export const removeB2UploadRecord = internalMutation({
  args: { uploadId: v.id("media_uploads") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const upload = await ctx.db.get(args.uploadId);
    if (upload) await ctx.db.delete(args.uploadId);
    return null;
  },
});

/**
 * Authorize one B2 object for the /media proxy. Avatars are public because
 * they are shown on every profile surface; everything else mirrors the Convex
 * storage rules: post media follows canViewPost, support attachments follow the
 * ticket, and a fresh upload is owner-only.
 */
export const authorizeB2Media = internalQuery({
  args: { objectKey: v.string(), subject: v.optional(v.string()) },
  handler: async (ctx, args) => {
    if (!isB2ObjectKey(args.objectKey)) return null;
    const upload = await b2UploadForObjectKey(ctx, args.objectKey);
    const contentType = upload?.content_type ?? "application/octet-stream";

    if (await findAvatarOwner(ctx, args.objectKey)) {
      return { content_type: contentType, public: true };
    }
    if (!args.subject) return null;

    const viewer = await ctx.db
      .query("users")
      .withIndex("by_clerk_user_id", (q: any) => q.eq("clerk_user_id", args.subject))
      .first();
    if (!viewer) return null;

    const post = await findPostByStorageId(ctx, args.objectKey);
    if (post) {
      if (!(await canViewPost(ctx, viewer, post))) return null;
      return { content_type: contentType, public: false };
    }

    const attachment = await findAttachmentByStorageId(ctx, args.objectKey);
    if (attachment) {
      if (!(await canViewAttachment(ctx, viewer, attachment))) return null;
      return { content_type: contentType, public: false };
    }

    if (!upload || String(upload.user_id) !== String(viewer._id)) return null;
    return { content_type: contentType, public: false };
  },
});

/**
 * Legacy cleanup for a Convex-storage object that no longer has a reference.
 * New uploads never take this path.
 */
export const deleteLegacyStorage = mutation({
  args: { storageId: v.id("_storage") },
  returns: v.object({ deleted: v.boolean() }),
  handler: async (ctx, args) => {
    const user = await requireUserOrNull(ctx);
    if (!user) throw new ConvexError("UNAUTHENTICATED");
    const upload = await uploadForStorageId(ctx, args.storageId);
    if (!upload || (!user.is_staff && String(upload.user_id) !== String(user._id))) {
      throw new ConvexError("FORBIDDEN");
    }
    if (
      (await findAvatarOwner(ctx, args.storageId)) ||
      (await findPostByStorageId(ctx, args.storageId)) ||
      (await findAttachmentByStorageId(ctx, args.storageId))
    ) {
      throw new ConvexError("MEDIA_IN_USE");
    }
    await ctx.storage.delete(args.storageId);
    await ctx.db.delete(upload._id);
    return { deleted: true };
  },
});
