import { ConvexError } from "convex/server";
import { mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { getAuthUserId } from "@convex-dev/auth/server";
import { components } from "./_generated/api";
import { requireUser } from "./lib/guards";

/**
 * The media pipeline: Convex file storage replaces the old Cloudflare presign
 * Worker + Neon Object Storage. `generateUploadUrl` hands the client a
 * one-shot POST URL; every read goes through `getUrl`, which re-implements the
 * RLS rules that used to live in Postgres:
 *
 * - unauthenticated callers get `null` for every storage id;
 * - avatars are always readable (avatars are never sensitive media);
 * - post media is readable only when the post's `sensitive_review_status` is
 *   `"safe"`, the caller is the author, or the caller is staff;
 * - blocked pairs see nothing of each other, so a block between the viewer
 *   and the post author hides the media too;
 * - storage that no post or avatar references (fresh uploads before
 *   `savePostMedia` runs, support attachments) is readable by any
 *   authenticated caller, matching the old "signed URL after auth" behavior.
 */

/** Find the post that uses `storageId` as its media or thumbnail. */
async function findPostByStorageId(ctx: any, storageId: string): Promise<any | null> {
  return await ctx.db
    .query("posts")
    .filter((q: any) =>
      q.or(
        q.eq(q.field("media_storage_id"), storageId),
        q.eq(q.field("thumbnail_storage_id"), storageId),
      ),
    )
    .first();
}

/** The user (if any) whose avatar is exactly this storage object. */
async function findAvatarOwner(ctx: any, storageId: string): Promise<any | null> {
  return await ctx.db
    .query("users")
    .filter((q: any) => q.eq(q.field("avatar_storage_id"), storageId))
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

/** One-shot upload URL for the Convex file storage. POST the raw body to it. */
export const generateUploadUrl = mutation({
  args: {},
  handler: async (ctx: any) => {
    await requireUser(ctx);
    return await ctx.storage.generateUploadUrl();
  },
});

/**
 * Resolve storage ids to readable URLs. Returns a map storageId -> url | null.
 * Unauthenticated callers get null for every id (the map is still returned so
 * demo mode callers can treat missing keys as "no media").
 */
export const getUrl = query({
  args: { storageIds: v.array(v.id("_storage")) },
  handler: async (ctx: any, args: { storageIds: string[] }) => {
    const viewerId = await getAuthUserId(ctx, components.auth);
    const result: Record<string, string | null> = {};
    const unique = Array.from(new Set(args.storageIds.filter(Boolean)));
    if (!viewerId) {
      for (const storageId of unique) result[storageId] = null;
      return result;
    }

    const viewer = await ctx.db.get(viewerId);
    const isStaff = Boolean(viewer?.is_staff);

    for (const storageId of unique) {
      // Avatars are always readable.
      const avatarOwner = await findAvatarOwner(ctx, storageId);
      if (avatarOwner) {
        result[storageId] = await ctx.storage.getUrl(storageId);
        continue;
      }

      const post = await findPostByStorageId(ctx, storageId);
      if (post) {
        const blocked = await isBlockedPair(ctx, viewerId, post.author_id);
        const readable =
          post.sensitive_review_status === "safe" ||
          post.author_id === viewerId ||
          (isStaff && !blocked);
        result[storageId] = readable && !blocked
          ? await ctx.storage.getUrl(storageId)
          : null;
        continue;
      }

      // Not referenced by a post or avatar: a fresh upload (before
      // savePostMedia) or a support attachment. Any signed-in caller may read
      // it, matching the previous authenticated presign behavior.
      result[storageId] = await ctx.storage.getUrl(storageId);
    }

    return result;
  },
});

/**
 * Delete a storage object. Allowed when the caller is staff, when the object
 * is the caller's own avatar, when a post using it was authored by the caller,
 * or when nothing references it (the failed-upload cleanup path: only the
 * uploader can know a never-referenced id).
 */
export const deleteStorage = mutation({
  args: { storageId: v.id("_storage") },
  handler: async (ctx: any, args: { storageId: string }) => {
    const userId = await requireUser(ctx);
    const viewer = await ctx.db.get(userId);
    if (viewer?.is_staff) {
      await ctx.storage.delete(args.storageId);
      return { deleted: true as const };
    }

    const avatarOwner = await findAvatarOwner(ctx, args.storageId);
    if (avatarOwner && avatarOwner._id === userId) {
      await ctx.db.patch(avatarOwner._id, { avatar_storage_id: undefined, avatar_url: "" });
      await ctx.storage.delete(args.storageId);
      return { deleted: true as const };
    }

    const post = await findPostByStorageId(ctx, args.storageId);
    if (post) {
      if (post.author_id !== userId) throw new ConvexError("FORBIDDEN");
      await ctx.storage.delete(args.storageId);
      return { deleted: true as const };
    }

    // Unreferenced object: the only caller who can know this id is the
    // uploader (the id is never handed to anyone else), so the delete is safe.
    await ctx.storage.delete(args.storageId);
    return { deleted: true as const };
  },
});

/** Point the caller's avatar at an uploaded storage object. */
export const setAvatar = mutation({
  args: { storageId: v.id("_storage") },
  handler: async (ctx: any, args: { storageId: string }) => {
    const userId = await requireUser(ctx);
    const url = await ctx.storage.getUrl(args.storageId);
    if (!url) throw new ConvexError("AVATAR_UPLOAD_NOT_FOUND");

    const user = await ctx.db.get(userId);
    const previous = user?.avatar_storage_id;
    await ctx.db.patch(userId, {
      avatar_storage_id: args.storageId,
      avatar_url: url,
    });

    if (previous && previous !== args.storageId) {
      // The old avatar is no longer referenced once the patch lands.
      try {
        await ctx.storage.delete(previous);
      } catch {
        // Referenced elsewhere or already gone; the avatar swap still stands.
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
    mediaStorageId: v.id("_storage"),
    thumbnailStorageId: v.optional(v.id("_storage")),
    topic: v.optional(v.string()),
  },
  returns: v.id("posts"),
  handler: async (ctx: any, args: any) => {
    const authorId = await requireUser(ctx);
    return await ctx.db.insert("posts", {
      author_id: authorId,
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
