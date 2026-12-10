import { ConvexError, v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { requireUser, requireUserOrNull } from "./lib/guards";
import {
  convexStorageId,
  mediaUrl,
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

/** Find the post that uses `key` as its media or thumbnail. */
async function findPostByStorageId(ctx: any, key: string): Promise<any | null> {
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
async function findAvatarOwner(ctx: any, key: string): Promise<any | null> {
  return await ctx.db
    .query("users")
    .filter((q: any) => q.eq(q.field("avatar_storage_id"), key))
    .first();
}

async function findAttachmentByStorageId(ctx: any, key: string): Promise<any | null> {
  return await ctx.db
    .query("support_ticket_attachments")
    .withIndex("by_storage_id", (q: any) => q.eq("storage_id", key))
    .first();
}

/** True when a block exists between the two users in either direction. */
async function isBlockedPair(ctx: any, a: any, b: any): Promise<boolean> {
  if (!a || !b || a === b) return false;
  const one = await ctx.db
    .query("blocks")
    .withIndex("by_blocker", (q: any) => q.eq("blocker_id", a).eq("blocked_id", b))
    .first();
  if (one) return true;
  const two = await ctx.db
    .query("blocks")
    .withIndex("by_blocker", (q: any) => q.eq("blocker_id", b).eq("blocked_id", a))
    .first();
  return Boolean(two);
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
    if (!ALLOWED_TYPES.includes(contentType)) {
      throw new ConvexError("Choose an image, video, PDF or text file.");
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
      metadata.size > 50 * 1024 * 1024 ||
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

/** Remove an upload when the client cannot complete its registration. */
export const discardUpload = mutation({
  args: { uploadId: v.id("media_uploads"), storageId: v.id("_storage") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    const upload = await ctx.db.get(args.uploadId);
    if (!upload || String(upload.user_id) !== String(user._id)) {
      throw new ConvexError("MEDIA_UPLOAD_NOT_FOUND");
    }
    if (upload.storage_id && String(upload.storage_id) !== String(args.storageId)) {
      throw new ConvexError("MEDIA_UPLOAD_NOT_FOUND");
    }
    const metadata = await ctx.db.system.get("_storage", args.storageId);
    if (metadata && metadata._creationTime >= upload._creationTime) {
      await ctx.storage.delete(args.storageId);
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
  handler: async (ctx, args: { storageIds: string[] }) => {
    const result: Record<string, string | null> = {};
    const unique = Array.from(new Set(args.storageIds.filter(Boolean)));
    const viewer = await requireUserOrNull(ctx);
    if (!viewer) {
      for (const key of unique) result[key] = null;
      return result;
    }
    const isStaff = Boolean(viewer.is_staff);

    for (const key of unique) {
      // Avatars are always readable.
      const avatarOwner = await findAvatarOwner(ctx, key);
      if (avatarOwner) {
        result[key] = await mediaUrl(ctx, key);
        continue;
      }

      const post = await findPostByStorageId(ctx, key);
      if (post) {
        const blocked = await isBlockedPair(ctx, viewer._id, post.author_id);
        const readable =
          post.sensitive_review_status === "safe" ||
          String(post.author_id) === String(viewer._id) ||
          (isStaff && !blocked);
        result[key] = readable && !blocked ? await mediaUrl(ctx, key) : null;
        continue;
      }

      const attachment = await findAttachmentByStorageId(ctx, key);
      if (attachment) {
        const ticket = (await ctx.db.get(attachment.ticket_id)) as any;
        result[key] =
          ticket && (isStaff || String(ticket.user_id) === String(viewer._id))
            ? await mediaUrl(ctx, key)
            : null;
        continue;
      }

      const storageId = convexStorageId(key);
      if (!storageId) {
        result[key] = null;
        continue;
      }
      const upload = await uploadForStorageId(ctx, storageId);
      result[key] =
        upload && String(upload.user_id) === String(viewer._id)
          ? await mediaUrl(ctx, String(storageId))
          : null;
    }

    return result;
  },
});

/**
 * Delete an unreferenced upload, primarily for failed post creation cleanup.
 */
export const deleteStorage = mutation({
  args: { storageId: v.string() },
  returns: v.object({ deleted: v.boolean() }),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    const storageId = convexStorageId(args.storageId);
    if (!storageId) throw new ConvexError("MEDIA_UPLOAD_NOT_FOUND");
    const upload = await uploadForStorageId(ctx, storageId);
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
    const metadata = await ctx.db.system.get("_storage", storageId);
    if (!metadata) throw new ConvexError("MEDIA_UPLOAD_NOT_FOUND");
    await ctx.storage.delete(storageId);
    await ctx.db.delete(upload._id);
    return { deleted: true };
  },
});

/** Point the caller's avatar at an uploaded object key. */
export const setAvatar = mutation({
  args: { storageId: v.string() },
  returns: v.object({ avatar_url: v.string() }),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    const { storageId } = await requireOwnedUpload(ctx, user, args.storageId, "avatars");
    const url = (await mediaUrl(ctx, args.storageId)) ?? "";
    if (!url) throw new ConvexError("MEDIA_UPLOAD_NOT_FOUND");

    const previous = user.avatar_storage_id;
    await ctx.db.patch(user._id, {
      avatar_storage_id: String(storageId),
      avatar_url: url,
    });

    if (previous && previous !== String(storageId)) {
      const previousId = convexStorageId(previous);
      const previousUpload = previousId ? await uploadForStorageId(ctx, previousId) : null;
      if (
        previousId &&
        previousUpload &&
        previousUpload.bucket === "avatars" &&
        String(previousUpload.user_id) === String(user._id) &&
        !(await findPostByStorageId(ctx, previous)) &&
        !(await findAttachmentByStorageId(ctx, previous))
      ) {
        const previousMetadata = await ctx.db.system.get("_storage", previousId);
        if (previousMetadata) await ctx.storage.delete(previousId);
        await ctx.db.delete(previousUpload._id);
      }
    }
    return { avatar_url: url };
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
    mediaStorageId: v.string(),
    thumbnailStorageId: v.optional(v.string()),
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
      media_storage_id: String(mediaStorageId),
      thumbnail_storage_id: thumbnailStorageId ? String(thumbnailStorageId) : undefined,
      sensitive_review_status: "pending",
      view_count: 0,
      share_count: 0,
    });
  },
});
