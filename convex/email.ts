import { internalAction } from "./_generated/server";
import { v } from "convex/values";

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

export const send = internalAction({
  args: {
    to: v.string(),
    subject: v.string(),
    html: v.string(),
    text: v.optional(v.string()),
    replyTo: v.optional(v.string()),
  },
  returns: v.object({ sent: v.boolean() }),
  handler: async (_ctx, args) => {
    const apiKey = process.env.RESEND_API_KEY;
    const from = process.env.EMAIL_FROM;
    if (!apiKey || !from) {
      console.warn(`[email] Resend is not configured; skipped "${args.subject}".`);
      return { sent: false };
    }

    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from,
        to: [args.to],
        subject: args.subject,
        html: args.html,
        ...(args.text ? { text: args.text } : {}),
        ...(args.replyTo ?? process.env.EMAIL_REPLY_TO
          ? { reply_to: args.replyTo ?? process.env.EMAIL_REPLY_TO }
          : {}),
      }),
    });

    if (!response.ok) {
      console.error("[email] Resend rejected the message", response.status, await response.text());
      return { sent: false };
    }
    return { sent: true };
  },
});

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Shared, intentionally plain layout for app email. */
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
