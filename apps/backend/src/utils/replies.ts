/**
 * Reply previews for messages. Moved here when the Convex functions were
 * removed; the rule is unchanged: never leak a shared or unsent body.
 */

export const REPLY_SNIPPET_MAX = 140;

export function replySnippet(body: string | undefined, kind: string | undefined): string {
  if (kind === 'unsent') return 'Original message unavailable';
  if (kind === 'shared_post') return 'Photo';
  if (kind === 'shared_reel') return 'Video';

  const text = (body ?? '').trim();
  if (!text) return 'Message';
  return text.length > REPLY_SNIPPET_MAX ? text.slice(0, REPLY_SNIPPET_MAX) : text;
}
