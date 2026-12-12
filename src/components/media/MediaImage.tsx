import { Image, type ImageProps } from 'expo-image';
import { View } from 'react-native';
import { useResolvedMediaUrl } from '../../hooks/useResolvedMediaUrl';
import {
  containsPrivateMediaRef,
  isDisplayableMediaUri,
} from '../../lib/media-url';

type Props = Omit<ImageProps, 'source'> & {
  uri?: string | null;
  source?: ImageProps['source'];
};

/**
 * The single image wrapper for post, Reelyx and support media.
 *
 * Resolution happens in `useResolvedMediaUrl`, which also exchanges any raw
 * `tachireel-private-media:` reference for the authenticated `/media` URL.
 * Until that URL (and its Clerk token) is ready the source is `null`, so the
 * browser never requests `tachireel-private-media:` (ERR_UNKNOWN_URL_SCHEME).
 */
export function MediaImage({ uri, source, ...props }: Props) {
  const resolved = useResolvedMediaUrl(uri);
  if (uri !== undefined && uri !== null) {
    if (!resolved || !isDisplayableMediaUri(resolved.uri)) return <View style={props.style} />;
    return <Image {...props} source={resolved} />;
  }

  // Defensive guard: a raw `tachireel-private-media:` value (or one that could
  // not be resolved) must never reach the DOM as an image source. Render an
  // empty placeholder with the same style so there is no layout shift.
  if (!source || containsPrivateMediaRef(source)) return <View style={props.style} />;
  return <Image {...props} source={source} />;
}

export async function getMediaImageDimensions(uri: string): Promise<{ width: number; height: number }> {
  const image = await Image.loadAsync(uri);
  return { width: image.width, height: image.height };
}
