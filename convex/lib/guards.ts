import { getAuthUserId } from "@convex-dev/auth/server";
import { components } from "../_generated/api";
import { ConvexError } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";

/**
 * Shared server-side guards. `requireUser` resolves the caller from the
 * Convex Auth session (the users document doubles as the profile), and
 * `isStaff` is the single check for moderation/staff visibility.
 */

export type UserDoc = Doc<"users">;

export async function requireUser(ctx: any): Promise<UserDoc> {
  const id = await getAuthUserId(ctx, components.auth);
  if (!id) throw new ConvexError("UNAUTHENTICATED");
  const user = await ctx.db.get(id as Id<"users">);
  if (!user) throw new ConvexError("UNAUTHENTICATED");
  return user;
}

export function isStaff(user: UserDoc | null): boolean {
  return Boolean(user?.is_staff);
}

/** True when the user is a minor still waiting on guardian verification. */
export function isPendingGuardianMinor(user: UserDoc): boolean {
  return Boolean(user.is_minor) && user.account_status === "pending_guardian";
}
