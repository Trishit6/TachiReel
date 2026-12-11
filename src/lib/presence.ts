/** Window after the last server heartbeat during which a user is "online". */
export const ONLINE_WINDOW_MS = 60_000;
/** A typing row is ignored after this long without a refresh. */
export const TYPING_TTL_MS = 6_000;

/** True when a server last-seen timestamp is recent enough to show as online. */
export function isPresenceOnline(
  lastSeenAt: string | null | undefined,
  now = Date.now(),
  windowMs = ONLINE_WINDOW_MS,
): boolean {
  if (!lastSeenAt) return false;
  const timestamp = new Date(lastSeenAt).getTime();
  if (Number.isNaN(timestamp)) return false;
  const age = now - timestamp;
  return age >= 0 && age < windowMs;
}

/**
 * Human-readable activity line. Uses the server-provided last-seen timestamp,
 * never a client clock guess: "Active now", "Active 5 minutes ago",
 * "Active yesterday", then a date.
 */
export function formatLastSeen(lastSeenAt: string | null | undefined, now = Date.now()): string {
  if (!lastSeenAt) return 'Offline';
  const timestamp = new Date(lastSeenAt).getTime();
  if (Number.isNaN(timestamp)) return 'Offline';

  const seconds = Math.max(0, Math.floor((now - timestamp) / 1000));
  if (seconds < ONLINE_WINDOW_MS / 1000) return 'Active now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `Active ${minutes} ${minutes === 1 ? 'minute' : 'minutes'} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `Active ${hours} ${hours === 1 ? 'hour' : 'hours'} ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return 'Active yesterday';
  if (days < 7) return `Active ${days} days ago`;
  return `Active ${new Date(timestamp).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`;
}

/** True when the peer's typing timestamp is still fresh. */
export function isTypingRecent(
  typingAt: string | null | undefined,
  now = Date.now(),
  ttlMs = TYPING_TTL_MS,
): boolean {
  if (!typingAt) return false;
  const timestamp = new Date(typingAt).getTime();
  if (Number.isNaN(timestamp)) return false;
  const age = now - timestamp;
  return age >= 0 && age < ttlMs;
}

/** The line shown for a peer, respecting their activity-visibility setting. */
export function presenceLabel(options: {
  online: boolean;
  lastSeenAt: string | null | undefined;
  activityVisible: boolean;
  typing?: boolean;
  now?: number;
}): string {
  if (!options.activityVisible) return 'Activity hidden';
  if (options.typing) return 'typing…';
  if (options.online) return 'Active now';
  return formatLastSeen(options.lastSeenAt, options.now);
}

/** Sender-facing read receipt label for one of the caller's own messages. */
export function readReceiptLabel(
  messageAt: string | null | undefined,
  peerReadAt: string | null | undefined,
): 'Seen' | 'Sent' {
  if (!messageAt || !peerReadAt) return 'Sent';
  const message = new Date(messageAt).getTime();
  const read = new Date(peerReadAt).getTime();
  if (Number.isNaN(message) || Number.isNaN(read)) return 'Sent';
  return read >= message ? 'Seen' : 'Sent';
}
