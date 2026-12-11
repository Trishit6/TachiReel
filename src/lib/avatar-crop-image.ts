import { Platform } from 'react-native';
import type { ImagePickerAsset } from 'expo-image-picker';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { cropRectFor, type AvatarCropRect } from './avatar-crop';

/**
 * Produce a square, EXIF-corrected JPEG for the chosen circular crop. The
 * stored file stays square; every avatar surface already renders it as a
 * circle, so the circle is never baked in as a transparent mask.
 */
export async function renderAvatarCrop(
  asset: ImagePickerAsset,
  options: {
    imageWidth: number;
    imageHeight: number;
    viewport: number;
    zoom: number;
    offsetX: number;
    offsetY: number;
    outputSize?: number;
  },
): Promise<{ asset: ImagePickerAsset; rect: AvatarCropRect }> {
  const rect = cropRectFor(options);
  const outputSize = Math.max(
    64,
    Math.min(options.outputSize ?? 1024, Math.round(Math.max(rect.width, rect.height))),
  );

  const context = ImageManipulator.manipulate(asset.uri);
  context.crop({
    originX: rect.originX,
    originY: rect.originY,
    width: rect.width,
    height: rect.height,
  });
  context.resize({ width: outputSize, height: outputSize });
  const rendered = await context.renderAsync();
  const result = await rendered.saveAsync({ compress: 0.9, format: SaveFormat.JPEG });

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
    rect,
    asset: {
      ...asset,
      uri: result.uri,
      width: result.width,
      height: result.height,
      fileName: `avatar-crop-${Date.now()}.jpg`,
      mimeType: 'image/jpeg',
      fileSize,
    },
  };
}
