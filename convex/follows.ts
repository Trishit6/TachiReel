import { query, mutation } from "./_generated/server";
import { v } from "convex/values";
import {
  requireUser,
  requireUserOrNull,
  isStaff,
  followsAccepted,
  areBlocked,
  profileVisibleTo,
  avatarUrlFor,
  iso,
} from "./lib/guards";
import { insertNotification } from "./lib/notifications";

/**
 * Follows, follower lists and suggested people. Public accounts are followed
 * immediately; private (and followers-only) accounts create a pending request
 * the target must accept. Follower/following lists are privacy-aware: a
 * viewer who cannot open the profile sees nothing.
 */

const FOLLOW_LIST_PAGE = 30;

async function followRow(ctx: any, followerId: any, followedId: any) {
  return ctx.db
    .query("follows")
    .withIndex("by_follower", (q: any) => q.eq("follower_id", followerId).eq("followed_id", followedId))
    .first();
}

/** Follow. Returns "following" (accepted) or "requested" (pending). */
export const follow = mutation({
  args: { followedId: v.id("users") },
  handler: async (ctx, args) => {
    const me = await requireUser(ctx);
    if (String(me._id) === String(args.followedId)) throw new Error("You cannot follow yourself.");
    if (await areBlocked(ctx, me._id, args.followedId)) throw new Error("This account is unavailable.");

    const target = await ctx.db.get(args.followedId);
    if (!target || target.account_status !== "active") throw new Error("That account is unavailable.");

    const existing = await followRow(ctx, me._id, args.followedId);
    const immediate = (target.profile_visibility ?? "public") === "public";
    const status = immediate ? "accepted" : "pending";

    let followId = existing?._id;
    if (existing) {
      if (existing.status !== status) await ctx.db.patch(existing._id, { status });
    } else {
      followId = await ctx.db.insert("follows", {
        follower_id: me._id,
        followed_id: args.followedId,
        status,
      });
    }

    const becameFollow = status === "accepted" && existing?.status !== "accepted";
    const createdRequest = status === "pending" && !existing;
    if (becameFollow || createdRequest) {
      const actorName = me.username ? `@${me.username}` : me.display_name ?? "Someone";
      await insertNotification(ctx, {
        user_id: target._id,
        type: status === "accepted" ? "follow" : "follow_request",
        body: status === "accepted" ? `${actorName} followed you.` : `${actorName} requested to follow you.`,
        actor_id: me._id,
        target_id: String(me._id),
        dedupe_key: `${status === "accepted" ? "follow" : "follow-request"}:${followId}`,
      });
    }

    return immediate ? "following" : "requested";
  },
});

/** Unfollow (removes either a pending request or an accepted follow). */
export const unfollow = mutation({
  args: { followedId: v.id("users") },
  handler: async (ctx, args) => {
    const me = await requireUser(ctx);
    const existing = await followRow(ctx, me._id, args.followedId);
    if (existing) await ctx.db.delete(existing._id);
  },
});

/** Cancel a pending follow request. */
export const cancelRequest = mutation({
  args: { followedId: v.id("users") },
  handler: async (ctx, args) => {
    const me = await requireUser(ctx);
    const existing = await followRow(ctx, me._id, args.followedId);
    if (existing && existing.status === "pending") await ctx.db.delete(existing._id);
  },
});

/** The caller's relationship to `userId`: self | following | requested | none. */
export const state = query({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    const me = await requireUser(ctx);
    if (String(me._id) === String(args.userId)) return "self";
    const row = await followRow(ctx, me._id, args.userId);
    if (!row) return "none";
    return row.status === "accepted" ? "following" : "requested";
  },
});

/** Batch follow states for the caller (only following/requested rows). */
export const states = query({
  args: { ids: v.array(v.id("users")) },
  handler: async (ctx, args) => {
    const me = await requireUserOrNull(ctx);
    const out: Record<string, "following" | "requested"> = {};
    if (!me) return out;
    const rows = await ctx.db
      .query("follows")
      .withIndex("by_follower", (q: any) => q.eq("follower_id", me._id))
      .collect();
    const wanted = new Set(args.ids.map(String));
    for (const row of rows) {
      if (!wanted.has(String(row.followed_id))) continue;
      out[row.followed_id] = row.status === "accepted" ? "following" : "requested";
    }
    return out;
  },
});

/** Pending follow requests addressed to the caller. */
export const myRequests = query({
  args: {},
  handler: async (ctx) => {
    const me = await requireUser(ctx);
    const rows = await ctx.db
      .query("follows")
      .withIndex("by_followed", (q: any) => q.eq("followed_id", me._id).eq("status", "pending"))
      .collect();
    return Promise.all(
      rows.map(async (row: any) => {
        const follower = (await ctx.db.get(row.follower_id)) as any;
        if (
          !follower ||
          follower.account_status !== "active" ||
          await areBlocked(ctx, me._id, follower._id)
        ) return null;
        return {
          follower_id: row.follower_id,
          display_name: follower?.display_name ?? follower?.username ?? "Member",
          username: follower?.username ?? "",
          avatar_url: await avatarUrlFor(ctx, follower),
          created_at: iso(row._creationTime),
        };
      }),
    ).then((requests) => requests.filter((request): request is NonNullable<typeof request> => request !== null));
  },
});

/** Accept or reject a pending follow request addressed to the caller. */
export const respond = mutation({
  args: { followerId: v.id("users"), accept: v.boolean() },
  handler: async (ctx, args) => {
    const me = await requireUser(ctx);
    const row = await followRow(ctx, args.followerId, me._id);
    if (!row || row.followed_id !== me._id || row.status !== "pending") {
      throw new Error("That follow request no longer exists.");
    }
    if (await areBlocked(ctx, args.followerId, me._id)) {
      throw new Error("That follow request is no longer available.");
    }
    if (args.accept) await ctx.db.patch(row._id, { status: "accepted" });
    else await ctx.db.delete(row._id);
    if (args.accept) {
      const requester = await ctx.db.get(args.followerId);
      if (requester && requester.account_status === "active" && me.account_status === "active") {
        const actorName = me.username ? `@${me.username}` : me.display_name ?? "Someone";
        await insertNotification(ctx, {
          user_id: requester._id,
          type: "follow_accepted",
          body: `${actorName} accepted your follow request.`,
          actor_id: me._id,
          target_id: String(me._id),
          dedupe_key: `follow-accepted:${row._id}`,
        });
      }
    }
  },
});

/** The caller's accepted followers (own list, always visible). */
export const myFollowers = query({
  args: { limit: v.optional(v.number()), offset: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const me = await requireUser(ctx);
    const rows = await ctx.db
      .query("follows")
      .withIndex("by_followed", (q: any) => q.eq("followed_id", me._id).eq("status", "accepted"))
      .collect();
    const start = args.offset ?? 0;
    const page = rows.slice(start, start + (args.limit ?? 100));
    return Promise.all(
      page.map(async (row: any) => {
        const follower = (await ctx.db.get(row.follower_id)) as any;
        return {
          follower_id: row.follower_id,
          display_name: follower?.display_name ?? follower?.username ?? "Member",
          username: follower?.username ?? "",
          avatar_url: await avatarUrlFor(ctx, follower),
          followed_at: iso(row._creationTime),
        };
      }),
    );
  },
});

/** Remove one of the caller's followers (unfollow on their behalf). */
export const removeFollower = mutation({
  args: { followerId: v.id("users") },
  handler: async (ctx, args) => {
    const me = await requireUser(ctx);
    const row = await followRow(ctx, args.followerId, me._id);
    if (row) await ctx.db.delete(row._id);
  },
});

type FollowListRow = {
  user_id: string;
  display_name: string;
  username: string;
  avatar_url: string | null;
  bio: string | null;
  profile_visibility: "public" | "followers" | "private";
  is_minor: boolean;
  followed_at: string;
  viewer_follow_state: "self" | "following" | "requested" | "none";
  total_count: number;
};

async function followList(
  ctx: any,
  viewer: any,
  profileId: any,
  direction: "followers" | "following",
  limit: number,
  offset: number,
): Promise<FollowListRow[]> {
  const profile = await ctx.db.get(profileId);
  if (!profile) return [];
  const visible = await profileVisibleTo(ctx, viewer, profile);
  if (!visible) return [];

  const viewerId = viewer ? viewer._id : null;
  const viewerFollows = viewerId
    ? await ctx.db
        .query("follows")
        .withIndex("by_follower", (q: any) => q.eq("follower_id", viewerId))
        .collect()
    : [];
  const viewerStateFor = (otherId: any): FollowListRow["viewer_follow_state"] => {
    if (viewerId && String(viewerId) === String(otherId)) return "self";
    const row = viewerFollows.find((row: any) => String(row.followed_id) === String(otherId));
    if (!row) return "none";
    return row.status === "accepted" ? "following" : "requested";
  };

  if (direction === "followers") {
    const rows = await ctx.db
      .query("follows")
      .withIndex("by_followed", (q: any) => q.eq("followed_id", profileId).eq("status", "accepted"))
      .collect();
    const page = rows.slice(offset, offset + limit);
    return Promise.all(
      page.map(async (row: any) => {
        const person = await ctx.db.get(row.follower_id);
        return {
          user_id: row.follower_id,
          display_name: person?.display_name ?? person?.username ?? "Member",
          username: person?.username ?? "",
          avatar_url: await avatarUrlFor(ctx, person),
          bio: person?.bio ?? null,
          profile_visibility: person?.profile_visibility ?? "public",
          is_minor: Boolean(person?.is_minor),
          followed_at: iso(row._creationTime),
          viewer_follow_state: viewerStateFor(row.follower_id),
          total_count: rows.length,
        };
      }),
    );
  }

  const rows = await ctx.db
    .query("follows")
    .withIndex("by_follower", (q: any) => q.eq("follower_id", profileId))
    .collect()
    .then((all: any[]) => all.filter((row) => row.status === "accepted"));
  const page = rows.slice(offset, offset + limit);
  return Promise.all(
    page.map(async (row: any) => {
      const person = await ctx.db.get(row.followed_id);
      return {
        user_id: row.followed_id,
        display_name: person?.display_name ?? person?.username ?? "Member",
        username: person?.username ?? "",
        avatar_url: await avatarUrlFor(ctx, person),
        bio: person?.bio ?? null,
        profile_visibility: person?.profile_visibility ?? "public",
        is_minor: Boolean(person?.is_minor),
        followed_at: iso(row._creationTime),
        viewer_follow_state: viewerStateFor(row.followed_id),
        total_count: rows.length,
      };
    }),
  );
}

/** A profile's followers, privacy-aware, with the caller's follow state. */
export const profileFollowers = query({
  args: {
    profileId: v.id("users"),
    limit: v.optional(v.number()),
    offset: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const viewer = await requireUserOrNull(ctx);
    return followList(
      ctx,
      viewer,
      args.profileId,
      "followers",
      args.limit ?? FOLLOW_LIST_PAGE,
      args.offset ?? 0,
    );
  },
});

/** A profile's following list, privacy-aware, with the caller's follow state. */
export const profileFollowing = query({
  args: {
    profileId: v.id("users"),
    limit: v.optional(v.number()),
    offset: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const viewer = await requireUserOrNull(ctx);
    return followList(
      ctx,
      viewer,
      args.profileId,
      "following",
      args.limit ?? FOLLOW_LIST_PAGE,
      args.offset ?? 0,
    );
  },
});

/** Everyone the given user follows (accepted). Used by the Following feed. */
export const getFollowingIds = query({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    await requireUserOrNull(ctx);
    const rows = await ctx.db
      .query("follows")
      .withIndex("by_follower", (q: any) => q.eq("follower_id", args.userId))
      .collect();
    return rows.filter((row: any) => row.status === "accepted").map((row: any) => row.followed_id);
  },
});

/** True when `followerId` follows `followedId` with an accepted row. */
export const isFollowing = query({
  args: { followerId: v.id("users"), followedId: v.id("users") },
  handler: async (ctx, args) => {
    return followsAccepted(ctx, args.followerId, args.followedId);
  },
});

/** Suggested people: active, public, not already followed by the caller. */
export const suggested = query({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const me = await requireUserOrNull(ctx);
    const limit = args.limit ?? 4;

    const following = new Set<string>();
    if (me) {
      const rows = await ctx.db
        .query("follows")
        .withIndex("by_follower", (q: any) => q.eq("follower_id", me._id))
        .collect();
      for (const row of rows) following.add(String(row.followed_id));
    }

    const candidates = await ctx.db.query("users").withIndex("by_account_status", (q: any) => q.eq("account_status", "active")).collect();
    const out: {
      id: string;
      username: string;
      display_name: string;
      avatar_url: string | null;
      bio: string | null;
    }[] = [];
    for (const person of candidates) {
      if (me && String(person._id) === String(me._id)) continue;
      if (following.has(String(person._id))) continue;
      if ((person.profile_visibility ?? "public") !== "public") continue;
      if (me && (await areBlocked(ctx, me._id, person._id))) continue;
      out.push({
        id: person._id,
        username: person.username ?? "",
        display_name: person.display_name ?? person.username ?? "Member",
        avatar_url: await avatarUrlFor(ctx, person),
        bio: person.bio ?? null,
      });
      if (out.length >= limit) break;
    }
    return out;
  },
});

/** Follower/following counts for a set of users (Reelyx creator stats). */
export const creatorStats = query({
  args: { ids: v.array(v.id("users")) },
  handler: async (ctx, args) => {
    const out: Record<string, { follower_count: number; following_count: number }> = {};
    for (const id of args.ids) {
      const followers = await ctx.db
        .query("follows")
        .withIndex("by_followed", (q: any) => q.eq("followed_id", id).eq("status", "accepted"))
        .collect();
      const followingRows = await ctx.db
        .query("follows")
        .withIndex("by_follower", (q: any) => q.eq("follower_id", id))
        .collect();
      out[id] = {
        follower_count: followers.length,
        following_count: followingRows.filter((row: any) => row.status === "accepted").length,
      };
    }
    return out;
  },
});

// Re-exported so admin modules can reuse the staff check with one import.
export { isStaff };
