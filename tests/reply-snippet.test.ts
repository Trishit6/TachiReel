import assert from 'node:assert/strict';
import { test } from 'node:test';
import { REPLY_SNIPPET_MAX, replySnippet } from '../apps/backend/src/utils/replies.ts';

test('replySnippet trims and caps a text message', () => {
  assert.equal(replySnippet('   hello there  ', 'text'), 'hello there');
  const long = 'a'.repeat(500);
  assert.equal(replySnippet(long, undefined).length, REPLY_SNIPPET_MAX);
});

test('replySnippet names media kinds instead of leaking a body', () => {
  assert.equal(replySnippet('shared caption', 'shared_post'), 'Photo');
  assert.equal(replySnippet('shared caption', 'shared_reel'), 'Video');
});

test('replySnippet marks an unsent original as unavailable', () => {
  assert.equal(replySnippet('gone', 'unsent'), 'Original message unavailable');
});

test('replySnippet falls back for an empty body', () => {
  assert.equal(replySnippet('   ', 'text'), 'Message');
  assert.equal(replySnippet(undefined, undefined), 'Message');
});
