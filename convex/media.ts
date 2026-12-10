import { ConvexError, v } from "convex/values";
import { internalQuery, mutation, query } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { can as hasAdminPermission } from "./admin";
import { canViewPost, requireUser, requireUserOrNull } from "./lib/guards";
import {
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
async function findPostByStorageId(ctx: any, key: Id<"_storage">): Promise<any | null> {
  return await ctx.db
    .query("posts")
    .filter((q: any) =>
      q.or(
        q.eq(q.field("media_storage_id"), key),
        q.eq(q.field("thumbnail_storage_id"), key),
      ),
    )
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
        result[key] = null;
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
