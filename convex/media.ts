import { ConvexError, v } from "convex/values";
import { internalMutation, internalQuery, mutation, query } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { can as hasAdminPermission } from "./admin";
import { canViewPost, requireUser, requireUserOrNull } from "./lib/guards";
import { isAllowedPostType, isB2ObjectKey } from "./lib/mediaPolicy";
import {
  b2UploadForObjectKey,
  convexStorageId,
  mediaUrl,
  privateMediaReference,
  requireOwnedUpload,
  uploadForStorageId,
} from "./lib/storage";

/**
 * The media pipeline uses Convex File Storage. Upload ownership is recorded
 * separately because Convex storage IDs are not authorization tokens.
 *
 * `createUploadUrl` returns a short-lived upload URL; every read goes through `getUrl`,
 * which re-applies the visibility rules that used to live in Postgres RLS:
 *
 * - unauthenticated callers get `null` for every key;
 * - avatars are always readable (avatars are never sensitive media);
 * - post media is readable only when the post's `sensitive_review_status` is
 *   `"safe"`, the caller is the author, or the caller is staff;
 * - blocked pairs see nothing of each other, so a block between the viewer
 *   and the post author hides the media too;
 * - fresh uploads are readable only by the user who created them;
 * - support attachments are readable only by the ticket owner or staff.
 */

const BUCKET = v.union(
  v.literal("avatars"),
  v.literal("post-media"),
  v.literal("support-attachments"),
);

type Bucket = "avatars" | "post-media" | "support-attachments";

const ALLOWED_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
  "video/mp4",
  "video/quicktime",
  "video/webm",
  "application/pdf",
  "text/plain",
];

const AVATAR_MAX_BYTES = 5 * 1024 * 1024;
const SUPPORT_MAX_BYTES = 10 * 1024 * 1024;
const POST_MAX_BYTES = 50 * 1024 * 1024;

function isAllowedType(bucket: Bucket, contentType: string): boolean {
  if (bucket === "avatars") {
    return ["image/jpeg", "image/png", "image/webp"].includes(contentType);
  }
  if (bucket === "support-attachments") {
    return ["image/jpeg", "image/png", "image/webp", "application/pdf", "text/plain"].includes(contentType);
  }
  return ALLOWED_TYPES.includes(contentType);
}

function maxBytesFor(bucket: Bucket): number {
  if (bucket === "avatars") return AVATAR_MAX_BYTES;
  if (bucket === "support-attachments") return SUPPORT_MAX_BYTES;
  return POST_MAX_BYTES;
}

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

/** The user (if any) whose avatar is exactly this object key. */
async function findAvatarOwner(ctx: any, key: Id<"_storage">): Promise<any | null> {
  return await ctx.db
    .query("users")
    .filter((q: any) => q.eq(q.field("avatar_storage_id"), key))
    .first();
}

async function findAttachmentByStorageId(ctx: any, key: Id<"_storage">): Promise<any | null> {
  return await ctx.db
    .query("support_ticket_attachments")
    .withIndex("by_storage_id", (q: any) => q.eq("storage_id", key))
    .first();
}

/**
 * Create an upload URL and an owner-bound upload record. Convex returns the
 * storage ID after the client POSTs the file and registers it below.
 */
export const createUploadUrl = mutation({
  args: {
    bucket: BUCKET,
    contentType: v.string(),
  },
  returns: v.object({ uploadUrl: v.string(), uploadId: v.id("media_uploads") }),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    const contentType = args.contentType.toLowerCase();
    if (!isAllowedType(args.bucket, contentType)) {
      throw new ConvexError("This file type is not allowed for the selected media.");
    }
    const uploadUrl = await ctx.storage.generateUploadUrl();
    const uploadId = await ctx.db.insert("media_uploads", {
      user_id: user._id,
      bucket: args.bucket as Bucket,
      content_type: contentType,
      expires_at: Date.now() + 60 * 60 * 1000,
    });
    return { uploadUrl, uploadId };
  },
});

/** Bind the ID returned by Convex's upload endpoint to its authenticated uploader. */
export const registerUpload = mutation({
  args: { uploadId: v.id("media_uploads"), storageId: v.id("_storage") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    const upload = await ctx.db.get(args.uploadId);
    if (!upload || String(upload.user_id) !== String(user._id)) {
      throw new ConvexError("MEDIA_UPLOAD_NOT_FOUND");
    }
    if (upload.storage_id) throw new ConvexError("MEDIA_UPLOAD_ALREADY_REGISTERED");
    if (Date.now() > upload.expires_at) throw new ConvexError("MEDIA_UPLOAD_EXPIRED");

    const metadata = await ctx.db.system.get("_storage", args.storageId);
    if (
      !metadata ||
      metadata._creationTime < upload._creationTime ||
      metadata._creationTime > upload.expires_at ||
      metadata.size > maxBytesFor(upload.bucket) ||
      (metadata.contentType && metadata.contentType.toLowerCase() !== upload.content_type)
    ) {
      throw new ConvexError("MEDIA_UPLOAD_INVALID");
    }
    const existing = await uploadForStorageId(ctx, args.storageId);
    if (existing) throw new ConvexError("MEDIA_UPLOAD_ALREADY_REGISTERED");

    await ctx.db.patch(upload._id, { storage_id: args.storageId });
    return null;
  },
});

/** Internal authorization check used by the authenticated media HTTP action. */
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
        const ticket = await ctx.db.get(attachment.ticket_id as Id<"support_tickets">);
        if (
          !ticket ||
          (String(ticket.user_id) !== String(viewer._id) && !hasAdminPermission(viewer, "tickets.view"))
        ) return null;
      } else {
        const upload = await uploadForStorageId(ctx, args.storageId);
        if (!upload || String(upload.user_id) !== String(viewer._id)) return null;
      }
    }

    const metadata = await ctx.db.system.get("_storage", args.storageId);
    return metadata ? { contentType: metadata.contentType ?? "application/octet-stream" } : null;
  },
});

/** Remove an upload when the client cannot complete its registration. */
export const discardUpload = mutation({
  args: { uploadId: v.id("media_uploads"), storageId: v.optional(v.id("_storage")) },
  returns: v.null(),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    const upload = await ctx.db.get(args.uploadId);
    if (!upload || String(upload.user_id) !== String(user._id)) {
      throw new ConvexError("MEDIA_UPLOAD_NOT_FOUND");
    }
    if (args.storageId && upload.storage_id && upload.storage_id !== args.storageId) {
      throw new ConvexError("MEDIA_UPLOAD_NOT_FOUND");
    }
    const storageId = args.storageId ?? upload.storage_id;
    const metadata = storageId ? await ctx.db.system.get("_storage", storageId) : null;
    if (metadata && metadata._creationTime >= upload._creationTime) {
      await ctx.storage.delete(storageId!);
    }
    await ctx.db.delete(upload._id);
    return null;
  },
});

/**
 * Resolve object keys to readable URLs. Returns a map key -> url | null.
 * Unauthenticated callers get null for every key.
 */
export const getUrl = query({
  args: { storageIds: v.array(v.string()) },
  handler: async (ctx, args) => {
    const result: Record<string, string | null> = {};
    const unique = Array.from(new Set(args.storageIds));
    const viewer = await requireUserOrNull(ctx);
    if (!viewer) {
      for (const storageId of unique) result[String(storageId)] = null;
      return result;
    }
    for (const key of unique) {
      const storageId = convexStorageId(key);
      if (!storageId) {
        if (!isB2ObjectKey(key)) {
          result[key] = null;
          continue;
        }
        const b2Post = await findPostByStorageId(ctx, key);
        if (b2Post) {
          result[key] = (await canViewPost(ctx, viewer, b2Post))
            ? privateMediaReference(key)
            : null;
          continue;
        }
        const b2Upload = await b2UploadForObjectKey(ctx, key);
        result[key] =
          b2Upload && String(b2Upload.user_id) === String(viewer._id)
            ? privateMediaReference(key)
            : null;
        continue;
      }
      // Avatars are always readable.
      const avatarOwner = await findAvatarOwner(ctx, storageId);
      if (avatarOwner) {
        result[key] = await mediaUrl(ctx, key);
        continue;
      }

      const post = await findPostByStorageId(ctx, storageId);
      if (post) {
        result[key] = (await canViewPost(ctx, viewer, post)) ? privateMediaReference(storageId) : null;
        continue;
      }

      const attachment = await findAttachmentByStorageId(ctx, storageId);
      if (attachment) {
        const ticket = await ctx.db.get(attachment.ticket_id as Id<"support_tickets">);
        result[key] =
          ticket &&
          (String(ticket.user_id) === String(viewer._id) || hasAdminPermission(viewer, "tickets.view"))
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

/**
 * Delete an unreferenced upload, primarily for failed post creation cleanup.
 */
export const deleteStorage = mutation({
  args: { storageId: v.id("_storage") },
  returns: v.object({ deleted: v.boolean() }),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    const storageId = args.storageId;
    const upload = await uploadForStorageId(ctx, storageId);
    if (!upload || (!user.is_staff && String(upload.user_id) !== String(user._id))) {
      throw new ConvexError("FORBIDDEN");
    }
    if (
      (await findAvatarOwner(ctx, storageId)) ||
      (await findPostByStorageId(ctx, storageId)) ||
      (await findAttachmentByStorageId(ctx, storageId))
    ) {
      throw new ConvexError("MEDIA_IN_USE");
    }
    const metadata = await ctx.db.system.get("_storage", storageId);
    if (!metadata) throw new ConvexError("MEDIA_UPLOAD_NOT_FOUND");
    await ctx.storage.delete(storageId);
    await ctx.db.delete(upload._id);
    return { deleted: true };
  },
});

/**
 * The create-post flow. Inserts the post document with
 * `sensitive_review_status: "pending"` — new posts stay invisible in every
 * feed query until a staff moderation step flips the status to `"safe"`.
 */
export const savePostMedia = mutation({
  args: {
    caption: v.string(),
    mediaType: v.union(v.literal("image"), v.literal("video")),
    mediaStorageId: v.id("_storage"),
    thumbnailStorageId: v.optional(v.id("_storage")),
    topic: v.optional(v.string()),
  },
  returns: v.id("posts"),
  handler: async (ctx, args: any) => {
    const author = await requireUser(ctx);
    const { storageId: mediaStorageId } = await requireOwnedUpload(ctx, author, args.mediaStorageId, "post-media");
    const thumbnailStorageId = args.thumbnailStorageId
      ? (await requireOwnedUpload(ctx, author, args.thumbnailStorageId, "post-media")).storageId
      : undefined;
    return await ctx.db.insert("posts", {
      author_id: author._id,
      caption: args.caption,
      topic: args.topic,
      media_type: args.mediaType,
      media_storage_id: mediaStorageId,
      thumbnail_storage_id: thumbnailStorageId,
      sensitive_review_status: "pending",
      view_count: 0,
      share_count: 0,
    });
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
    contentType: v.string(),
    size: v.number(),
    objectKey: v.string(),
  },
  returns: v.id("media_uploads"),
  handler: async (ctx, args) => {
    const user = await ctx.db.get(args.userId);
    if (!user || user.account_status !== "active") throw new ConvexError("UNAUTHENTICATED");
    if (!isAllowedPostType(args.contentType)) throw new ConvexError("MEDIA_TYPE_NOT_ALLOWED");
    if (!Number.isFinite(args.size) || args.size <= 0 || args.size > POST_MAX_BYTES) {
      throw new ConvexError("MEDIA_TOO_LARGE");
    }
    if (!isB2ObjectKey(args.objectKey)) throw new ConvexError("MEDIA_OBJECT_KEY_INVALID");

    return await ctx.db.insert("media_uploads", {
      user_id: user._id,
      bucket: "post-media",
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

/** True when a post already references this object key. */
export const b2UploadInUse = internalQuery({
  args: { objectKey: v.string() },
  handler: async (ctx, args) => {
    return Boolean(await findPostByStorageId(ctx, args.objectKey));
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
 * Authorize one B2 object for the /media proxy. Mirrors the Convex storage
 * rules: post media follows canViewPost; a fresh upload is owner-only.
 */
export const authorizeB2Media = internalQuery({
  args: { objectKey: v.string(), subject: v.string() },
  handler: async (ctx, args) => {
    if (!isB2ObjectKey(args.objectKey)) return null;
    const viewer = await ctx.db
      .query("users")
      .withIndex("by_clerk_user_id", (q: any) => q.eq("clerk_user_id", args.subject))
      .first();
    if (!viewer) return null;

    const upload = await b2UploadForObjectKey(ctx, args.objectKey);
    const contentType = upload?.content_type ?? "application/octet-stream";

    const post = await findPostByStorageId(ctx, args.objectKey);
    if (post) {
      if (!(await canViewPost(ctx, viewer, post))) return null;
      return { content_type: contentType };
    }

    if (!upload || String(upload.user_id) !== String(viewer._id)) return null;
    return { content_type: contentType };
  },
});
