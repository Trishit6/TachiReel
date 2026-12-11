import { mutation, query } from "./_generated/server";
import { ConvexError, v } from "convex/values";
import { avatarUrlFor, clerkUserId, requireUser, userByIdentity } from "./lib/guards";
import { normalizeUsername, RESERVED_USERNAMES, USERNAME_PATTERN } from "./lib/usernames";
import { internal } from "./_generated/api";
import { appUrl, renderEmail } from "./email";

const DOB_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** Public availability lookup used by the sign-up form before Clerk sign-up. */
export const usernameAvailable = query({
  args: { username: v.string() },
  handler: async (ctx, args) => {
    const username = normalizeUsername(args.username);
    if (!USERNAME_PATTERN.test(username)) {
      return { available: false, reason: "invalid" as const };
    }
    if (RESERVED_USERNAMES.has(username)) {
      return { available: false, reason: "reserved" as const };
    }
    const existing = await ctx.db
      .query("users")
      .withIndex("by_username", (q: any) => q.eq("username", username))
      .first();
    return existing
      ? { available: false, reason: "taken" as const }
      : { available: true, reason: null };
  },
});

/**
 * The profile projection the client's `Profile` type has always used: the
 * users-table `_id` becomes `id`, `_creationTime` becomes `created_at`.
 */
function toProfile(doc: any): {
  id: string;
  username: string;
  display_name: string;
  email: string | null;
  avatar_url: string | null;
  bio: string;
  is_minor: boolean;
  account_status: string;
  profile_visibility: string;
  sensitive_content_opt_in: boolean;
  guardian_consent_status: string;
  show_activity_status: boolean;
  created_at: string;
} {
  return {
    id: doc._id,
    username: doc.username ?? "",
    display_name: doc.display_name ?? "",
    email: doc.email ?? null,
    avatar_url: doc.avatar_url ?? null,
    bio: doc.bio ?? "",
    is_minor: doc.is_minor ?? false,
    account_status: doc.account_status,
    profile_visibility: doc.profile_visibility,
    sensitive_content_opt_in: doc.sensitive_content_opt_in ?? false,
    guardian_consent_status: doc.guardian_consent_status,
    show_activity_status: doc.show_activity_status !== false,
    created_at: new Date(doc._creationTime).toISOString(),
  };
}

/** The signed-in user's own profile document, or null when signed out. */
export const me = query({
  args: {},
  handler: async (ctx) => {
    const doc = await userByIdentity(ctx);
    if (!doc) return null;
    return { ...toProfile(doc), avatar_url: await avatarUrlFor(ctx, doc) };
  },
});

/**
 * Auth readiness probe for the client.
 *
 * `users.me` returns `null` when there is no session, so it cannot tell
 * "signed out" from "profile not created yet". This query throws
 * `UNAUTHENTICATED` unless Convex accepted the caller's Clerk JWT, which lets
 * the sign-up screen poll until the session token has actually propagated
 * before calling `completeProfile`.
 */
export const authCheck = query({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new ConvexError("UNAUTHENTICATED");
    const doc = await userByIdentity(ctx);
    return {
      subject: identity.subject,
      email: identity.email ?? null,
      hasProfile: Boolean(doc?.date_of_birth),
    };
  },
});

/** Age check shared with the old Postgres `create_profile` derivation. */
function isMinor(dateOfBirth: string, now = Date.now()): boolean {
  const birthDate = new Date(`${dateOfBirth}T00:00:00`);
  if (Number.isNaN(birthDate.getTime()) || birthDate.getTime() > now) return true;

  const today = new Date(now);
  let age = today.getFullYear() - birthDate.getFullYear();
  const monthDifference = today.getMonth() - birthDate.getMonth();
  if (
    monthDifference < 0 ||
    (monthDifference === 0 && today.getDate() < birthDate.getDate())
  ) {
    age -= 1;
  }
  return age < 18;
}

/**
 * Creates (or completes) the app profile for the signed-in Clerk account.
 *
 * Called right after sign-up: the Clerk account owns email + password, and
 * this row owns the TachiReel profile. Safety fields (date of birth,
 * `is_minor`, consent, account status) are derived server-side from the DOB
 * and can never be changed by a later call.
 */
export const completeProfile = mutation({
  args: {
    username: v.string(),
    display_name: v.string(),
    bio: v.optional(v.string()),
    date_of_birth: v.string(),
  },
  handler: async (ctx, args) => {
    const subject = await clerkUserId(ctx);
    if (!subject) throw new ConvexError("UNAUTHENTICATED");
    const identity = await ctx.auth.getUserIdentity();
    const email = identity?.email?.trim().toLowerCase() || undefined;

    const username = normalizeUsername(args.username);
    if (!USERNAME_PATTERN.test(username)) {
      throw new ConvexError(
        "Usernames are 3–30 characters using letters, numbers, dots or underscores.",
      );
    }
    if (RESERVED_USERNAMES.has(username)) {
      throw new ConvexError("That username is reserved. Please choose another one.");
    }

    const existing = await userByIdentity(ctx);

    if (existing?.date_of_birth) {
      // The account is already set up. Keep display fields editable, but never
      // let a client rewrite DOB / minor / consent / status.
      const taken = await ctx.db
        .query("users")
        .withIndex("by_username", (q: any) => q.eq("username", username))
        .first();
      if (taken && String(taken._id) !== String(existing._id)) {
        throw new ConvexError("That username is already taken. Please choose another one.");
      }
      await ctx.db.patch(existing._id, {
        username,
        display_name: args.display_name.trim(),
        ...(args.bio !== undefined ? { bio: args.bio } : {}),
        ...(email ? { email } : {}),
      });
      return toProfile((await ctx.db.get(existing._id))!);
    }

    if (!DOB_PATTERN.test(args.date_of_birth)) {
      throw new ConvexError("Enter your date of birth in YYYY-MM-DD format.");
    }
    const birthDate = new Date(`${args.date_of_birth}T00:00:00`);
    if (Number.isNaN(birthDate.getTime()) || birthDate.getTime() > Date.now()) {
      throw new ConvexError("That date of birth is not valid.");
    }

    const taken = await ctx.db
      .query("users")
      .withIndex("by_username", (q: any) => q.eq("username", username))
      .first();
    if (taken && String(taken._id) !== String(existing?._id)) {
      throw new ConvexError("That username is already taken. Please choose another one.");
    }

    const minor = isMinor(args.date_of_birth);
    const fields = {
      clerk_user_id: subject,
      ...(email ? { email } : {}),
      username,
      display_name: args.display_name.trim(),
      bio: args.bio ?? "",
      date_of_birth: args.date_of_birth,
      is_minor: minor,
      // Teen accounts start private and need guardian consent before they
      // become active; adults activate immediately.
      guardian_consent_status: minor ? ("required" as const) : ("not_required" as const),
      account_status: minor ? ("pending_guardian" as const) : ("active" as const),
      profile_visibility: minor ? ("private" as const) : ("public" as const),
      sensitive_content_opt_in: false,
      sensitive_content_reviewed: false,
    };

    if (existing) {
      await ctx.db.patch(existing._id, fields);
      return toProfile((await ctx.db.get(existing._id))!);
    }

    const id = await ctx.db.insert("users", fields);
    if (email) {
      const link = appUrl("/(tabs)/home");
      await ctx.scheduler.runAfter(0, internal.email.send, {
        to: email,
        subject: minor ? "Welcome to TachiReel — guardian approval next" : "Welcome to TachiReel!",
        html: renderEmail({
          heading: "Welcome to TachiReel!",
          body: `<p>Hi ${args.display_name.trim().replace(/</g, "&lt;")}, your account is ready.</p>${
            minor
              ? "<p>Because you are a teen, a parent or guardian still needs to approve your account before it becomes active.</p>"
              : "<p>Your corner is ready. Share a little life, keep the noise out.</p>"
          }`,
          ctaLabel: link ? "Open TachiReel" : undefined,
          ctaUrl: link ?? undefined,
        }),
      });
    }
    return toProfile((await ctx.db.get(id))!);
  },
});

/** Update the signed-in account's own email copy after a Clerk email change. */
export const syncEmail = mutation({
  args: {},
  handler: async (ctx) => {
    const user = await requireUser(ctx);
    const identity = await ctx.auth.getUserIdentity();
    const email = identity?.email?.trim().toLowerCase();
    if (email && email !== user.email) await ctx.db.patch(user._id, { email });
    return { email: email ?? user.email ?? null };
  },
});

/** Get a user profile by ID (for call screens, etc.). */
export const get = query({
  args: { id: v.id("users") },
  handler: async (ctx, args) => {
    const doc = await ctx.db.get(args.id);
    if (!doc) return null;
    return {
      id: doc._id,
      username: doc.username ?? "",
      display_name: doc.display_name ?? "",
      avatar_url: doc.avatar_url ?? null,
      bio: doc.bio ?? "",
      is_minor: doc.is_minor ?? false,
      account_status: doc.account_status,
      profile_visibility: doc.profile_visibility,
      show_activity_status: doc.show_activity_status !== false,
    };
  },
});
