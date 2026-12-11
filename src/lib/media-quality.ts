import { Platform } from 'react-native';
import type { ImagePickerAsset } from 'expo-image-picker';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';

/**
 * Upload quality presets.
 *
 * Photos are genuinely resized on-device before upload (longest edge clamped to
 * the selected preset). Video files are uploaded as recorded because the
 * project does not ship an on-device video transcoder; the UI only offers
 * presets that can be honoured, so we never pretend to have re-encoded a clip.
 */
export type MediaQuality = 'original' | '1080p' | '720p' | '480p';

export const DEFAULT_MEDIA_QUALITY: MediaQuality = '1080p';

export const MEDIA_QUALITY_OPTIONS: readonly {
  value: MediaQuality;
  label: string;
  detail: string;
}[] = [
  { value: 'original', label: 'Original', detail: 'Keep the file exactly as chosen.' },
  { value: '1080p', label: '1080p', detail: 'Photos resize so the longest edge is 1080px.' },
  { value: '720p', label: '720p', detail: 'Smaller file, still crisp on most phones.' },
  { value: '480p', label: '480p', detail: 'Smallest file for slow connections.' },
] as const;

const LONG_EDGE: Record<Exclude<MediaQuality, 'original'>, number> = {
  '1080p': 1080,
  '720p': 720,
  '480p': 480,
};

export function qualityLongEdge(quality: MediaQuality): number | null {
  return quality === 'original' ? null : LONG_EDGE[quality];
}

/** Convert a profile image to an app-supported JPEG before B2 upload. */
export async function prepareAvatarForUpload(
  asset: ImagePickerAsset,
): Promise<ImagePickerAsset> {
  try {
    const context = ImageManipulator.manipulate(asset.uri);
    context.resize({
      width: 1024,
      height: 1024,
    });
    const rendered = await context.renderAsync();
    const result = await rendered.saveAsync({ compress: 0.85, format: SaveFormat.JPEG });

    let fileSize: number | undefined;
    if (Platform.OS !== 'web') {
      try {
        const { File } = await import('expo-file-system');
        fileSize = new File(result.uri).size ?? undefined;
      } catch {
        fileSize = undefined;
      }
    }

    return {
      ...asset,
      uri: result.uri,
      width: result.width,
      height: result.height,
      fileName: `avatar-${Date.now()}.jpg`,
      mimeType: 'image/jpeg',
      fileSize,
    };
  } catch {
    return asset;
  }
}

/**
 * Resize + re-encode a photo for the selected quality preset. Videos are
 * returned untouched. Failures fall back to the untouched asset so a
 * processing problem never blocks a post.
 */
export async function prepareAssetForUpload(
  asset: ImagePickerAsset,
  quality: MediaQuality,
): Promise<ImagePickerAsset> {
  if (quality === 'original' || asset.type !== 'image') return asset;

  const width = asset.width ?? 0;
  const height = asset.height ?? 0;
  const targetEdge = LONG_EDGE[quality];
  if (!width || !height || Math.max(width, height) <= targetEdge) return asset;

  try {
    const scale = targetEdge / Math.max(width, height);
    const targetWidth = Math.max(1, Math.round(width * scale));
    const targetHeight = Math.max(1, Math.round(height * scale));

    const context = ImageManipulator.manipulate(asset.uri);
    context.resize({ width: targetWidth, height: targetHeight });
    const rendered = await context.renderAsync();
    const result = await rendered.saveAsync({ compress: 0.85, format: SaveFormat.JPEG });

    let fileSize: number | undefined;
    if (Platform.OS !== 'web') {
      try {
        const { File } = await import('expo-file-system');
        fileSize = new File(result.uri).size ?? undefined;
      } catch {
        fileSize = undefined;
      }
    }

    const baseName = (asset.fileName ?? 'upload').replace(/\.[a-z0-9]+$/i, '');
    return {
      ...asset,
      uri: result.uri,
      width: result.width,
      height: result.height,
      fileName: `${baseName}-${quality}.jpg`,
      mimeType: 'image/jpeg',
      fileSize,
    };
  } catch {
    return asset;
  }
}
