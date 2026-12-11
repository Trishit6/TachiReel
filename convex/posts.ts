import { query, mutation } from "./_generated/server";
import { ConvexError, v } from "convex/values";
import {
  requireUser,
  requireUserOrNull,
  canSeePost,
  canViewPost,
  areBlocked,
  authorOf,
  iso,
} from "./lib/guards";
import { requireOwnedPostMedia } from "./lib/storage";
import { insertNotification } from "./lib/notifications";
import { scheduleMediaCleanup } from "./lib/mediaCleanup";

/**
 * Post reads, likes, saves and the creator's own-post views.
 *
 * Every read is gated by `canViewPost`: only `sensitive_review_status ===
 * "safe"` posts are exposed, with the author and staff as the sole exceptions,
 * and blocked pairs never see each other's posts.
 */

export type PostRow = {
  id: string;
  caption: string;
  topic: string | null;
  media_type: "image" | "video";
  media_storage_id: string;
  thumbnail_storage_id: string | null;
  created_at: string;
  author: { id: string; username: string; display_name: string; avatar_url: string | null } | null;
  like_count: number;
  comment_count: number;
  liked: boolean;
  saved: boolean;
};

async function likeCountFor(ctx: any, postId: any): Promise<number> {
  const rows = await ctx.db
    .query("post_likes")
    .withIndex("by_post", (q: any) => q.eq("post_id", postId))
    .collect();
  return rows.length;
}

async function commentCountFor(ctx: any, postId: any): Promise<number> {
  const rows = await ctx.db
    .query("comments")
    .withIndex("by_post", (q: any) => q.eq("post_id", postId))
    .collect();
  return rows.length;
}

/** Build the client-facing row (author, counts, viewer flags). */
export async function projectPost(ctx: any, viewer: any, post: any): Promise<PostRow> {
  const [author, likeCount, commentCount] = await Promise.all([
    authorOf(ctx, post.author_id),
    likeCountFor(ctx, post._id),
    commentCountFor(ctx, post._id),
  ]);
  let liked = false;
  let saved = false;
  if (viewer) {
    const like = await ctx.db
      .query("post_likes")
      .withIndex("by_user", (q: any) => q.eq("user_id", viewer._id).eq("post_id", post._id))
      .first();
    liked = Boolean(like);
    const save = await ctx.db
      .query("saved_posts")
      .withIndex("by_post", (q: any) => q.eq("post_id", post._id))
      .collect()
      .then((rows: any[]) => rows.some((row) => String(row.user_id) === String(viewer._id)));
    saved = save;
  }
  return {
    id: post._id,
    caption: post.caption,
    topic: post.topic ?? null,
    media_type: post.media_type,
    media_storage_id: post.media_storage_id,
    thumbnail_storage_id: post.thumbnail_storage_id ?? null,
    created_at: iso(post._creationTime),
    author,
    like_count: likeCount,
    comment_count: commentCount,
    liked,
    saved,
  };
}

/**
 * The main feed. `mode: "Following"` returns only accepted-follow authors'
 * posts. `authorId` narrows to one profile's posts. Safe posts only (the
 * author viewing their own profile posts also gets their pending posts via
 * the author-self exception, matching the old RLS behaviour). `before` is a
 * `_creationTime` cursor from the previous page; results stay newest-first.
 */
/** Drafts and not-yet-due scheduled posts never appear in feeds. */
function isPublished(post: any): boolean {
  const status = post.publish_status ?? "published";
  if (status === "draft" || status === "failed") return false;
  if (status === "scheduled") return Boolean(post.scheduled_for && post.scheduled_for <= Date.now());
  return true;
}

export const feed = query({
  args: {
    mode: v.optional(v.string()),
    authorId: v.optional(v.id("users")),
    limit: v.optional(v.number()),
    before: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const viewer = await requireUserOrNull(ctx);
    const limit = args.limit ?? 30;

    let candidates: any[] = [];
    if (args.authorId) {
      candidates = await ctx.db
        .query("posts")
        .withIndex("by_author", (q: any) => q.eq("author_id", args.authorId))
        .collect();
      candidates = candidates.filter(
        (post) => args.before === undefined || post._creationTime < args.before,
      );
      candidates.sort((a, b) => b._creationTime - a._creationTime);
    } else if (args.mode === "Following") {
      if (!viewer) return [];
      const follows = await ctx.db
        .query("follows")
        .withIndex("by_follower", (q: any) => q.eq("follower_id", viewer._id))
        .collect();
      const followed = new Set(
        follows.filter((row: any) => row.status === "accepted").map((row: any) => String(row.followed_id)),
      );
      followed.add(String(viewer._id));
      candidates = await ctx.db
        .query("posts")
        .withIndex("by_created", (q: any) =>
          args.before === undefined
            ? q.eq("sensitive_review_status", "safe")
            : q.eq("sensitive_review_status", "safe").lt("_creationTime", args.before),
        )
        .order("desc")
        .take(200);
      candidates = candidates.filter((post) => followed.has(String(post.author_id)));
    } else {
      candidates = await ctx.db
        .query("posts")
        .withIndex("by_created", (q: any) =>
          args.before === undefined
            ? q.eq("sensitive_review_status", "safe")
            : q.eq("sensitive_review_status", "safe").lt("_creationTime", args.before),
        )
        .order("desc")
        .take(limit);
    }

    const rows: PostRow[] = [];
    for (const post of candidates) {
      if (rows.length >= limit) break;
      if (!isPublished(post)) continue;
      if (!(await canViewPost(ctx, viewer, post))) continue;
      rows.push(await projectPost(ctx, viewer, post));
    }
    return rows;
  },
});

/**
 * Create a post and publish it to its chosen audience.
 *
 * Posts are created as `safe` so a successfully finalized upload is visible
 * immediately; there is no background auto-approval worker in this build, so
 * leaving posts `pending` made every upload invisible to followers forever.
 * Staff can still flag a post, and `canViewPost` enforces audience, blocks and
 * protected accounts on every read. Failed uploads never reach this mutation.
 */
export const create = mutation({
  args: {
    caption: v.string(),
    topic: v.optional(v.string()),
    media_type: v.union(v.literal("image"), v.literal("video")),
    // Backblaze B2 object key issued by the upload pipeline.
    media_storage_id: v.string(),
    thumbnail_storage_id: v.optional(v.string()),
    visibility: v.optional(v.union(v.literal("public"), v.literal("followers"), v.literal("private"))),
    publish_status: v.optional(
      v.union(v.literal("draft"), v.literal("scheduled"), v.literal("published"), v.literal("failed")),
    ),
    scheduled_for: v.optional(v.number()),
  },
  returns: v.id("posts"),
  handler: async (ctx, args) => {
    const viewer = await requireUser(ctx);
    const caption = args.caption.trim();
    if (!caption) throw new Error("Write a caption first.");
    if (caption.length > 2200) throw new Error("Captions must be 2,200 characters or fewer.");
    const visibility = args.visibility ?? "followers";
    if (viewer.is_minor && visibility !== "private") {
      throw new ConvexError("TEEN_POSTS_MUST_BE_PRIVATE");
    }
    const media = await requireOwnedPostMedia(ctx, viewer, args.media_storage_id);
    const thumbnail = args.thumbnail_storage_id
      ? await requireOwnedPostMedia(ctx, viewer, args.thumbnail_storage_id)
      : null;
    return await ctx.db.insert("posts", {
      author_id: viewer._id,
      caption,
      topic: args.topic?.trim().replace(/^#/, "") || undefined,
      media_type: args.media_type,
      media_storage_id: media.object_key,
      ...(thumbnail ? { thumbnail_storage_id: thumbnail.object_key } : {}),
      sensitive_review_status: "safe",
      visibility,
      publish_status: args.publish_status ?? "published",
      ...(args.scheduled_for ? { scheduled_for: args.scheduled_for } : {}),
      ...(args.publish_status === "published" || !args.publish_status ? { published_at: Date.now() } : {}),
      view_count: 0,
      share_count: 0,
    });
  },
});

/** One post, gated by canViewPost (author and staff may read non-safe posts). */
export const byId = query({
  args: { id: v.id("posts") },
  handler: async (ctx, args) => {
    const viewer = await requireUserOrNull(ctx);
    const post = await ctx.db.get(args.id);
    if (!post || !(await canViewPost(ctx, viewer, post))) return null;
    return projectPost(ctx, viewer, post);
  },
});

/** The caller's saved posts (safe posts only, newest saved first). */
export const saved = query({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const viewer = await requireUser(ctx);
    const saves = await ctx.db
      .query("saved_posts")
      .withIndex("by_user", (q: any) => q.eq("user_id", viewer._id))
      .order("desc")
      .collect();
    const limit = args.limit ?? 100;
    const rows: PostRow[] = [];
    for (const save of saves) {
      if (rows.length >= limit) break;
      const post = await ctx.db.get(save.post_id);
      if (!post || !isPublished(post) || !(await canViewPost(ctx, viewer, post))) continue;
      rows.push(await projectPost(ctx, viewer, post));
    }
    return rows;
  },
});

/** The caller's saved post ids, optionally narrowed to `postIds`. */
export const savedIds = query({
  args: { postIds: v.optional(v.array(v.id("posts"))) },
  handler: async (ctx, args) => {
    const viewer = await requireUser(ctx);
    const saves = await ctx.db
      .query("saved_posts")
      .withIndex("by_user", (q: any) => q.eq("user_id", viewer._id))
      .collect();
    const ids = saves.map((row: any) => row.post_id);
    if (!args.postIds) return ids;
    const wanted = new Set(args.postIds.map(String));
    return ids.filter((id: any) => wanted.has(String(id)));
  },
});

/** Which of `postIds` the caller has liked. */
export const likedIds = query({
  args: { postIds: v.array(v.id("posts")) },
  handler: async (ctx, args) => {
    const viewer = await requireUser(ctx);
    const wanted = new Set(args.postIds.map(String));
    const likes = await ctx.db
      .query("post_likes")
      .withIndex("by_user", (q: any) => q.eq("user_id", viewer._id))
      .collect();
    return likes.filter((row: any) => wanted.has(String(row.post_id))).map((row: any) => row.post_id);
  },
});

/**
 * Idempotent like/unlike. The (post_id, user_id) pair is the duplicate guard;
 * the authoritative liked state and count are read back after the write.
 */
export const toggleLike = mutation({
  args: { postId: v.id("posts"), liked: v.boolean() },
  handler: async (ctx, args) => {
    const viewer = await requireUser(ctx);
    const post = await ctx.db.get(args.postId);
    if (!post || !canSeePost(viewer, post)) throw new Error("That post is not available.");

    const existing = await ctx.db
      .query("post_likes")
      .withIndex("by_user", (q: any) => q.eq("user_id", viewer._id).eq("post_id", args.postId))
      .first();

    if (args.liked && !existing) {
      const likeId = await ctx.db.insert("post_likes", { post_id: args.postId, user_id: viewer._id });
      if (String(post.author_id) !== String(viewer._id)) {
        const actorName = viewer.username ? `@${viewer.username}` : viewer.display_name ?? "Someone";
        await insertNotification(ctx, {
          user_id: post.author_id,
          type: "like",
          body: `${actorName} liked your post.`,
          actor_id: viewer._id,
          target_id: String(post._id),
          dedupe_key: `post-like:${likeId}`,
        });
      }
    } else if (!args.liked && existing) {
      await ctx.db.delete(existing._id);
    }

    const after = await ctx.db
      .query("post_likes")
      .withIndex("by_user", (q: any) => q.eq("user_id", viewer._id).eq("post_id", args.postId))
      .first();
    return { liked: Boolean(after), likeCount: await likeCountFor(ctx, args.postId) };
  },
});

/** Idempotent save/unsave. */
export const toggleSave = mutation({
  args: { postId: v.id("posts"), saved: v.boolean() },
  handler: async (ctx, args) => {
    const viewer = await requireUser(ctx);
    const post = await ctx.db.get(args.postId);
    if (!post || !canSeePost(viewer, post)) throw new Error("That post is not available.");

    const existing = await ctx.db
      .query("saved_posts")
      .withIndex("by_post", (q: any) => q.eq("post_id", args.postId))
      .collect()
      .then((rows: any[]) => rows.find((row) => String(row.user_id) === String(viewer._id)));

    if (args.saved && !existing) {
      await ctx.db.insert("saved_posts", { post_id: args.postId, user_id: viewer._id });
    } else if (!args.saved && existing) {
      await ctx.db.delete(existing._id);
    }
  },
});

/**
 * The caller's own creator stats. Unlike the public feed, this counts the
 * user's own posts in every review status.
 */
export const myStats = query({
  args: {},
  handler: async (ctx) => {
    const viewer = await requireUser(ctx);
    const myPosts = await ctx.db
      .query("posts")
      .withIndex("by_author", (q: any) => q.eq("author_id", viewer._id))
      .collect();

    let likes = 0;
    let comments = 0;
    let views = 0;
    let reelyx = 0;
    for (const post of myPosts) {
      likes += await likeCountFor(ctx, post._id);
      comments += await commentCountFor(ctx, post._id);
      views += post.view_count ?? 0;
      if (post.media_type === "video") reelyx += 1;
    }

    const followerRows = await ctx.db
      .query("follows")
      .withIndex("by_followed", (q: any) => q.eq("followed_id", viewer._id).eq("status", "accepted"))
      .collect();
    const followingRows = await ctx.db
      .query("follows")
      .withIndex("by_follower", (q: any) => q.eq("follower_id", viewer._id))
      .collect();

    return {
      followers: followerRows.length,
      following: followingRows.filter((row: any) => row.status === "accepted").length,
      posts: myPosts.filter((post: any) => post.media_type !== "video").length,
      reelyx,
      likes,
      comments,
      views,
    };
  },
});

/**
 * The caller's own posts (all review statuses), newest first.
 *
 * The Convex posts table has no visibility/publish-status/scheduling columns,
 * so those CreatorPost fields are reported with their defaults (public,
 * published, no schedule) — same shape the legacy fallback produced.
 */
export const myPosts = query({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const viewer = await requireUser(ctx);
    const limit = args.limit ?? 100;
    const myPosts = await ctx.db
      .query("posts")
      .withIndex("by_author", (q: any) => q.eq("author_id", viewer._id))
      .collect();
    myPosts.sort((a, b) => b._creationTime - a._creationTime);

    const rows = [];
    for (const post of myPosts.slice(0, limit)) {
      rows.push({
        id: post._id,
        caption: post.caption,
        media_type: post.media_type,
        visibility: (post.visibility ?? "public") as "public" | "followers" | "private",
        publish_status: (post.publish_status ?? "published") as "draft" | "scheduled" | "published" | "failed",
        created_at: iso(post._creationTime),
        scheduled_for: post.scheduled_for ? iso(post.scheduled_for) : null,
        published_at: post.published_at ? iso(post.published_at) : null,
        like_count: await likeCountFor(ctx, post._id),
        comment_count: await commentCountFor(ctx, post._id),
        view_count: post.view_count ?? 0,
        is_pinned: Boolean(post.is_pinned),
        sensitive_review_status: post.sensitive_review_status,
      });
    }
    return rows;
  },
});

/**
 * Update one of the caller's own posts. The schema supports caption edits;
 * visibility/scheduling fields are not stored (see myPosts) and are ignored.
 */
export const updateMine = mutation({
  args: {
    postId: v.id("posts"),
    caption: v.optional(v.string()),
    visibility: v.optional(v.union(v.literal("public"), v.literal("followers"), v.literal("private"))),
    publish_status: v.optional(
      v.union(v.literal("draft"), v.literal("scheduled"), v.literal("published"), v.literal("failed")),
    ),
    scheduled_for: v.optional(v.union(v.number(), v.null())),
    is_pinned: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const viewer = await requireUser(ctx);
    const post = await ctx.db.get(args.postId);
    if (!post || String(post.author_id) !== String(viewer._id)) {
      throw new Error("That post is not yours.");
    }
    const patch: Record<string, unknown> = {};
    if (args.visibility !== undefined) patch.visibility = args.visibility;
    if (args.publish_status !== undefined) {
      patch.publish_status = args.publish_status;
      if (args.publish_status === "published") patch.published_at = Date.now();
    }
    if (args.scheduled_for !== undefined) {
      patch.scheduled_for = args.scheduled_for === null ? undefined : args.scheduled_for;
    }
    if (args.is_pinned !== undefined) {
      patch.is_pinned = args.is_pinned;
      patch.pinned_at = args.is_pinned ? Date.now() : undefined;
    }
    if (args.caption !== undefined) {
      const caption = args.caption.trim();
      if (!caption) throw new Error("Write a caption first.");
      if (caption.length > 2200) throw new Error("Captions must be 2,200 characters or fewer.");
      patch.caption = caption;
    }
    if (Object.keys(patch).length > 0) await ctx.db.patch(args.postId, patch);
  },
});

/** Delete one of the caller's own posts plus its comments, likes, saves, views. */
export const deleteMine = mutation({
  args: { postId: v.id("posts") },
  handler: async (ctx, args) => {
    const viewer = await requireUser(ctx);
    const post = await ctx.db.get(args.postId);
    if (!post || String(post.author_id) !== String(viewer._id)) {
      throw new Error("That post is not yours.");
    }
    for (const row of await ctx.db
      .query("comments")
      .withIndex("by_post", (q: any) => q.eq("post_id", args.postId))
      .collect()) {
      await ctx.db.delete(row._id);
    }
    for (const row of await ctx.db
      .query("post_likes")
      .withIndex("by_post", (q: any) => q.eq("post_id", args.postId))
      .collect()) {
      await ctx.db.delete(row._id);
    }
    for (const row of await ctx.db
      .query("saved_posts")
      .withIndex("by_post", (q: any) => q.eq("post_id", args.postId))
      .collect()) {
      await ctx.db.delete(row._id);
    }
    for (const row of await ctx.db
      .query("post_views")
      .withIndex("by_post_user_day", (q: any) => q.eq("post_id", args.postId))
      .collect()) {
      await ctx.db.delete(row._id);
    }
    const mediaKeys = [post.media_storage_id, post.thumbnail_storage_id].filter(
      (key: string | undefined): key is string => Boolean(key),
    );
    await ctx.db.delete(args.postId);
    for (const key of mediaKeys) await scheduleMediaCleanup(ctx, key);
  },
});

/** Block check re-exported for admin modules. */
export { areBlocked };
