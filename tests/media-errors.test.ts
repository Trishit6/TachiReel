import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyMediaUploadResponse,
  friendlyMediaError,
  MEDIA_ERROR,
  MediaUploadError,
} from '../src/lib/media-errors.ts';
import { profileSaveNotice, saveProfileWithAvatar } from '../src/lib/profile-save.ts';

const backendError = (code: string) => Object.assign(new Error(code), { code });

test('known backend media codes map to friendly messages', () => {
  assert.equal(friendlyMediaError(backendError('MEDIA_UPLOAD_EXPIRED')), MEDIA_ERROR.MEDIA_UPLOAD_EXPIRED);
  assert.equal(friendlyMediaError(backendError('MEDIA_TOO_LARGE')), MEDIA_ERROR.MEDIA_TOO_LARGE);
  assert.equal(friendlyMediaError(backendError('MEDIA_UPLOAD_NOT_FOUND')), MEDIA_ERROR.MEDIA_UPLOAD_NOT_FOUND);
  assert.equal(friendlyMediaError(backendError('UNAUTHENTICATED')), MEDIA_ERROR.UNAUTHENTICATED);
  assert.equal(friendlyMediaError(backendError('MEDIA_TYPE_MISMATCH')), MEDIA_ERROR.MEDIA_TYPE_MISMATCH);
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

test('direct upload responses are classified without showing connection copy online', () => {
  assert.equal(classifyMediaUploadResponse(0, false), 'OFFLINE');
  assert.equal(classifyMediaUploadResponse(0, true), 'STORAGE_UNREACHABLE');
  assert.equal(classifyMediaUploadResponse(401, true), 'UPLOAD_EXPIRED');
  assert.equal(classifyMediaUploadResponse(403, true), 'UPLOAD_EXPIRED');
  assert.equal(classifyMediaUploadResponse(413, true), 'TOO_LARGE');
  assert.equal(classifyMediaUploadResponse(500, true), 'UPLOAD_FAILED');
  assert.equal(friendlyMediaError(new MediaUploadError('OFFLINE')), MEDIA_ERROR.OFFLINE);
  assert.notEqual(friendlyMediaError(new MediaUploadError('STORAGE_UNREACHABLE')), MEDIA_ERROR.OFFLINE);
});

test('profile save produces one partial-save notice with retry action', () => {
  const notice = profileSaveNotice(MEDIA_ERROR.OFFLINE);
  assert.deepEqual(notice, {
    tone: 'warning',
    text: `Your changes were saved, but we couldn't upload your picture. ${MEDIA_ERROR.OFFLINE}`,
    retryPicture: true,
  });
});

test('picture retry retains the selected asset and failed uploads never set its reference', async () => {
  const selected = { uri: 'file:///chosen-avatar.jpg' };
  const attempts: unknown[] = [];
  const references: string[] = [];
  const upload = async (asset: typeof selected) => {
    attempts.push(asset);
    if (attempts.length === 1) throw new MediaUploadError('STORAGE_UNREACHABLE');
    return 'avatars/user/new.jpg';
  };
  const operations = {
    asset: selected,
    upload,
    saveDetails: async () => {},
    setAvatarReference: async (key: string) => {
      references.push(key);
    },
    cleanup: async () => {},
  };

  const first = await saveProfileWithAvatar(operations);
  assert.equal(first.uploadFailed, true);
  assert.equal(references.length, 0);

  const retried = await saveProfileWithAvatar({ ...operations, saveDetails: async () => {} });
  assert.equal(retried.uploadFailed, false);
  assert.strictEqual(attempts[0], selected);
  assert.strictEqual(attempts[1], selected);
  assert.deepEqual(references, ['avatars/user/new.jpg']);
});
