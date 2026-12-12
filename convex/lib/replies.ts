/**
 * Reply snippets are always built on the server from the original message, so
 * a client can never inject its own preview text. Kept free of runtime imports
 * so tests can import it directly.
 */
export const REPLY_SNIPPET_MAX = 120;

export function replySnippet(
  body: string | null | undefined,
  kind: string | undefined,
  max = REPLY_SNIPPET_MAX,
): string {
  if (kind === "unsent") return "Original message unavailable";
  if (kind === "shared_reel") return "Video";
  if (kind === "shared_post") return "Photo";
  const text = (body ?? "").trim().slice(0, Math.max(1, max));
  return text || "Message";
}
