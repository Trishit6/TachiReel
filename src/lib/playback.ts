import { Platform } from 'react-native';
import { api, type BackendClient } from './backend';
import { readPreference, readPreferenceSync, writePreference } from './storage';
import { DEFAULT_PLAYBACK_PREFS, normalizePlaybackPrefs, type PlaybackPrefs } from './playback-prefs';

export type { PlaybackPrefs } from './playback-prefs';
export { DEFAULT_PLAYBACK_PREFS, normalizePlaybackPrefs, playbackVolumeForPlayer, shouldAutoplayVideo } from './playback-prefs';

const KEY = 'tachireel.playback.v1';

export function readPlaybackPrefsSync(): PlaybackPrefs {
  const raw = readPreferenceSync(KEY);
  if (!raw) return DEFAULT_PLAYBACK_PREFS;
  try {
    return normalizePlaybackPrefs(JSON.parse(raw) as Partial<PlaybackPrefs>);
  } catch {
    return DEFAULT_PLAYBACK_PREFS;
  }
}

export async function loadPlaybackPrefs(client: BackendClient | null, userId: string | null): Promise<PlaybackPrefs> {
  const raw = await readPreference(KEY);
  let local = DEFAULT_PLAYBACK_PREFS;
  if (raw) {
    try {
      local = normalizePlaybackPrefs(JSON.parse(raw) as Partial<PlaybackPrefs>);
    } catch {
      local = DEFAULT_PLAYBACK_PREFS;
    }
  }
  // Demo/preview mode (no backend or signed-out user) keeps the local preference.
  if (!client || !userId) return local;
  try {
    const result = (await client.query(api.settings.get_playback_prefs, {})) as {
      playback_prefs: string | null;
    };
    if (!result?.playback_prefs) return local;
    const remote = JSON.parse(result.playback_prefs) as Partial<PlaybackPrefs>;
    const merged = normalizePlaybackPrefs(remote);
    await writePreference(KEY, JSON.stringify(merged));
    return merged;
  } catch {
    return local;
  }
}

export async function savePlaybackPrefs(client: BackendClient | null, userId: string | null, prefs: PlaybackPrefs): Promise<void> {
  const normalized = normalizePlaybackPrefs(prefs);
  await writePreference(KEY, JSON.stringify(normalized));
  if (!client || !userId) return;
  try {
    await client.mutation(api.settings.set_playback_prefs, {
      prefs: JSON.stringify(normalized),
    });
  } catch {
    // Settings may not be reachable yet; the local preference still saved.
  }
}

export function webAutoplayMuted(): boolean {
  // Browsers block audible autoplay; start muted and let user opt in.
  return Platform.OS === 'web';
}
