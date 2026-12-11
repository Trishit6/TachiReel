import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ONLINE_WINDOW_MS,
  formatLastSeen,
  isPresenceOnline,
  isTypingRecent,
  presenceLabel,
  readReceiptLabel,
} from '../src/lib/presence.ts';

const NOW = Date.parse('2026-12-11T12:00:00.000Z');
const ago = (ms: number) => new Date(NOW - ms).toISOString();

test('isPresenceOnline only counts recent server activity', () => {
  assert.equal(isPresenceOnline(ago(10_000), NOW), true);
  assert.equal(isPresenceOnline(ago(ONLINE_WINDOW_MS + 1), NOW), false);
  assert.equal(isPresenceOnline(null, NOW), false);
  assert.equal(isPresenceOnline('not-a-date', NOW), false);
});

test('formatLastSeen describes recent activity in human terms', () => {
  assert.equal(formatLastSeen(ago(5_000), NOW), 'Active now');
  assert.equal(formatLastSeen(ago(5 * 60_000), NOW), 'Active 5 minutes ago');
  assert.equal(formatLastSeen(ago(60_000), NOW), 'Active 1 minute ago');
  assert.equal(formatLastSeen(ago(3 * 60 * 60_000), NOW), 'Active 3 hours ago');
  assert.equal(formatLastSeen(ago(24 * 60 * 60_000), NOW), 'Active yesterday');
  assert.equal(formatLastSeen(null, NOW), 'Offline');
});

test('presenceLabel respects activity privacy and typing', () => {
  assert.equal(
    presenceLabel({ online: true, lastSeenAt: ago(1_000), activityVisible: false, now: NOW }),
    'Activity hidden',
  );
  assert.equal(
    presenceLabel({ online: true, lastSeenAt: ago(1_000), activityVisible: true, typing: true, now: NOW }),
    'typing…',
  );
  assert.equal(
    presenceLabel({ online: false, lastSeenAt: ago(10 * 60_000), activityVisible: true, now: NOW }),
    'Active 10 minutes ago',
  );
});

test('isTypingRecent expires stale typing rows locally', () => {
  assert.equal(isTypingRecent(ago(2_000), NOW), true);
  assert.equal(isTypingRecent(ago(7_000), NOW), false);
  assert.equal(isTypingRecent(null, NOW), false);
});

test('readReceiptLabel only says Seen when the peer read that message', () => {
  assert.equal(readReceiptLabel('2026-12-11T11:00:00.000Z', '2026-12-11T11:05:00.000Z'), 'Seen');
  assert.equal(readReceiptLabel('2026-12-11T11:10:00.000Z', '2026-12-11T11:05:00.000Z'), 'Sent');
  assert.equal(readReceiptLabel('2026-12-11T11:10:00.000Z', null), 'Sent');
});
