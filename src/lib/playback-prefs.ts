export type PlaybackPrefs = {
  volume: number; // 0..1
  muted: boolean;
  autoplay: boolean;
  dataSaver: boolean;
  captions: boolean;
  /** UI feedback sounds such as the like pop. */
  sounds: boolean;
};

export const DEFAULT_PLAYBACK_PREFS: PlaybackPrefs = {
  volume: 0.8,
  muted: true,
  autoplay: true,
  dataSaver: false,
  captions: false,
  sounds: true,
};

export function clampVolume(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return DEFAULT_PLAYBACK_PREFS.volume;
  return Math.min(1, Math.max(0, n));
}

export function normalizePlaybackPrefs(input?: Partial<PlaybackPrefs> | null): PlaybackPrefs {
  return {
    volume: clampVolume(input?.volume),
    muted: Boolean(input?.muted ?? DEFAULT_PLAYBACK_PREFS.muted),
    autoplay: input?.autoplay !== false,
    dataSaver: Boolean(input?.dataSaver),
    captions: Boolean(input?.captions),
    sounds: input?.sounds !== false,
  };
}

export function playbackVolumeForPlayer(prefs: PlaybackPrefs): number {
  return prefs.muted ? 0 : clampVolume(prefs.volume);
}

export function shouldAutoplayVideo(prefs: PlaybackPrefs): boolean {
  return prefs.autoplay;
}
