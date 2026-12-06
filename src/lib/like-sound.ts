import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from 'expo-audio';
import { readPlaybackPrefsSync } from './playback';

let player: AudioPlayer | null = null;
let unavailable = false;
let modeConfigured = false;

function getPlayer(): AudioPlayer | null {
  if (unavailable) return null;
  if (player) return player;
  try {
    player = createAudioPlayer(require('../../assets/sounds/like.wav'));
    if (!modeConfigured) {
      modeConfigured = true;
      // A UI sound should mix with video audio instead of interrupting it.
      void setAudioModeAsync({ playsInSilentMode: true, interruptionMode: 'mixWithOthers' }).catch(() => undefined);
    }
    return player;
  } catch {
    unavailable = true;
    return null;
  }
}

/**
 * Short reward sound for likes. Respects the saved sound-effects toggle and
 * uses the same volume preference as video playback, so the existing volume
 * controls govern everything the app plays.
 */
export function playLikeSound(): void {
  const prefs = readPlaybackPrefsSync();
  if (!prefs.sounds) return;
  const audio = getPlayer();
  if (!audio) return;
  try {
    audio.volume = Math.max(0, Math.min(1, prefs.volume)) * 0.75;
    audio.seekTo(0);
    audio.play();
  } catch {
    // Audio is a nicety; a failed sound must never break the like.
  }
}
