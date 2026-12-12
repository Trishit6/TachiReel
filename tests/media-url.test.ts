import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PRIVATE_MEDIA_SCHEME,
  containsPrivateMediaRef,
  isDisplayableMediaUri,
  isPrivateMediaRef,
  isPrivateMediaReference,
  privateMediaReferenceKey,
  resolvePrivateMediaReference,
} from '../src/lib/media-url.ts';

test('identifies only the private media scheme', () => {
  assert.equal(isPrivateMediaReference(`${PRIVATE_MEDIA_SCHEME}post-media/a/b.jpg`), true);
  assert.equal(isPrivateMediaReference('https://example.com/a.jpg'), false);
  assert.equal(isPrivateMediaReference('/media?storageId=x'), false);
  assert.equal(isPrivateMediaReference(null), false);
  assert.equal(isPrivateMediaReference(undefined), false);
  assert.equal(isPrivateMediaReference(42 as never), false);
});

test('private-media guards accept unknown values and reject private image sources', () => {
  const ref = `${PRIVATE_MEDIA_SCHEME}post-media/a/b.jpg`;
  assert.equal(isPrivateMediaRef(ref), true);
  assert.equal(isPrivateMediaRef(null), false);
  assert.equal(isPrivateMediaRef({ uri: ref }), false);
  assert.equal(containsPrivateMediaRef({ uri: ref }), true);
  assert.equal(containsPrivateMediaRef([{ uri: 'https://cdn.example/a.jpg' }, ref]), true);
  assert.equal(containsPrivateMediaRef(42), false);
  assert.equal(isDisplayableMediaUri(ref), false);
  assert.equal(isDisplayableMediaUri('https://cdn.example/a.jpg'), true);
  assert.equal(isDisplayableMediaUri(undefined), false);
});

test('extracts the object key and rejects empty references', () => {
  assert.equal(privateMediaReferenceKey(`${PRIVATE_MEDIA_SCHEME}post-media/a/b.mp4`), 'post-media/a/b.mp4');
  assert.equal(privateMediaReferenceKey(`${PRIVATE_MEDIA_SCHEME}   `), null);
  assert.equal(privateMediaReferenceKey('https://example.com/a.jpg'), null);
});

test('resolves private references through the authenticated media proxy', () => {
  assert.equal(
    resolvePrivateMediaReference(`${PRIVATE_MEDIA_SCHEME}post-media/a/b.jpg`, 'https://site.convex.site/'),
    'https://site.convex.site/media?storageId=post-media%2Fa%2Fb.jpg',
  );
});

test('drops references that cannot be resolved instead of returning the raw scheme', () => {
  assert.equal(resolvePrivateMediaReference(`${PRIVATE_MEDIA_SCHEME}post-media/a/b.jpg`, null), null);
  assert.equal(resolvePrivateMediaReference(`${PRIVATE_MEDIA_SCHEME}`, 'https://site.convex.site'), null);
  assert.equal(resolvePrivateMediaReference(null, 'https://site.convex.site'), null);
});

test('passes ordinary URLs through unchanged', () => {
  assert.equal(resolvePrivateMediaReference('https://cdn.example/a.jpg', 'https://site.convex.site'), 'https://cdn.example/a.jpg');
  assert.equal(resolvePrivateMediaReference('blob:https://app/123', null), 'blob:https://app/123');
});
