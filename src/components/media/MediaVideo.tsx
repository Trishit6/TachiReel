import { forwardRef, useEffect, useImperativeHandle, useState } from 'react';
import { Platform, View } from 'react-native';
import { useAuth } from '../../lib/backend';
import { useEvent } from 'expo';
import {
  useVideoPlayer,
  VideoView,
  type VideoSource,
  type VideoViewProps,
} from 'expo-video';
import { isPrivateMediaUrl, resolveMediaReference } from '../../lib/media';
import { containsPrivateMediaRef } from '../../lib/media-url';

/**
 * One authorized source for a stored video value.
 *
 * Private B2 media is fetched with the caller's Clerk token: browsers get a
 * blob URL (a media element cannot send an Authorization header), native gets
 * the signed-in `/media` URL plus headers. A raw `tachireel-private-media:`
 * reference is never returned, so it can never reach the player.
 */
function useAuthorizedVideoSource(uri: string | null | undefined): VideoSource | null {
  const { getToken, isLoaded, isSignedIn, sessionId } = useAuth();
  const normalized = uri ? resolveMediaReference(uri) : null;
  const privateMedia = Boolean(normalized && isPrivateMediaUrl(normalized));
  // Only private media needs the async token exchange; public values are used
  // directly so the first render already has a source.
  const [authorized, setAuthorized] = useState<{
    uri: string;
    sessionId: string;
    source: VideoSource;
  } | null>(null);

  useEffect(() => {
    if (!normalized || !privateMedia || !isLoaded || !isSignedIn || !sessionId) return;
    let active = true;
    let objectUrl: string | null = null;

    void (async () => {
      try {
        const token = await getToken({ template: 'convex' });
        if (!token || !active) return;
        if (Platform.OS === 'web') {
          const response = await fetch(normalized, {
            headers: { Authorization: `Bearer ${token}` },
          });
          if (!response.ok) throw new Error(`Could not load this video (${response.status}).`);
          const blob = await response.blob();
          if (!active) return;
          objectUrl = URL.createObjectURL(blob);
          setAuthorized({ uri: normalized, sessionId, source: { uri: objectUrl } });
          return;
        }
        setAuthorized({
          uri: normalized,
          sessionId,
          source: { uri: normalized, headers: { Authorization: `Bearer ${token}` } },
        });
      } catch (error) {
        console.error('Could not authorize private video.', error);
      }
    })();

    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [getToken, isLoaded, isSignedIn, normalized, privateMedia, sessionId]);

  if (!normalized) return null;
  if (!privateMedia) return normalized;
  if (
    !isLoaded ||
    !isSignedIn ||
    !sessionId ||
    authorized?.uri !== normalized ||
    authorized.sessionId !== sessionId
  ) {
    return null;
  }
  return authorized.source;
}

export type MediaVideoHandle = {
  /** Reload the current source, e.g. after a playback error. */
  retry: () => void;
};

type Props = Omit<VideoViewProps, 'player'> & {
  uri?: string | null;
  paused?: boolean;
  muted?: boolean;
  volume?: number;
  loop?: boolean;
  onStatusChange?: (status: string) => void;
};

/**
 * The single video wrapper for Reelyx and other server media.
 *
 * Until a displayable (and, for private media, authorized) source exists it
 * renders an empty view with the same style, so there is no layout shift and
 * no request for the raw private scheme.
 */
export const MediaVideo = forwardRef<MediaVideoHandle, Props>(function MediaVideo(
  { uri, paused = false, muted = false, volume = 1, loop = true, onStatusChange, ...props },
  ref,
) {
  const source = useAuthorizedVideoSource(uri);
  const player = useVideoPlayer(source, (instance) => {
    instance.loop = loop;
    instance.muted = muted;
    instance.volume = volume;
  });
  const { status } = useEvent(player, 'statusChange', { status: player.status });

  useEffect(() => {
    if (paused) player.pause();
    else player.play();
  }, [paused, player]);

  useEffect(() => {
    // expo-video players are mutable native objects, not React state.
    // eslint-disable-next-line react-hooks/immutability
    player.muted = muted;
    player.volume = volume;
  }, [muted, volume, player]);

  // On web, ensure the underlying HTML5 video element respects muted/volume
  // changes immediately. expo-video's player is a wrapper; force sync on mount
  // and when muted/volume change to avoid desync with the native element.
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    // The player's internal element may not reflect prop changes instantly.
    // Access the native element via the player's `_webPlayer` or similar.
    // expo-video exposes `player._webPlayer` as the HTMLVideoElement on web.
    const webPlayer = (player as any)?._webPlayer;
    if (webPlayer) {
      try {
        // The video element is owned by expo-video; muting it is the only way
        // to sync volume on web, so this write is intentional.
        // eslint-disable-next-line react-hooks/immutability
        webPlayer.muted = muted;
        webPlayer.volume = volume;
      } catch {
        // Ignore if internal structure changes.
      }
    }
  }, [muted, volume, player, Platform.OS]);


  useEffect(() => {
    onStatusChange?.(status);
  }, [onStatusChange, status]);

  useImperativeHandle(
    ref,
    () => ({
      retry: () => {
        if (source) void player.replaceAsync(source).catch(() => undefined);
      },
    }),
    [player, source],
  );

  // Defensive guard: never render a source we could not resolve, including a
  // leaked raw `tachireel-private-media:` value from an upstream bug.
  const leaked = containsPrivateMediaRef(source);
  if (!source || leaked) return <View style={props.style} />;
  return <VideoView {...props} player={player} />;
});
