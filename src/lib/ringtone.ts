import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from 'expo-audio';

/**
 * Ringtone for incoming voice and video calls.
 *
 * One shared player loops the bundled WAV at full volume. The audio session is
 * switched to `doNotMix` while it rings so the ring is not buried under other
 * audio, and handed back to `mixWithOthers` when it stops. Every call is
 * wrapped: a missing audio device must never break the incoming-call screen.
 */

let player: AudioPlayer | null = null;
let unavailable = false;
let ringing = false;
let mode: 'ring' | 'idle' = 'idle';

function getPlayer(): AudioPlayer | null {
  if (unavailable) return null;
  if (player) return player;
  try {
    player = createAudioPlayer(require('../../assets/sounds/ringtone.wav'));
    player.loop = true;
    return player;
  } catch {
    unavailable = true;
    return null;
  }
}

async function applyMode(next: 'ring' | 'idle') {
  if (next === mode) return;
  mode = next;
  try {
    await setAudioModeAsync(
      next === 'ring'
        ? { playsInSilentMode: true, interruptionMode: 'doNotMix' }
        : { playsInSilentMode: true, interruptionMode: 'mixWithOthers' },
    );
  } catch {
    // Audio session configuration is best effort.
  }
}

export function startRingtone(): void {
  if (ringing) return;
  const audio = getPlayer();
  if (!audio) return;
  ringing = true;
  void applyMode('ring');
  try {
    audio.loop = true;
    audio.volume = 1;
    audio.seekTo(0);
    audio.play();
  } catch {
    ringing = false;
  }
}

export function stopRingtone(): void {
  if (!ringing) return;
  ringing = false;
  try {
    player?.pause();
  } catch {
    // A stopped player is already silent.
  }
  void applyMode('idle');
}

export function isRingtonePlaying(): boolean {
  return ringing;
}
