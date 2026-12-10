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

/** One page of safe Reelyx videos, newest first. */
export const videos = query({
  args: { offset: v.optional(v.number()), limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const viewer = await requireUserOrNull(ctx);
    const offset = Math.max(args.offset ?? 0, 0);
    const limit = Math.min(Math.max(args.limit ?? 4, 1), 20);

    const rows = await ctx.db
      .query("posts")
      .withIndex("by_media_type", (q: any) =>
        q.eq("media_type", "video").eq("sensitive_review_status", "safe"),
      )
      .order("desc")
      .collect();

    const visible = [];
    for (const post of rows) {
      if (viewer && (await areBlocked(ctx, viewer._id, post.author_id))) continue;
      if (!(await canViewPost(ctx, viewer, post))) continue;
      visible.push(post);
    }
    const page = visible.slice(offset, offset + limit);
    return {
      items: await Promise.all(page.map((post) => projectVideo(ctx, viewer, post))),
      nextOffset: offset + limit < visible.length ? offset + limit : null,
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
