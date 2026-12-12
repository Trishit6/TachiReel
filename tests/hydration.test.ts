import test from 'node:test';
import assert from 'node:assert/strict';
import { landingAuthView } from '../src/lib/hydration.ts';

test('first render and loading sessions use the guest markup', () => {
  assert.equal(landingAuthView(false, false, false), 'guest');
  assert.equal(landingAuthView(false, false, true), 'guest');
  assert.equal(landingAuthView(false, true, true), 'guest');
  assert.equal(landingAuthView(true, true, true), 'guest');
});

test('only a settled signed-in session shows member copy', () => {
  assert.equal(landingAuthView(true, false, true), 'member');
  assert.equal(landingAuthView(true, false, false), 'guest');
});
