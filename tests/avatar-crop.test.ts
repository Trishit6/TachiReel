import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_AVATAR_ZOOM,
  clampAvatarOffset,
  clampAvatarZoom,
  cropRectFor,
  renderedAvatarSize,
} from '../src/lib/avatar-crop.ts';

test('clampAvatarZoom keeps zoom in the supported range', () => {
  assert.equal(clampAvatarZoom(0.2), 1);
  assert.equal(clampAvatarZoom(99), MAX_AVATAR_ZOOM);
  assert.equal(clampAvatarZoom(Number.NaN), 1);
});

test('a square image crops to the full image at zoom 1', () => {
  assert.deepEqual(
    cropRectFor({ imageWidth: 1000, imageHeight: 1000, viewport: 400, zoom: 1, offsetX: 0, offsetY: 0 }),
    { originX: 0, originY: 0, width: 1000, height: 1000 },
  );
});

test('a landscape image crops a centred square and clamps drag to the edges', () => {
  const centred = cropRectFor({ imageWidth: 2000, imageHeight: 1000, viewport: 400, zoom: 1, offsetX: 0, offsetY: 0 });
  assert.deepEqual(centred, { originX: 500, originY: 0, width: 1000, height: 1000 });

  const leftEdge = cropRectFor({ imageWidth: 2000, imageHeight: 1000, viewport: 400, zoom: 1, offsetX: 200, offsetY: 0 });
  assert.deepEqual(leftEdge, { originX: 0, originY: 0, width: 1000, height: 1000 });

  const clamped = clampAvatarOffset(2000, 1000, 400, 1, { x: 999, y: -999 });
  assert.deepEqual(clamped, { x: 200, y: 0 });
});

test('a portrait image crops a vertically centred square', () => {
  const rect = cropRectFor({ imageWidth: 1000, imageHeight: 2000, viewport: 400, zoom: 1, offsetX: 0, offsetY: 0 });
  assert.deepEqual(rect, { originX: 0, originY: 500, width: 1000, height: 1000 });
});

test('zooming in shrinks the source crop without leaving the image', () => {
  const rect = cropRectFor({ imageWidth: 2000, imageHeight: 1000, viewport: 400, zoom: 2, offsetX: 0, offsetY: 0 });
  assert.deepEqual(rect, { originX: 750, originY: 250, width: 500, height: 500 });

  const rendered = renderedAvatarSize(2000, 1000, 400, 2);
  assert.deepEqual({ width: rendered.width, height: rendered.height }, { width: 1600, height: 800 });
});

test('out-of-range offsets never expose blank space', () => {
  const rect = cropRectFor({ imageWidth: 800, imageHeight: 800, viewport: 400, zoom: 1.5, offsetX: -9999, offsetY: 9999 });
  assert.ok(rect.originX >= 0 && rect.originY >= 0);
  assert.ok(rect.originX + rect.width <= 800);
  assert.ok(rect.originY + rect.height <= 800);
});
