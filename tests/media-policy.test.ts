import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extensionForType,
  isAllowedPostType,
  isB2ObjectKey,
  POST_CONTENT_TYPES,
} from '../convex/lib/mediaPolicy.ts';

test('B2 object keys are limited to the post-media prefix', () => {
  assert.equal(isB2ObjectKey('post-media/abc123/7f3c-91aa.jpg'), true);
  assert.equal(isB2ObjectKey('avatars/abc123/7f3c-91aa.jpg'), false);
  assert.equal(isB2ObjectKey('post-media/abc123/../../secret.jpg'), false);
  assert.equal(isB2ObjectKey('post-media/abc123/'), false);
  assert.equal(isB2ObjectKey(''), false);
});

test('post media only accepts the shared allowlist', () => {
  assert.equal(isAllowedPostType('image/jpeg'), true);
  assert.equal(isAllowedPostType('VIDEO/MP4'), true);
  assert.equal(isAllowedPostType('application/pdf'), false);
  assert.equal(isAllowedPostType('text/plain'), false);
  assert.ok(POST_CONTENT_TYPES.includes('video/webm'));
});

test('extensions are derived from the content type', () => {
  assert.equal(extensionForType('image/jpeg'), 'jpg');
  assert.equal(extensionForType('video/quicktime'), 'mov');
  assert.equal(extensionForType('application/octet-stream'), 'bin');
});
