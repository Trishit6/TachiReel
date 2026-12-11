/**
 * Geometry for the circular avatar crop editor.
 *
 * `viewport` is the diameter of the circular crop area. Zoom 1 means the image
 * exactly covers that circle; offsets are in screen pixels relative to the
 * circle's centre. The resulting rect is in source-image pixels.
 */

export const MIN_AVATAR_ZOOM = 1;
export const MAX_AVATAR_ZOOM = 4;

export type AvatarCropOffset = { x: number; y: number };

export type AvatarCropRect = {
  originX: number;
  originY: number;
  width: number;
  height: number;
};

export function clampAvatarZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return MIN_AVATAR_ZOOM;
  return Math.min(MAX_AVATAR_ZOOM, Math.max(MIN_AVATAR_ZOOM, zoom));
}

/** The image's rendered size for a given circle viewport and zoom. */
export function renderedAvatarSize(
  imageWidth: number,
  imageHeight: number,
  viewport: number,
  zoom: number,
): { width: number; height: number; scale: number } {
  const safeWidth = Math.max(1, imageWidth);
  const safeHeight = Math.max(1, imageHeight);
  const safeViewport = Math.max(1, viewport);
  const scale = (safeViewport / Math.min(safeWidth, safeHeight)) * clampAvatarZoom(zoom);
  return {
    width: safeWidth * scale,
    height: safeHeight * scale,
    scale,
  };
}

/** Keep the image covering the circle while dragging. */
export function clampAvatarOffset(
  imageWidth: number,
  imageHeight: number,
  viewport: number,
  zoom: number,
  offset: AvatarCropOffset,
): AvatarCropOffset {
  const rendered = renderedAvatarSize(imageWidth, imageHeight, viewport, zoom);
  const maxX = Math.max(0, (rendered.width - viewport) / 2);
  const maxY = Math.max(0, (rendered.height - viewport) / 2);
  const x = Math.min(maxX, Math.max(-maxX, Number.isFinite(offset.x) ? offset.x : 0));
  const y = Math.min(maxY, Math.max(-maxY, Number.isFinite(offset.y) ? offset.y : 0));
  return { x: x === 0 ? 0 : x, y: y === 0 ? 0 : y };
}

/** Source-image rect that fills the circular crop area. */
export function cropRectFor(options: {
  imageWidth: number;
  imageHeight: number;
  viewport: number;
  zoom: number;
  offsetX: number;
  offsetY: number;
}): AvatarCropRect {
  const imageWidth = Math.max(1, options.imageWidth);
  const imageHeight = Math.max(1, options.imageHeight);
  const viewport = Math.max(1, options.viewport);
  const zoom = clampAvatarZoom(options.zoom);
  const offset = clampAvatarOffset(imageWidth, imageHeight, viewport, zoom, {
    x: options.offsetX,
    y: options.offsetY,
  });
  const rendered = renderedAvatarSize(imageWidth, imageHeight, viewport, zoom);

  const imageLeft = viewport / 2 - rendered.width / 2 + offset.x;
  const imageTop = viewport / 2 - rendered.height / 2 + offset.y;
  const rawSize = viewport / rendered.scale;
  const size = Math.min(rawSize, imageWidth, imageHeight);

  const originX = Math.min(
    Math.max(0, Math.round((0 - imageLeft) / rendered.scale)),
    Math.max(0, Math.floor(imageWidth - size)),
  );
  const originY = Math.min(
    Math.max(0, Math.round((0 - imageTop) / rendered.scale)),
    Math.max(0, Math.floor(imageHeight - size)),
  );

  return {
    originX,
    originY,
    width: Math.max(1, Math.floor(size)),
    height: Math.max(1, Math.floor(size)),
  };
}
