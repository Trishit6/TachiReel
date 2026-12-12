import { mutation, query } from "./_generated/server";
import { v } from "convex/values";
import {
  requireUser,
  requireUserOrNull,
  canViewPost,
  areBlocked,
  authorOf,
  iso,
} from "./lib/guards";

/** Reelyx reads plus the view/share counters the feed displays. */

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

async function projectVideo(ctx: any, viewer: any, post: any) {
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
    const saves = await ctx.db
      .query("saved_posts")
      .withIndex("by_post", (q: any) => q.eq("post_id", post._id))
      .collect();
    saved = saves.some((row: any) => String(row.user_id) === String(viewer._id));
  }
  return {
    id: post._id,
    caption: post.caption,
    media_storage_id: post.media_storage_id,
    thumbnail_storage_id: post.thumbnail_storage_id ?? null,
    created_at: iso(post._creationTime),
    author,
    like_count: likeCount,
    comment_count: commentCount,
    view_count: post.view_count ?? 0,
    share_count: post.share_count ?? 0,
    liked,
    saved,
  };
}

/**
 * One page of safe Reelyx videos in the smart order:
 *   1. creators the viewer follows,
 *   2. reels the viewer has not watched today,
 *   3. reels already watched today, as a fallback so the feed never runs dry.
 * Newest first inside each group. `excludeIds` holds the reels the client
 * already has, so a new page never repeats one and paging can stop cleanly.
 */
export const videos = query({
  args: {
    offset: v.optional(v.number()),
    limit: v.optional(v.number()),
    excludeIds: v.optional(v.array(v.id("posts"))),
  },
  handler: async (ctx, args) => {
    const viewer = await requireUserOrNull(ctx);
    const limit = Math.min(Math.max(args.limit ?? 4, 1), 20);
    const excluded = new Set((args.excludeIds ?? []).map(String));
    // When the client sends the reels it already holds, the next page starts at
    // the top of what is left.
    const offset = excluded.size > 0 ? 0 : Math.max(args.offset ?? 0, 0);

    const followed = new Set<string>();
    const watchedToday = new Set<string>();
    if (viewer) {
      const followingRows = await ctx.db
        .query("follows")
        .withIndex("by_follower", (q: any) => q.eq("follower_id", viewer._id))
        .collect();
      for (const row of followingRows) {
        if (row.status === "accepted") followed.add(String(row.followed_id));
      }
      const day = new Date().toISOString().slice(0, 10);
      const viewRows = await ctx.db
        .query("post_views")
        .withIndex("by_user", (q: any) => q.eq("user_id", viewer._id))
        .take(300);
      for (const row of viewRows) {
        if (row.day === day) watchedToday.add(String(row.post_id));
      }
    }

    const rows = await ctx.db
      .query("posts")
      .withIndex("by_media_type", (q: any) =>
        q.eq("media_type", "video").eq("sensitive_review_status", "safe"),
      )
      .order("desc")
      .collect();

    const visible: any[] = [];
    for (const post of rows) {
      if (excluded.has(String(post._id))) continue;
      if (viewer && (await areBlocked(ctx, viewer._id, post.author_id))) continue;
      if (!(await canViewPost(ctx, viewer, post))) continue;
      visible.push(post);
    }

    if (viewer) {
      const rank = (post: any) => {
        let value = 0;
        if (!followed.has(String(post.author_id))) value += 2;
        if (watchedToday.has(String(post._id))) value += 1;
        return value;
      };
      visible.sort((a, b) => rank(a) - rank(b) || b._creationTime - a._creationTime);
    }

    const page = visible.slice(offset, offset + limit);
    const more = offset + limit < visible.length;
    return {
      items: await Promise.all(page.map((post) => projectVideo(ctx, viewer, post))),
      nextOffset: more ? (excluded.size > 0 ? 0 : offset + limit) : null,
    };
  },
});

/** One video by id, gated by the same visibility rules as the feed. */
export const videoById = query({
  args: { id: v.id("posts") },
  handler: async (ctx, args) => {
    const viewer = await requireUserOrNull(ctx);
    const post = await ctx.db.get(args.id);
    if (!post || post.media_type !== "video") return null;
    if (!(await canViewPost(ctx, viewer, post))) return null;
    return projectVideo(ctx, viewer, post);
  },
});

/**
 * Record one view per viewer per UTC day. Anonymous viewers cannot be counted
 * (they have no user row), so signed-out playback simply returns 0.
 */
export const recordView = mutation({
  args: { postId: v.id("posts") },
  returns: v.number(),
  handler: async (ctx, args) => {
    const viewer = await requireUser(ctx);
    const post = await ctx.db.get(args.postId);
    if (!post) return 0;
    const day = new Date().toISOString().slice(0, 10);
    const existing = await ctx.db
      .query("post_views")
      .withIndex("by_post_user_day", (q: any) =>
        q.eq("post_id", args.postId).eq("user_id", viewer._id).eq("day", day),
      )
      .first();
    if (existing) return post.view_count ?? 0;
    await ctx.db.insert("post_views", {
      post_id: args.postId,
      user_id: viewer._id,
      day,
    });
    const next = (post.view_count ?? 0) + 1;
    await ctx.db.patch(args.postId, { view_count: next });
    return next;
  },
});

/** Count a share and return the new total. */
export const recordShare = mutation({
  args: { postId: v.id("posts") },
  returns: v.number(),
  handler: async (ctx, args) => {
    const viewer = await requireUser(ctx);
    const post = await ctx.db.get(args.postId);
    if (!post) return 0;
    const next = (post.share_count ?? 0) + 1;
    await ctx.db.patch(args.postId, { share_count: next });
    return next;
  },
});

/** View/share counters for a set of videos. */
export const metrics = query({
  args: { postIds: v.array(v.id("posts")) },
  handler: async (ctx, args) => {
    const out: Record<string, { view_count: number; share_count: number }> = {};
    for (const id of args.postIds) {
      const post = await ctx.db.get(id);
      if (!post) continue;
      out[id] = {
        view_count: post.view_count ?? 0,
        share_count: post.share_count ?? 0,
      };
    }
    return out;
  },
});
