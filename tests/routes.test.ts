import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeReelyxId, publicReelyxId, reelyxHref, chatHref } from '../src/lib/routes.ts';

test('normalizeReelyxId normalizes public demo form to stored id', () => {
  assert.equal(normalizeReelyxId('demo/post-7'), 'demo-post-7');
  assert.equal(normalizeReelyxId('demo-post-7'), 'demo-post-7');
  assert.equal(normalizeReelyxId(undefined), undefined);
});

test('publicReelyxId preserves demo/post canonical form', () => {
  assert.equal(publicReelyxId('demo-post-7'), 'demo/post-7');
  assert.equal(publicReelyxId('demo/post-7'), 'demo/post-7');
});

test('reelyxHref uses id query param', () => {
  assert.deepEqual(reelyxHref('demo/post-7'), { pathname: '/(tabs)/reelyx', params: { id: 'demo/post-7' } });
});

test('chatHref targets the conversation route', () => {
  assert.deepEqual(chatHref('conversation-1'), {
    pathname: '/(tabs)/chat/[id]',
    params: { id: 'conversation-1' },
  });
});
