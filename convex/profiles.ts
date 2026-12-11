import { query, mutation } from "./_generated/server";
import { v } from "convex/values";
import {
  requireUser,
  requireUserOrNull,
  profileVisibleTo,
  avatarUrlFor,
  iso,
} from "./lib/guards";
import { normalizeUsername, RESERVED_USERNAMES, USERNAME_PATTERN } from "./lib/usernames";
import {
  b2UploadForObjectKey,
  convexStorageId,
  requireOwnedB2Upload,
  uploadForStorageId,
} from "./lib/storage";
import { isB2ObjectKey } from "./lib/mediaPolicy";
import { internal } from "./_generated/api";

/**
 * Profile reads and completion. The `users` table is the profile: reads are
 * privacy-aware (private/followers-only profiles return a limited stub unless
 * the viewer is the owner, staff, or an accepted follower).
 */

const DOB_RE = /^\d{4}-\d{2}-\d{2}$/;

function ageAt(dob: string, now: number): number {
  const birth = new Date(`${dob}T00:00:00`);
  if (Number.isNaN(birth.getTime())) return -1;
  const nowDate = new Date(now);
  let age = nowDate.getFullYear() - birth.getFullYear();
  const monthDiff = nowDate.getMonth() - birth.getMonth();
  if (monthDiff < 0 || (monthDiff === 0 && nowDate.getDate() < birth.getDate())) age -= 1;
  return age;
}

function fullProfile(user: any, avatarUrl: string | null) {
  return {
    id: user._id,
    username: user.username ?? "",
    display_name: user.display_name ?? "",
    avatar_url: avatarUrl,
    bio: user.bio ?? null,
    is_minor: Boolean(user.is_minor),
    account_status: user.account_status ?? "active",
    profile_visibility: user.profile_visibility ?? "public",
    guardian_consent_status: user.guardian_consent_status ?? "not_required",
    sensitive_content_opt_in: Boolean(user.sensitive_content_opt_in),
    sensitive_content_reviewed: Boolean(user.sensitive_content_reviewed),
    show_activity_status: user.show_activity_status !== false,
    date_of_birth: user.date_of_birth ?? null,
    created_at: iso(user._creationTime),
  };
}

/** A profile the viewer may not open: identity only, no bio or status fields. */
function limitedProfile(user: any, avatarUrl: string | null) {
  return {
    id: user._id,
    username: user.username ?? "",
    display_name: user.display_name ?? "",
    avatar_url: avatarUrl,
    bio: null,
    is_minor: false,
    account_status: "active" as const,
    profile_visibility: user.profile_visibility ?? "private",
    guardian_consent_status: "not_required" as const,
    sensitive_content_opt_in: false,
    sensitive_content_reviewed: false,
    show_activity_status: false,
    date_of_birth: null,
    created_at: iso(user._creationTime),
    limited: true as const,
  };
}

/** Profile by id, privacy-aware. `limited: true` marks hidden profiles. */
export const get = query({
  args: { id: v.id("users") },
  handler: async (ctx, args) => {
    const viewer = await requireUserOrNull(ctx);
    const user = await ctx.db.get(args.id);
    if (!user) return null;
    const avatarUrl = await avatarUrlFor(ctx, user);
    const visible = await profileVisibleTo(ctx, viewer, user);
    return visible ? fullProfile(user, avatarUrl) : limitedProfile(user, avatarUrl);
  },
});

/** Profile by username, privacy-aware. Same shape as `get`. */
export const getByUsername = query({
  args: { username: v.string() },
  handler: async (ctx, args) => {
    const viewer = await requireUserOrNull(ctx);
    const user = await ctx.db
      .query("users")
      .withIndex("by_username", (q: any) => q.eq("username", args.username))
      .first();
    if (!user) return null;
    const avatarUrl = await avatarUrlFor(ctx, user);
    const visible = await profileVisibleTo(ctx, viewer, user);
    return visible ? fullProfile(user, avatarUrl) : limitedProfile(user, avatarUrl);
  },
});

/**
 * The caller's own full profile (never limited).
 *
 * Kept as a query so screens can hydrate the signed-in user without a round
 * trip through the session state.
 */
export const me = query({
  args: {},
  handler: async (ctx) => {
    const user = await requireUser(ctx);
    return fullProfile(user, await avatarUrlFor(ctx, user));
  },
});

/**
 * Complete the profile after sign-up: username/display name/bio and the
 * date of birth. DOB is mandatory and derives `is_minor`; minors start with
 * `account_status: "pending_guardian"` and `guardian_consent_status:
 * "required"` until the guardian flow verifies them.
 */
export const completeProfile = mutation({
  args: {
    username: v.string(),
    display_name: v.optional(v.string()),
    bio: v.optional(v.string()),
    date_of_birth: v.string(),
  },
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);

    const username = args.username.trim().toLowerCase();
    if (username.length < 3 || username.length > 30 || !/^[a-z0-9._]+$/.test(username)) {
      throw new Error("Usernames are 3-30 characters: letters, numbers, dots or underscores.");
    }
    if (!DOB_RE.test(args.date_of_birth) || ageAt(args.date_of_birth, Date.now()) < 0) {
      throw new Error("A valid date of birth is required.");
    }
    const age = ageAt(args.date_of_birth, Date.now());
    if (age < 13) throw new Error("You must be at least 13 to join TachiReel.");

    const taken = await ctx.db
      .query("users")
      .withIndex("by_username", (q: any) => q.eq("username", username))
      .first();
    if (taken && String(taken._id) !== String(user._id)) {
      throw new Error("That username is already taken.");
    }

    const isMinor = age < 18;
    await ctx.db.patch(user._id, {
      username,
      display_name: args.display_name?.trim() || username,
      bio: args.bio?.trim() ?? "",
      date_of_birth: args.date_of_birth,
      is_minor: isMinor,
      guardian_consent_status: isMinor ? "required" : "not_required",
      account_status: isMinor ? "pending_guardian" : "active",
    });

    const updated = await ctx.db.get(user._id);
    return fullProfile(updated, await avatarUrlFor(ctx, updated));
  },
});

/** True when a post or support attachment still points at this media key. */
async function mediaStillReferenced(ctx: any, key: string): Promise<boolean> {
  const post =
    (await ctx.db
      .query("posts")
      .withIndex("by_media_storage_id", (q: any) => q.eq("media_storage_id", key))
      .first()) ??
    (await ctx.db
      .query("posts")
      .withIndex("by_thumbnail_storage_id", (q: any) => q.eq("thumbnail_storage_id", key))
      .first());
  if (post) return true;
  return Boolean(
    await ctx.db
      .query("support_ticket_attachments")
      .withIndex("by_storage_id", (q: any) => q.eq("storage_id", key))
      .first(),
  );
}

/**
 * Delete the replaced avatar once nothing else references it. New avatars are
 * B2 objects (removed by the trusted cleanup action); pre-migration avatars
 * still live in Convex storage and are deleted inline.
 */
async function releasePreviousAvatar(ctx: any, userId: any, previous: string): Promise<void> {
  const anotherOwner = await ctx.db
    .query("users")
    .withIndex("by_avatar_storage_id", (q: any) => q.eq("avatar_storage_id", previous))
    .first();
  if (anotherOwner) return;
  if (await mediaStillReferenced(ctx, previous)) return;

  if (isB2ObjectKey(previous)) {
    const upload = await b2UploadForObjectKey(ctx, previous);
    if (
      !upload ||
      upload.bucket !== "avatars" ||
      String(upload.user_id) !== String(userId)
    ) {
      return;
    }
    // Schedule the network delete; the mutation only removes the DB record.
    await ctx.db.delete(upload._id);
    await ctx.scheduler.runAfter(0, internal.b2.deleteObject, { objectKey: previous });
    return;
  }

  const previousId = convexStorageId(previous);
  if (!previousId) return;
  const upload = await uploadForStorageId(ctx, previousId);
  if (!upload || upload.bucket !== "avatars" || String(upload.user_id) !== String(userId)) {
    return;
  }
  const metadata = await ctx.db.system.get("_storage", previousId);
  if (metadata) await ctx.storage.delete(previousId);
  await ctx.db.delete(upload._id);
}

/**
 * Set the caller's avatar to a verified Backblaze B2 upload.
 */
export const setAvatar = mutation({
  args: { key: v.string() },
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    const upload = await requireOwnedB2Upload(ctx, user, args.key, "avatars");
    const previous = user.avatar_storage_id;
    await ctx.db.patch(user._id, {
      avatar_storage_id: upload.object_key,
      avatar_url: undefined,
    });
    if (previous && previous !== upload.object_key) {
      await releasePreviousAvatar(ctx, user._id, previous);
    }
    const updated = await ctx.db.get(user._id);
    return fullProfile(updated, await avatarUrlFor(ctx, updated));
  },
});

/** Update the caller's own bio / display name / privacy. */
export const update = mutation({
  args: {
    username: v.optional(v.string()),
    display_name: v.optional(v.string()),
    bio: v.optional(v.string()),
    profile_visibility: v.optional(v.union(v.literal("public"), v.literal("followers"), v.literal("private"))),
    sensitive_content_opt_in: v.optional(v.boolean()),
    show_activity_status: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    if (user.is_minor && args.profile_visibility && args.profile_visibility !== "private") {
      throw new Error("Teen accounts must remain private.");
    }
    if (args.username !== undefined) {
      const username = normalizeUsername(args.username);
      if (!USERNAME_PATTERN.test(username)) {
        throw new Error("Usernames are 3-30 characters: letters, numbers, dots or underscores.");
      }
      if (RESERVED_USERNAMES.has(username)) {
        throw new Error("That username is reserved. Please choose another one.");
      }
      const taken = await ctx.db
        .query("users")
        .withIndex("by_username", (q: any) => q.eq("username", username))
        .first();
      if (taken && String(taken._id) !== String(user._id)) {
        throw new Error("That username is already taken.");
      }
    }
    // Safety fields (DOB, is_minor, consent, account status) are deliberately
    // not patchable here; they are derived in completeProfile / RPC flows.
    const patch: Record<string, unknown> = {};
    if (args.username !== undefined) patch.username = normalizeUsername(args.username);
    if (args.display_name !== undefined) patch.display_name = args.display_name.trim();
    if (args.bio !== undefined) patch.bio = args.bio.trim();
    if (args.profile_visibility !== undefined) patch.profile_visibility = args.profile_visibility;
    if (args.sensitive_content_opt_in !== undefined) patch.sensitive_content_opt_in = args.sensitive_content_opt_in;
    if (args.show_activity_status !== undefined) patch.show_activity_status = args.show_activity_status;
    if (Object.keys(patch).length > 0) await ctx.db.patch(user._id, patch);
    const updated = await ctx.db.get(user._id);
    return fullProfile(updated, await avatarUrlFor(ctx, updated));
  },
});
