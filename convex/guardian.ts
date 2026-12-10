import { mutation, query } from "./_generated/server";
import { v, ConvexError } from "convex/values";
import { requireUser, avatarUrlFor, iso } from "./lib/guards";
import { internal } from "./_generated/api";
import { appUrl, renderEmail } from "./email";

/**
 * Guardian consent for minors. The token is possession-based (the minor can
 * see it), exactly like the old 7-day bearer link; it is never a proof of
 * guardian identity.
 */

const CONSENT_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function newToken(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}${Math.random()
    .toString(36)
    .slice(2, 10)}`;
}

async function requestByToken(ctx: any, token: string) {
  const rows = await ctx.db.query("guardian_consent_requests").collect();
  return rows.find((row: any) => row.token === token) ?? null;
}

/** Minor-only: issue a fresh 7-day consent link token. */
export const request_guardian_consent = mutation({
  args: { guardian_email: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    if (!user.is_minor) throw new ConvexError("NOT_A_MINOR");
    if (user.guardian_consent_status === "verified") {
      throw new ConvexError("ALREADY_VERIFIED");
    }
    const token = newToken();
    const expires_at = Date.now() + CONSENT_TTL_MS;
    const id = await ctx.db.insert("guardian_consent_requests", {
      minor_id: user._id,
      token,
      status: "pending",
      guardian_email: args.guardian_email,
      expires_at,
    });
    if (args.guardian_email) {
      const link = appUrl(`/guardian-consent?token=${encodeURIComponent(token)}`);
      await ctx.scheduler.runAfter(0, internal.email.send, {
        to: args.guardian_email,
        subject: "Approve a TachiReel guardian consent request",
        html: renderEmail({
          heading: "A guardian consent request",
          body: `<p>${(user.display_name ?? user.username ?? "A minor").replace(/</g, "&lt;")} is asking you to approve their TachiReel account.</p>${link ? `<p><a href="${link}">Review the request</a></p>` : ""}`,
          ctaLabel: link ? "Review request" : undefined,
          ctaUrl: link ?? undefined,
        }),
      });
    }
    return {
      id,
      token,
      status: "pending",
      expires_at: new Date(expires_at).toISOString(),
    };
  },
});

/** The caller's most recent consent request (minor screen). */
export const my_request = query({
  args: {},
  handler: async (ctx) => {
    const user = await requireUser(ctx);
    const rows = await ctx.db
      .query("guardian_consent_requests")
      .withIndex("by_minor", (q: any) => q.eq("minor_id", user._id))
      .collect();
    if (rows.length === 0) return null;
    rows.sort((a: any, b: any) => b._creationTime - a._creationTime);
    const request = rows[0];
    return {
      id: request._id,
      token: request.token,
      status: Date.now() > request.expires_at && request.status === "pending" ? "expired" : request.status,
      guardian_email: request.guardian_email ?? null,
      expires_at: new Date(request.expires_at).toISOString(),
      created_at: iso(request._creationTime),
    };
  },
});

/** Anonymous lookup by token, used by the guardian link screen. */
export const get_guardian_consent = query({
  args: { token: v.string() },
  handler: async (ctx, args) => {
    const request = await requestByToken(ctx, args.token);
    if (!request) throw new ConvexError("NOT_FOUND");
    const minor = await ctx.db.get(request.minor_id);
    const expired = Date.now() > request.expires_at;
    return {
      request_id: request._id,
      minor_id: request.minor_id,
      status: expired && request.status === "pending" ? "expired" : request.status,
      minor: {
        display_name: (minor as any)?.display_name ?? null,
        username: (minor as any)?.username ?? null,
        avatar_url: minor ? await avatarUrlFor(ctx, minor) : null,
      },
      guardian_consent_status: (minor as any)?.guardian_consent_status ?? null,
      account_status: (minor as any)?.account_status ?? null,
      expires_at: new Date(request.expires_at).toISOString(),
      expired,
    };
  },
});

/** Anonymous response by token; accepting verifies the minor's account. */
export const respond_to_guardian_consent = mutation({
  args: { token: v.string(), accept: v.boolean() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const request = await requestByToken(ctx, args.token);
    if (!request) throw new ConvexError("NOT_FOUND");
    if (request.status !== "pending") throw new ConvexError("ALREADY_ANSWERED");
    if (Date.now() > request.expires_at) {
      await ctx.db.patch(request._id, { status: "expired" });
      throw new ConvexError("TOKEN_EXPIRED");
    }
    if (args.accept) {
      await ctx.db.patch(request._id, { status: "verified" });
      await ctx.db.patch(request.minor_id, {
        guardian_consent_status: "verified",
        account_status: "active",
      });
    } else {
      await ctx.db.patch(request._id, { status: "rejected" });
      await ctx.db.patch(request.minor_id, {
        guardian_consent_status: "rejected",
      });
    }
    return null;
  },
});
