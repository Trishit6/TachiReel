import { Image, type ImageProps } from 'expo-image';
import { View } from 'react-native';
import { useResolvedMediaUrl } from '../hooks/useResolvedMediaUrl';
import { isPrivateMediaReference } from '../lib/media-url';

type Props = Omit<ImageProps, 'source'> & {
  uri?: string | null;
};

/**
 * The single image wrapper for post, Reelyx and support media.
 *
 * Resolution happens in `useResolvedMediaUrl`, which also exchanges any raw
 * `tachireel-private-media:` reference for the authenticated `/media` URL.
 * Until that URL (and its Clerk token) is ready the source is `null`, so the
 * browser never requests `tachireel-private-media:` (ERR_UNKNOWN_URL_SCHEME).
 */
export function MediaImage({ uri, ...props }: Props) {
  const source = useResolvedMediaUrl(uri);
  // Defensive guard: a raw `tachireel-private-media:` value (or one that could
  // not be resolved) must never reach the DOM as an image source. Render an
  // empty placeholder with the same style so there is no layout shift.
  if (!source || isPrivateMediaReference(source.uri)) return <View style={props.style} />;
  return <Image {...props} source={source} />;
}
