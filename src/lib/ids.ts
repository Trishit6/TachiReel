/**
 * Unique id for an optimistic message. Lives outside components so the React
 * purity lint (correctly) does not see `Date.now`/`Math.random` in render.
 */
export function newClientMessageId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}
