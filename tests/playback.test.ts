import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_PLAYBACK_PREFS, normalizePlaybackPrefs, playbackVolumeForPlayer } from '../src/lib/playback-prefs.ts';

test('normalizePlaybackPrefs clamps volume and fills defaults', () => {
  assert.deepEqual(normalizePlaybackPrefs({ volume: 2, muted: false, autoplay: false, dataSaver: true, captions: true }), {
    volume: 1,
    muted: false,
    autoplay: false,
    dataSaver: true,
    captions: true,
    sounds: true,
  });
  assert.deepEqual(normalizePlaybackPrefs({ volume: -1 }), { ...DEFAULT_PLAYBACK_PREFS, volume: 0 });
  assert.deepEqual(normalizePlaybackPrefs(null), DEFAULT_PLAYBACK_PREFS);
});

test('playbackVolumeForPlayer returns 0 when muted', () => {
  assert.equal(playbackVolumeForPlayer({ ...DEFAULT_PLAYBACK_PREFS, muted: true, volume: 0.8 }), 0);
  assert.equal(playbackVolumeForPlayer({ ...DEFAULT_PLAYBACK_PREFS, muted: false, volume: 0.6 }), 0.6);
});
