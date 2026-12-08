import { Platform } from 'react-native';
import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from 'expo-audio';
import { readPlaybackPrefsSync } from './playback';

let player: AudioPlayer | null = null;
let unavailable = false;
let modeConfigured = false;

/**
 * iOS browsers (all of them use WebKit) ignore programmatic volume and warn
 * about it, because Apple reserves volume for the hardware buttons. Desktop
 * browsers still honour the saved volume, so only skip the assignment there.
 */
function canSetVolumeProgrammatically(): boolean {
  if (Platform.OS !== 'web') return true;
  if (typeof navigator === 'undefined') return false;
  const userAgent = navigator.userAgent;
  const isIOS = /iPad|iPhone|iPod/.test(userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  return !isIOS;
}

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
    if (canSetVolumeProgrammatically()) {
      audio.volume = Math.max(0, Math.min(1, prefs.volume)) * 0.75;
    }
    audio.seekTo(0);
    audio.play();
  } catch {
    // Audio is a nicety; a failed sound must never break the like.
  }
}
