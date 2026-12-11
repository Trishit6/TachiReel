import { ConvexError } from "convex/values";
import { mediaUrl, publicMediaUrl } from "./storage";
import { isB2ObjectKey } from "./mediaPolicy";

/**
 * Shared access-control helpers for the content core.
 *
 * The row-level rules that used to live in Postgres RLS live here instead:
 *  - only `sensitive_review_status === "safe"` posts are visible (the author
 *    and staff users are the sole exceptions);
 *  - private profiles are hidden unless the viewer follows them (an accepted
 *    `follows` row);
 *  - blocked pairs see nothing of each other;
 *  - `is_minor` users never see flagged (sensitive) content.
 *
 * The `users` table doubles as the profile: its `_id` is the "profile id" the
 * client has always used.
 */

// The generated stubs are untyped until `npx convex dev` regenerates
// `_generated/`; treat documents as `any` so typed refs can drop in.
export type UserDoc = any;
export type PostDoc = any;

/** The Clerk user id (JWT `sub`) behind the current request, if any. */
export async function clerkUserId(ctx: any): Promise<string | null> {
  const identity = await ctx.auth.getUserIdentity();
  return identity?.subject ?? null;
}

/** The app user row mapped to the caller's Clerk account, if any. */
export async function userByIdentity(ctx: any): Promise<UserDoc | null> {
  const subject = await clerkUserId(ctx);
  if (!subject) return null;
  return (
    (await ctx.db
      .query("users")
      .withIndex("by_clerk_user_id", (q: any) => q.eq("clerk_user_id", subject))
      .first()) ?? null
  );
}

/** The signed-in user document, or a ConvexError("UNAUTHENTICATED"). */
export async function requireUser(ctx: any): Promise<UserDoc> {
  const doc = await userByIdentity(ctx);
  if (!doc) throw new ConvexError("UNAUTHENTICATED");
  return doc;
}

/** The signed-in user document, or null when there is no session. */
export async function requireUserOrNull(ctx: any): Promise<UserDoc | null> {
  return await userByIdentity(ctx);
}

/** Staff re-read from the database on every check; never trust client args. */
export async function isStaff(ctx: any, userId?: any): Promise<boolean> {
  if (!userId) return false;
  const doc = await ctx.db.get(userId);
  return Boolean(doc?.is_staff);
}

/** True when `viewerId` follows `targetId` with an accepted row. */
export async function followsAccepted(ctx: any, viewerId: any, targetId: any): Promise<boolean> {
  if (!viewerId || !targetId || String(viewerId) === String(targetId)) return false;
  const existing = await ctx.db
    .query("follows")
    .withIndex("by_follower", (q: any) => q.eq("follower_id", viewerId).eq("followed_id", targetId))
    .first();
  return existing?.status === "accepted";
}

/** True when either side blocked the other. */
export async function areBlocked(ctx: any, a: any, b: any): Promise<boolean> {
  if (!a || !b || String(a) === String(b)) return false;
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
 * Pure visibility rule for one post.
 *
 * The posts table has no separate per-post "sensitive" flag: the review status
 * is the gate. `safe` is visible to everyone; `pending`/`rejected` are visible
 * only to the author and staff; `flagged` additionally stays hidden from
 * `is_minor` viewers even when they authored it (minors never see sensitive
 * content, mirroring the old RLS).
 */
export function canSeePost(viewer: UserDoc | null, post: PostDoc): boolean {
  if (!post) return false;
  const isAuthor = Boolean(viewer && String(viewer._id) === String(post.author_id));
  const staff = Boolean(viewer && viewer.is_staff);
  if (isAuthor || staff) return true;
  if (post.sensitive_review_status !== "safe") return false;
  if (viewer && viewer.is_minor && post.sensitive_review_status === "flagged") return false;
  return true;
}

/** canSeePost plus the per-pair block check. */
export async function canViewPost(ctx: any, viewer: UserDoc | null, post: PostDoc): Promise<boolean> {
  if (!post) return false;
  if (viewer && (await areBlocked(ctx, viewer._id, post.author_id))) return false;
  const isAuthor = Boolean(viewer && String(viewer._id) === String(post.author_id));
  const isStaffViewer = Boolean(viewer && viewer.is_staff);
  if (!isAuthor && !isStaffViewer) {
    const visibility = post.visibility ?? "public";
    if (visibility === "private") return false;
    // A protected account's content stays inside its approved circle even when
    // an individual post was saved as public.
    const author = await ctx.db.get(post.author_id);
    const accountProtected = author && (author.profile_visibility ?? "public") !== "public";
    const acceptedFollower = Boolean(viewer && await followsAccepted(ctx, viewer._id, post.author_id));
    if ((visibility === "followers" || accountProtected) && !acceptedFollower) {
      return false;
    }
  }
  return canSeePost(viewer, post);
}

/** Whether `viewer` may read `profile`'s full document (privacy-aware). */
export async function profileVisibleTo(ctx: any, viewer: UserDoc | null, profile: UserDoc): Promise<boolean> {
  if (!profile) return false;
  if (viewer && String(viewer._id) === String(profile._id)) return true;
  if (viewer && viewer.is_staff) return true;
  if (viewer && (await areBlocked(ctx, viewer._id, profile._id))) return false;
  const visibility = profile.profile_visibility ?? "public";
  if (visibility === "public") return true;
  if (!viewer) return false;
  return followsAccepted(ctx, viewer._id, profile._id);
}

/**
 * The resolved avatar URL for a users document.
 *
 * New avatars are private Backblaze objects served through the public avatar
 * route; rows written before the B2 migration still point at a Convex storage
 * id and keep working through the legacy resolver.
 */
export async function avatarUrlFor(ctx: any, user: UserDoc): Promise<string | null> {
  if (!user) return null;
  const value = user.avatar_storage_id;
  if (!value) return null;
  if (isB2ObjectKey(value)) return publicMediaUrl(value);
  return await mediaUrl(ctx, value);
}

/** Minimal author projection shared by posts/comments/reelyx rows. */
export async function authorOf(ctx: any, userId: any): Promise<{
  id: string;
  username: string;
  display_name: string;
  avatar_url: string | null;
} | null> {
  const user = await ctx.db.get(userId);
  if (!user) return null;
  return {
    id: user._id,
    username: user.username ?? "",
    display_name: user.display_name ?? user.username ?? "Member",
    avatar_url: await avatarUrlFor(ctx, user),
  };
}

/** ISO string for a Convex document timestamp. */
export function iso(ms: number): string {
  return new Date(ms).toISOString();
}
