import { query } from "./_generated/server";
import { v } from "convex/values";
import { requireUserOrNull, avatarUrlFor, iso } from "./lib/guards";

/**
 * Search behind the navbar and Discover. Posts use the `search_caption` index
 * and only ever return `safe` posts; people use the active-account index and
 * hide non-public accounts from strangers.
 */

export const people = query({
  args: { query: v.string(), limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const viewer = await requireUserOrNull(ctx);
    const needle = args.query.trim().toLowerCase().slice(0, 60);
    if (!needle) return [];
    const limit = Math.min(Math.max(args.limit ?? 8, 1), 30);

    // Build a set of blocked IDs if viewer is known.
    const blockedIds = new Set<string>();
    if (viewer) {
      const blockList = await ctx.db
        .query("blocks")
        .withIndex("by_blocker", (q: any) => q.eq("blocker_id", viewer._id))
        .collect();
      blockList.forEach((b: any) => blockedIds.add(String(b.blocked_id)));
    }

    const candidates = await ctx.db
      .query("users")
      .withIndex("by_account_status", (q: any) => q.eq("account_status", "active"))
      .take(500);

    const out: {
      id: string;
      username: string;
      display_name: string;
      avatar_url: string | null;
      bio: string | null;
      is_minor: boolean;
      profile_visibility: "public" | "followers" | "private";
    }[] = [];

    for (const person of candidates) {
      // Skip the viewer themselves.
      if (viewer && String(person._id) === String(viewer._id)) continue;
      // Skip blocked users.
      if (blockedIds.has(String(person._id))) continue;
      const username = (person.username ?? "").toLowerCase();
      const displayName = (person.display_name ?? "").toLowerCase();
      if (!username.includes(needle) && !displayName.includes(needle)) continue;
      const visibility = person.profile_visibility ?? "public";
      // Private accounts stay out of stranger search results.
      if (!viewer && visibility !== "public") continue;
      if (viewer && visibility === "private" && String(viewer._id) !== String(person._id)) continue;
      out.push({
        id: person._id,
        username: person.username ?? "",
        display_name: person.display_name ?? person.username ?? "Member",
        avatar_url: await avatarUrlFor(ctx, person),
        bio: person.bio ?? null,
        is_minor: Boolean(person.is_minor),
        profile_visibility: visibility,
      });
      if (out.length >= limit) break;
    }
    return out;
  },
});

export const posts = query({
  args: { query: v.string(), limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const needle = args.query.trim().slice(0, 80);
    if (!needle) return [];
    const limit = Math.min(Math.max(args.limit ?? 10, 1), 50);
    const viewer = await ctx.auth.getUserIdentity();
    const viewerId = viewer?.sub ?? null;

    // Determine blocked IDs if viewer exists.
    const blockedIds = new Set<string>();
    if (viewerId) {
      const blockList = await ctx.db
        .query("blocks")
        .withIndex("by_blocker", (q: any) => q.eq("blocker_id", viewerId))
        .collect();
      blockList.forEach((b: any) => blockedIds.add(String(b.blocked_id)));
    }

    const rows = await ctx.db
      .query("posts")
      .withSearchIndex("search_caption", (q: any) =>
        q.search("caption", needle).eq("sensitive_review_status", "safe"),
      )
      .take(limit);

    const processed = await Promise.all(
      rows.map(async (post: any) => {
        const author: any = await ctx.db.get(post.author_id);
        // Skip if author not active.
        if (!author || author.account_status !== "active") return null;
        // Skip blocked author's posts if viewer knows block list.
        if (viewerId && blockedIds.has(String(author._id))) return null;
        return {
          id: post._id,
          caption: post.caption,
          topic: post.topic ?? null,
          media_type: post.media_type,
          media_storage_id: post.media_storage_id,
          thumbnail_storage_id: post.thumbnail_storage_id ?? null,
          created_at: iso(post._creationTime),
          author_username: author.username ?? null,
          author_display_name: author.display_name ?? null,
        };
      })
    );
    return processed.filter((p: any) => p !== null);
  },
});

/** Hashtag/topic results: safe posts whose caption matches the tag, with author block/active checks. */
export const hashtag = query({
  args: { tag: v.string(), limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const tag = args.tag.trim().replace(/^#/, "").toLowerCase();
    if (!tag) return [];
    const limit = Math.min(Math.max(args.limit ?? 20, 1), 50);
    const viewer = await ctx.auth.getUserIdentity();
    const viewerId = viewer?.sub ?? null;
    const tagNeedle = `#${tag}`;

    // Fetch posts matching the hashtag via search index.
    const allRows = await ctx.db
      .query("posts")
      .withSearchIndex("search_caption", (q: any) =>
        q.search("caption", tagNeedle).eq("sensitive_review_status", "safe"),
      )
      .take(300);

    // Fetch author data for each post.
    const withAuthor = await Promise.all(
      allRows.map(async (post: any) => {
        const author = post.author_id;
        if (!author) return null;
        const a: any = await ctx.db.get(author);
        if (a.account_status !== "active") return null;
        // Blocked users' posts are hidden from the blocker.
        if (viewerId && String(a._id) !== String(viewerId)) {
          const blockList = await ctx.db
            .query("blocks")
            .withIndex("by_blocker", (q: any) => q.eq("blocker_id", viewerId))
            .collect();
          if (blockList.some((b: any) => String(b.blocked_id) === String(a._id))) return null;
        }
        return {
          id: post.id,
          caption: post.caption,
          topic: post.topic ?? null,
        };
      })
    );

    return withAuthor
      .filter((p): p is NonNullable<typeof withAuthor[number]> => p != null)
      .slice(0, limit)
      .map((post: any) => ({
        id: post.id,
        caption: post.caption,
        topic: post.topic ?? null,
      }));
  },
});