import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AVATAR_MAX_BYTES,
  POST_MAX_BYTES,
  SUPPORT_MAX_BYTES,
  bucketForObjectKey,
  extensionForType,
  isAllowedMediaType,
  isAllowedPostType,
  isB2ObjectKey,
  isSupportedB2BucketName,
  maxBytesForBucket,
  POST_CONTENT_TYPES,
} from '../convex/lib/mediaPolicy.ts';

test('B2 object keys accept every media bucket', () => {
  assert.equal(isB2ObjectKey('post-media/abc123/7f3c-91aa.jpg'), true);
  assert.equal(isB2ObjectKey('avatars/abc123/7f3c-91aa.jpg'), true);
  assert.equal(isB2ObjectKey('support-attachments/abc123/7f3c-91aa.pdf'), true);
  assert.equal(isB2ObjectKey('other/abc123/7f3c-91aa.jpg'), false);
  assert.equal(isB2ObjectKey('post-media/abc123/../../secret.jpg'), false);
  assert.equal(isB2ObjectKey('avatars/abc123/'), false);
  assert.equal(isB2ObjectKey(''), false);
});

test('only configured B2 root buckets are accepted', () => {
  assert.equal(isSupportedB2BucketName('TachiReel'), true);
  assert.equal(isSupportedB2BucketName('TachiReel-key'), true);
  assert.equal(isSupportedB2BucketName('TachiReel-typo'), false);
});

test('object keys map back to their bucket', () => {
  assert.equal(bucketForObjectKey('avatars/a/b.jpg'), 'avatars');
  assert.equal(bucketForObjectKey('post-media/a/b.mp4'), 'post-media');
  assert.equal(bucketForObjectKey('support-attachments/a/b.pdf'), 'support-attachments');
  assert.equal(bucketForObjectKey('not-a-key'), null);
});

test('post media only accepts the shared allowlist', () => {
  assert.equal(isAllowedPostType('image/jpeg'), true);
  assert.equal(isAllowedPostType('VIDEO/MP4'), true);
  assert.equal(isAllowedPostType('application/pdf'), false);
  assert.equal(isAllowedPostType('text/plain'), false);
  assert.ok(POST_CONTENT_TYPES.includes('video/webm'));
});

test('avatars and support attachments use their own type and size rules', () => {
  assert.equal(isAllowedMediaType('avatars', 'image/jpeg'), true);
  assert.equal(isAllowedMediaType('avatars', 'video/mp4'), false);
  assert.equal(isAllowedMediaType('support-attachments', 'application/pdf'), true);
  assert.equal(isAllowedMediaType('support-attachments', 'video/mp4'), false);
  assert.equal(maxBytesForBucket('avatars'), AVATAR_MAX_BYTES);
  assert.equal(maxBytesForBucket('support-attachments'), SUPPORT_MAX_BYTES);
  assert.equal(maxBytesForBucket('post-media'), POST_MAX_BYTES);
});

test('extensions are derived from the content type', () => {
  assert.equal(extensionForType('image/jpeg'), 'jpg');
  assert.equal(extensionForType('video/quicktime'), 'mov');
  assert.equal(extensionForType('application/pdf'), 'pdf');
  assert.equal(extensionForType('text/plain'), 'txt');
  assert.equal(extensionForType('application/octet-stream'), 'bin');
});
