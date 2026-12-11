import test from 'node:test';
import assert from 'node:assert/strict';
import { ConvexError } from 'convex/values';
import { friendlyMediaError, MEDIA_ERROR } from '../src/lib/media-errors.ts';

test('known backend media codes map to friendly messages', () => {
  assert.equal(friendlyMediaError(new ConvexError('MEDIA_UPLOAD_EXPIRED')), MEDIA_ERROR.MEDIA_UPLOAD_EXPIRED);
  assert.equal(friendlyMediaError(new ConvexError('MEDIA_TOO_LARGE')), MEDIA_ERROR.MEDIA_TOO_LARGE);
  assert.equal(friendlyMediaError(new ConvexError('MEDIA_UPLOAD_NOT_FOUND')), MEDIA_ERROR.MEDIA_UPLOAD_NOT_FOUND);
  assert.equal(friendlyMediaError(new ConvexError('UNAUTHENTICATED')), MEDIA_ERROR.UNAUTHENTICATED);
  assert.equal(friendlyMediaError(new ConvexError('MEDIA_TYPE_MISMATCH')), MEDIA_ERROR.MEDIA_TYPE_MISMATCH);
});

test('configuration and network failures get dedicated messages', () => {
  assert.equal(
    friendlyMediaError(new Error('Backblaze is not configured. Set B2_KEY_ID in the Convex dashboard environment variables.')),
    MEDIA_ERROR.NOT_CONFIGURED,
  );
  assert.equal(friendlyMediaError(new Error('Network error while uploading. Please try again.')), MEDIA_ERROR.NETWORK);
  assert.equal(friendlyMediaError(new Error('The upload timed out. Please try again.')), MEDIA_ERROR.NETWORK);
});

test('cancelled uploads are reported without saving', () => {
  const cancelled = new Error('Upload cancelled.');
  cancelled.name = 'UploadCancelledError';
  assert.equal(friendlyMediaError(cancelled), MEDIA_ERROR.CANCELLED);
});

test('unknown errors use the caller fallback instead of leaking details', () => {
  assert.equal(
    friendlyMediaError(new Error('internal stack trace details'), 'Nothing was saved.'),
    'Nothing was saved.',
  );
});
