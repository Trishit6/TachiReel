import test from 'node:test';
import assert from 'node:assert/strict';
import { waitForConvexAuth } from '../src/lib/convex-auth.ts';

test('waits for a signed-in Clerk token to be accepted by Convex', async () => {
  let tokenRequests = 0;
  let verifications = 0;
  await waitForConvexAuth(
    async (options) => {
      tokenRequests += 1;
      assert.equal(options.template, 'convex');
      return 'clerk-convex-token';
    },
    async () => {
      verifications += 1;
      if (verifications === 1) throw new Error('UNAUTHENTICATED');
    },
  );
  assert.equal(tokenRequests, 2);
  assert.equal(verifications, 2);
});

test('does not continue when Clerk has no Convex JWT template', async () => {
  await assert.rejects(
    waitForConvexAuth(async () => {
      throw new Error('JWT template not enabled');
    }, async () => undefined),
    /JWT template named 'convex'/,
  );
});
