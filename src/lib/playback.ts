import { Platform } from 'react-native';
import type { NeonClient } from './neon';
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

export async function loadPlaybackPrefs(client: NeonClient | null, userId: string | null): Promise<PlaybackPrefs> {
  const raw = await readPreference(KEY);
  let local = DEFAULT_PLAYBACK_PREFS;
  if (raw) {
    try {
      local = normalizePlaybackPrefs(JSON.parse(raw) as Partial<PlaybackPrefs>);
    } catch {
      local = DEFAULT_PLAYBACK_PREFS;
    }
  }
  if (!client || !userId) return local;
  const { data, error } = await client
    .from('user_settings')
    .select('playback_prefs')
    .eq('user_id', userId)
    .maybeSingle();
  if (error) {
    // Table may not exist yet; keep local preference functional.
    if (error.code === '42P01' || /user_settings|playback_prefs/i.test(error.message)) return local;
    return local;
  }
  const remote = (data as { playback_prefs?: Partial<PlaybackPrefs> | null } | null)?.playback_prefs;
  if (!remote) return local;
  const merged = normalizePlaybackPrefs(remote);
  await writePreference(KEY, JSON.stringify(merged));
  return merged;
}

export async function savePlaybackPrefs(client: NeonClient | null, userId: string | null, prefs: PlaybackPrefs): Promise<void> {
  const normalized = normalizePlaybackPrefs(prefs);
  await writePreference(KEY, JSON.stringify(normalized));
  if (!client || !userId) return;
  const { error } = await client
    .from('user_settings')
    .upsert({ user_id: userId, playback_prefs: normalized, updated_at: new Date().toISOString() }, { onConflict: 'user_id' });
  if (error && !(error.code === '42P01' || /user_settings|playback_prefs/i.test(error.message))) {
    throw error;
  }
}

export function webAutoplayMuted(): boolean {
  // Browsers block audible autoplay; start muted and let user opt in.
  return Platform.OS === 'web';
}
