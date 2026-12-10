import { ConvexError, v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { internal } from "./_generated/api";
import { requireUser, requireUserOrNull } from "./lib/guards";
import { isR2Configured, mediaUrl, newObjectKey, presignPutUrl } from "./lib/r2";

/**
 * The media pipeline: Cloudflare R2 object storage (S3-compatible).
 *
 * The app never sees R2 credentials. `createUploadUrl` picks an object key and
 * returns a short-lived presigned PUT URL; every read goes through `getUrl`,
 * which re-applies the visibility rules that used to live in Postgres RLS:
 *
 * - unauthenticated callers get `null` for every key;
 * - avatars are always readable (avatars are never sensitive media);
 * - post media is readable only when the post's `sensitive_review_status` is
 *   `"safe"`, the caller is the author, or the caller is staff;
 * - blocked pairs see nothing of each other, so a block between the viewer
 *   and the post author hides the media too;
 * - keys referenced by nothing yet (fresh uploads, support attachments) are
 *   readable by any authenticated caller.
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

function requireStorage(): void {
  if (!isR2Configured()) {
    throw new ConvexError(
      "Media storage is not configured. Set R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY and R2_BUCKET on the Convex deployment.",
    );
  }
}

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
 * Reserve an object key and return a presigned PUT URL. The client PUTs the
 * raw file body to `uploadUrl` with the same `content-type` header and then
 * stores `key` (the returned storage id) on a post, avatar or attachment.
 */
export const createUploadUrl = mutation({
  args: {
    bucket: BUCKET,
    contentType: v.string(),
  },
  returns: v.object({ uploadUrl: v.string(), key: v.string() }),
  handler: async (ctx, args) => {
    requireStorage();
    const user = await requireUser(ctx);
    const contentType = args.contentType.toLowerCase();
    if (!ALLOWED_TYPES.includes(contentType)) {
      throw new ConvexError("Choose an image, video, PDF or text file.");
    }
    const key = newObjectKey(args.bucket as Bucket, String(user._id), contentType);
    const uploadUrl = await presignPutUrl(key, contentType);
    return { uploadUrl, key };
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
        result[key] = await mediaUrl(key);
        continue;
      }

      const post = await findPostByStorageId(ctx, key);
      if (post) {
        const blocked = await isBlockedPair(ctx, viewer._id, post.author_id);
        const readable =
          post.sensitive_review_status === "safe" ||
          String(post.author_id) === String(viewer._id) ||
          (isStaff && !blocked);
        result[key] = readable && !blocked ? await mediaUrl(key) : null;
        continue;
      }

      // Not referenced yet: a fresh upload (before savePostMedia) or a support
      // attachment. Any signed-in caller may read it, matching the previous
      // authenticated presign behavior.
      result[key] = await mediaUrl(key);
    }

    return result;
  },
});

/**
 * Delete an object. Allowed when the caller is staff, when the object is the
 * caller's own avatar, when a post using it was authored by the caller, or
 * when nothing references it (the failed-upload cleanup path).
 *
 * The database references are removed immediately; the R2 object is deleted by
 * a scheduled action because mutations cannot make network requests.
 */
export const deleteStorage = mutation({
  args: { storageId: v.string() },
  returns: v.object({ deleted: v.boolean() }),
  handler: async (ctx, args) => {
    const userId = await requireUser(ctx);
    const remove = async () => {
      await ctx.scheduler.runAfter(0, internal.r2.removeObject, { key: args.storageId });
    };

    if (userId.is_staff) {
      await remove();
      return { deleted: true };
    }

    const avatarOwner = await findAvatarOwner(ctx, args.storageId);
    if (avatarOwner && String(avatarOwner._id) === String(userId._id)) {
      await ctx.db.patch(avatarOwner._id, { avatar_storage_id: undefined, avatar_url: "" });
      await remove();
      return { deleted: true };
    }

    const post = await findPostByStorageId(ctx, args.storageId);
    if (post) {
      if (String(post.author_id) !== String(userId._id)) throw new ConvexError("FORBIDDEN");
      await remove();
      return { deleted: true };
    }

    // Unreferenced object: only the uploader can know this key.
    await remove();
    return { deleted: true };
  },
});

/** Point the caller's avatar at an uploaded object key. */
export const setAvatar = mutation({
  args: { storageId: v.string() },
  returns: v.object({ avatar_url: v.string() }),
  handler: async (ctx, args) => {
    requireStorage();
    const user = await requireUser(ctx);
    const prefix = `avatars/${String(user._id)}/`;
    if (!args.storageId.startsWith(prefix) && !user.is_staff) {
      throw new ConvexError("AVATAR_UPLOAD_NOT_FOUND");
    }
    const url = (await mediaUrl(args.storageId)) ?? "";

    const previous = user.avatar_storage_id;
    await ctx.db.patch(user._id, {
      avatar_storage_id: args.storageId,
      avatar_url: url,
    });

    if (previous && previous !== args.storageId) {
      await ctx.scheduler.runAfter(0, internal.r2.removeObject, { key: previous });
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
    const prefix = `post-media/${String(author._id)}/`;
    if (!args.mediaStorageId.startsWith(prefix) && !author.is_staff) {
      throw new ConvexError("MEDIA_UPLOAD_NOT_FOUND");
    }
    return await ctx.db.insert("posts", {
      author_id: author._id,
      caption: args.caption,
      topic: args.topic,
      media_type: args.mediaType,
      media_storage_id: args.mediaStorageId,
      thumbnail_storage_id: args.thumbnailStorageId,
      sensitive_review_status: "pending",
      view_count: 0,
      share_count: 0,
    });
  },
});
