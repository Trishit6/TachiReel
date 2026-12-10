import { mutation, query } from "./_generated/server";
import { v, ConvexError } from "convex/values";
import {
  requireUser,
  requireUserOrNull,
  canViewPost,
  authorOf,
  iso,
} from "./lib/guards";
import { insertNotification } from "./lib/notifications";
import type { Doc, Id } from "./_generated/dataModel";

/**
 * Comments and one-level replies. Reads require the caller to be able to see
 * the parent post (`canViewPost`), so private accounts never leak comments.
 */

type CommentRow = {
  id: string;
  post_id: string;
  body: string;
  reply_to: string | null;
  created_at: string;
  author: { id: string; username: string; display_name: string; avatar_url: string | null } | null;
  like_count: number;
  liked: boolean;
};

async function likeCountFor(ctx: any, commentId: any): Promise<number> {
  const rows = await ctx.db
    .query("comment_likes")
    .withIndex("by_comment", (q: any) => q.eq("comment_id", commentId))
    .collect();
  return rows.length;
}

async function projectComment(ctx: any, viewer: any, comment: any): Promise<CommentRow> {
  const author = await authorOf(ctx, comment.author_id);
  let liked = false;
  if (viewer) {
    const row = await ctx.db
      .query("comment_likes")
      .withIndex("by_user", (q: any) => q.eq("user_id", viewer._id).eq("comment_id", comment._id))
      .first();
    liked = Boolean(row);
  }
  return {
    id: comment._id,
    post_id: comment.post_id,
    body: comment.body,
    reply_to: comment.reply_to ?? null,
    created_at: iso(comment._creationTime),
    author,
    like_count: await likeCountFor(ctx, comment._id),
    liked,
  };
}

/** Comments on one post, oldest first, with the viewer's like flags. */
export const list = query({
  args: { postId: v.id("posts"), limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const viewer = await requireUserOrNull(ctx);
    const post = await ctx.db.get(args.postId);
    if (!post || !(await canViewPost(ctx, viewer, post))) return [];
    const limit = Math.min(Math.max(args.limit ?? 200, 1), 500);
    const rows = await ctx.db
      .query("comments")
      .withIndex("by_post", (q: any) => q.eq("post_id", args.postId))
      .order("asc")
      .take(limit);
    return Promise.all(rows.map((row: any) => projectComment(ctx, viewer, row)));
  },
});

/** Add a comment or reply. The parent post must be visible to the caller. */
export const create = mutation({
  args: {
    postId: v.id("posts"),
    body: v.string(),
    replyTo: v.optional(v.id("comments")),
  },
  returns: v.id("comments"),
  handler: async (ctx, args) => {
    const viewer = await requireUser(ctx);
    const post = await ctx.db.get(args.postId);
    if (!post || !(await canViewPost(ctx, viewer, post))) {
      throw new ConvexError("POST_NOT_AVAILABLE");
    }
    const body = args.body.trim();
    if (!body) throw new ConvexError("EMPTY_COMMENT");
    if (body.length > 1000) throw new ConvexError("COMMENT_TOO_LONG");

    let parent: Doc<"comments"> | null = null;
    if (args.replyTo) {
      parent = await ctx.db.get(args.replyTo);
      if (!parent || String(parent.post_id) !== String(args.postId)) {
        throw new ConvexError("REPLY_TARGET_NOT_FOUND");
      }
    }

    const commentId = await ctx.db.insert("comments", {
      post_id: args.postId,
      author_id: viewer._id,
      body,
      ...(args.replyTo ? { reply_to: args.replyTo } : {}),
    });
    const recipients: Id<"users">[] = [post.author_id];
    if (parent) recipients.push(parent.author_id);
    const actorName = viewer.username ? `@${viewer.username}` : viewer.display_name ?? "Someone";
    for (const recipientId of recipients) {
      if (String(recipientId) === String(viewer._id)) continue;
      const recipient = await ctx.db.get(recipientId);
      if (!recipient || recipient.account_status !== "active") continue;
      await insertNotification(ctx, {
        user_id: recipient._id,
        type: "comment",
        body: `${actorName} commented on your post.`,
        actor_id: viewer._id,
        target_id: String(post._id),
        dedupe_key: `comment:${commentId}:${recipient._id}`,
      });
    }
    return commentId;
  },
});

/** Delete one of the caller's own comments, or any comment as staff. */
export const remove = mutation({
  args: { commentId: v.id("comments") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const viewer = await requireUser(ctx);
    const comment = await ctx.db.get(args.commentId);
    if (!comment) return null;
    const mine = String(comment.author_id) === String(viewer._id);
    if (!mine && !viewer.is_staff) throw new ConvexError("FORBIDDEN");

    const replies = await ctx.db
      .query("comments")
      .withIndex("by_post", (q: any) => q.eq("post_id", comment.post_id))
      .collect()
      .then((rows: any[]) => rows.filter((row) => String(row.reply_to) === String(comment._id)));
    for (const reply of replies) await ctx.db.delete(reply._id);

    for (const row of await ctx.db
      .query("comment_likes")
      .withIndex("by_comment", (q: any) => q.eq("comment_id", comment._id))
      .collect()) {
      await ctx.db.delete(row._id);
    }
    await ctx.db.delete(args.commentId);
    return null;
  },
});

/** Idempotent comment like/unlike. */
export const toggleLike = mutation({
  args: { commentId: v.id("comments"), liked: v.boolean() },
  handler: async (ctx, args) => {
    const viewer = await requireUser(ctx);
    const existing = await ctx.db
      .query("comment_likes")
      .withIndex("by_user", (q: any) =>
        q.eq("user_id", viewer._id).eq("comment_id", args.commentId),
      )
      .first();

    if (args.liked && !existing) {
      await ctx.db.insert("comment_likes", {
        comment_id: args.commentId,
        user_id: viewer._id,
      });
    } else if (!args.liked && existing) {
      await ctx.db.delete(existing._id);
    }

    const after = await ctx.db
      .query("comment_likes")
      .withIndex("by_user", (q: any) =>
        q.eq("user_id", viewer._id).eq("comment_id", args.commentId),
      )
      .first();
    return { liked: Boolean(after), likeCount: await likeCountFor(ctx, args.commentId) };
  },
});

/** Number of comments on a post (author/staff aware via list). */
export const countFor = query({
  args: { postId: v.id("posts") },
  handler: async (ctx, args) => {
    const rows = await ctx.db
      .query("comments")
      .withIndex("by_post", (q: any) => q.eq("post_id", args.postId))
      .collect();
    return rows.length;
  },
});
