import { internalAction, internalMutation } from "./_generated/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";

/**
 * Transactional email through Resend.
 *
 * Server-only env vars (set with `npx convex env set`):
 *   RESEND_API_KEY, EMAIL_FROM (e.g. "TachiReel <hello@tachireel.app>"),
 *   optional EMAIL_REPLY_TO, APP_URL (for links inside emails).
 *
 * Missing configuration is logged and skipped: mail is a notification, never
 * a blocker for the account action that triggered it.
 */

export type EmailPayload = {
  to: string;
  subject: string;
  html: string;
  text?: string;
  replyTo?: string;
};

/** Per-recipient window to stop runaway mail loops. */
const RATE_WINDOW_MS = 60 * 60 * 1000;
const RATE_MAX_PER_WINDOW = 20;
const MAX_ATTEMPTS = 3;

export const reserveSlot = internalMutation({
  args: { key: v.string() },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const now = Date.now();
    const existing = await ctx.db
      .query("email_throttle")
      .withIndex("by_key", (q: any) => q.eq("key", args.key))
      .first();
    if (!existing) {
      await ctx.db.insert("email_throttle", { key: args.key, window_start: now, count: 1 });
      return true;
    }
    if (now - existing.window_start >= RATE_WINDOW_MS) {
      await ctx.db.patch(existing._id, { window_start: now, count: 1 });
      return true;
    }
    if (existing.count >= RATE_MAX_PER_WINDOW) return false;
    await ctx.db.patch(existing._id, { count: existing.count + 1 });
    return true;
  },
});

async function postToResend(apiKey: string, body: string): Promise<boolean> {
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10_000);
    try {
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body,
        signal: controller.signal,
      });
      if (response.ok) return true;
      // Retry transient throttling/server errors; never dump the response body
      // (it can echo the recipient address).
      if ((response.status === 429 || response.status >= 500) && attempt < MAX_ATTEMPTS) {
        console.warn(`[email] Resend transient failure (${response.status}), retrying.`);
      } else {
        console.error(`[email] Resend rejected the message (${response.status}).`);
        return false;
      }
    } catch (error) {
      console.warn(`[email] Resend request failed (attempt ${attempt}).`, error instanceof Error ? error.message : "");
      if (attempt >= MAX_ATTEMPTS) return false;
    } finally {
      clearTimeout(timeout);
    }
    await new Promise((resolve) => setTimeout(resolve, attempt * 400));
  }
  return false;
}

export const send = internalAction({
  args: {
    to: v.string(),
    subject: v.string(),
    html: v.string(),
    text: v.optional(v.string()),
    replyTo: v.optional(v.string()),
  },
  returns: v.object({ sent: v.boolean() }),
  handler: async (ctx, args) => {
    const apiKey = process.env.RESEND_API_KEY;
    const from = process.env.EMAIL_FROM;
    if (!apiKey || !from) {
      console.warn(`[email] Resend is not configured; skipped "${args.subject}".`);
      return { sent: false };
    }

    const recipient = args.to.trim().toLowerCase();
    if (!recipient) return { sent: false };

    const allowed = await ctx.runMutation(internal.email.reserveSlot, { key: recipient });
    if (!allowed) {
      console.warn(`[email] Rate limit reached for one recipient; skipped "${args.subject}".`);
      return { sent: false };
    }

    const body = JSON.stringify({
      from,
      to: [recipient],
      subject: args.subject,
      html: args.html,
      ...(args.text ? { text: args.text } : {}),
      ...(args.replyTo ?? process.env.EMAIL_REPLY_TO
        ? { reply_to: args.replyTo ?? process.env.EMAIL_REPLY_TO }
        : {}),
    });

    const sent = await postToResend(apiKey, body);
    return { sent };
  },
});

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Shared, intentionally plain layout for app email. The explicit `line-height`
 * is a scoped exception for email clients, which do not use app typography.
 */
export function renderEmail(input: { heading: string; body: string; ctaLabel?: string; ctaUrl?: string }) {
  const cta =
    input.ctaLabel && input.ctaUrl
      ? `<p style="margin:24px 0"><a href="${escapeHtml(input.ctaUrl)}" style="background:#111;color:#fff;padding:12px 20px;border-radius:999px;text-decoration:none">${escapeHtml(input.ctaLabel)}</a></p>`
      : "";
  return `<div style="font-family:system-ui,-apple-system,'Segoe UI',sans-serif;max-width:520px;margin:0 auto;padding:24px;color:#1d1b19">
  <h1 style="font-size:20px;margin:0 0 12px">${escapeHtml(input.heading)}</h1>
  <div style="font-size:15px;line-height:1.6">${input.body}</div>
  ${cta}
  <p style="font-size:12px;color:#7a756f;margin-top:28px">TachiReel · A softer place to be online.</p>
</div>`;
}

export function appUrl(path: string): string | null {
  const base = (process.env.APP_URL ?? "").replace(/\/+$/, "");
  return base ? `${base}${path}` : null;
}
