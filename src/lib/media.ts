import { Platform } from 'react-native';
import type { ImagePickerAsset } from 'expo-image-picker';
import type { Id } from '../../convex/_generated/dataModel';
import { isB2ObjectKey } from '../../convex/lib/mediaPolicy';
import { api, backend, isConvexConfigured, type BackendClient } from './convex';

export type MediaBucket = 'avatars' | 'post-media' | 'support-attachments';
const PRIVATE_MEDIA_REFERENCE = 'tachireel-private-media:';
export const MAX_AVATAR_BYTES = 5 * 1024 * 1024;
const MAX_SUPPORT_BYTES = 10 * 1024 * 1024;

/** Upload directly to a one-shot Convex storage URL and resolve stored IDs. */
export const isMediaConfigured = isConvexConfigured;

const MIME_EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'image/heif': 'heif',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/webm': 'webm',
  'application/pdf': 'pdf',
  'text/plain': 'txt',
};

export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

/** Thrown when a caller aborts an in-flight upload. */
export class UploadCancelledError extends Error {
  constructor() {
    super('Upload cancelled.');
    this.name = 'UploadCancelledError';
  }
}

export function isUploadCancelled(error: unknown): error is UploadCancelledError {
  return error instanceof UploadCancelledError || (error instanceof Error && error.name === 'UploadCancelledError');
}

export type UploadOptions = {
  /** Called with a 0..1 fraction as the request body is sent. */
  onProgress?: (fraction: number) => void;
  /** Abort the upload (e.g. the user taps Cancel). */
  signal?: AbortSignal;
};

export function fileExtension(asset: ImagePickerAsset): string {
  const fromName = asset.fileName?.split('.').pop()?.toLowerCase();
  if (fromName && /^[a-z0-9]{2,5}$/.test(fromName)) return fromName;
  const fromMime = asset.mimeType ? MIME_EXTENSIONS[asset.mimeType] : undefined;
  if (fromMime) return fromMime;
  return asset.type === 'video' ? 'mp4' : 'jpg';
}

export function validateAsset(asset: ImagePickerAsset): string | null {
  if (asset.fileSize != null && asset.fileSize > MAX_UPLOAD_BYTES) return 'That file is larger than 50 MB. Choose a smaller one.';
  const type = assetContentType(asset);
  const allowed = [
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/heic',
    'image/heif',
    'video/mp4',
    'video/quicktime',
    'video/webm',
  ];
  if (!allowed.includes(type)) return 'Choose a JPG, PNG, WebP, HEIC, HEIF, MP4, MOV or WebM file.';
  return null;
}

function assetContentType(asset: ImagePickerAsset): string {
  const declared = asset.mimeType?.toLowerCase();
  if (declared) return declared;
  const extension = asset.fileName?.split('.').pop()?.toLowerCase();
  const byExtension: Record<string, string> = {
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
    mp4: 'video/mp4',
    mov: 'video/quicktime',
    webm: 'video/webm',
  };
  return extension ? byExtension[extension] ?? '' : asset.type === 'video' ? 'video/mp4' : '';
}

export function validateAvatarAsset(asset: ImagePickerAsset): string | null {
  const contentType = assetContentType(asset);
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(contentType)) {
    return 'Choose a JPG, PNG or WebP image.';
  }
  if (asset.fileSize != null && asset.fileSize > MAX_AVATAR_BYTES) {
    return 'Profile pictures must be 5 MB or smaller.';
  }
  return null;
}

/**
 * Read the bytes to send. React Native's fetch cannot serialize a Blob body
 * reliably, so
 * native keeps the ArrayBuffer from `expo-file-system`'s File. Web sends the
 * Blob/File directly.
 */
export async function readAssetBody(asset: ImagePickerAsset): Promise<Blob | ArrayBuffer> {
  if (Platform.OS === 'web') {
    // A resized asset keeps the original `file` while `uri` points at the new
    // JPEG. Read the current blob/data URL first so the processed bytes are
    // uploaded instead of the original file.
    if (asset.uri.startsWith('blob:') || asset.uri.startsWith('data:')) {
      const response = await fetch(asset.uri);
      if (!response.ok) throw new Error('Could not read the selected file.');
      return await response.blob();
    }
    if (asset.file) return asset.file;
    const response = await fetch(asset.uri);
    if (!response.ok) throw new Error('Could not read the selected file.');
    return await response.blob();
  }
  const { File } = await import('expo-file-system');
  return await new File(asset.uri).arrayBuffer();
}

function requireMediaClient(client: BackendClient | null): BackendClient {
  if (!client) throw new Error('Connect a Convex project in .env to use media storage.');
  return client;
}

/** Ask the backend for a one-time Convex upload URL. */
export async function createUploadUrl(
  client: BackendClient | null,
  bucket: MediaBucket = 'post-media',
  _path?: string,
  contentType?: string,
): Promise<{ url: string; uploadId: Id<'media_uploads'> }> {
  const active = requireMediaClient(client);
  const resolvedType = (contentType ?? 'application/octet-stream').toLowerCase();
  const result = (await active.mutation(api.media.createUploadUrl, {
    bucket,
    contentType: resolvedType,
  })) as { uploadUrl: string; uploadId: Id<'media_uploads'> };
  if (!result?.uploadUrl || !result?.uploadId) throw new Error('Could not create an upload link.');
  return { url: result.uploadUrl, uploadId: result.uploadId };
}

/** Resolve storage ids to readable URLs, skipping ids the caller may not see. */
export async function createSignedUrls(
  client: BackendClient | null,
  _bucket: MediaBucket,
  storageIds: (string | null | undefined)[],
): Promise<Record<string, string>> {
  const unique = [...new Set(storageIds.filter((id): id is string => Boolean(id)))];
  if (unique.length === 0) return {};
  const active = requireMediaClient(client);
  const map = (await active.query(api.media.getUrl, { storageIds: unique })) as Record<string, string | null>;
  const result: Record<string, string> = {};
  for (const id of unique) {
    const reference = map?.[id];
    const url = reference?.startsWith(PRIVATE_MEDIA_REFERENCE)
      ? privateMediaUrl(reference.slice(PRIVATE_MEDIA_REFERENCE.length))
      : reference;
    if (url) result[id] = url;
  }
  return result;
}

export function privateMediaUrl(storageId: string): string {
  const siteUrl = process.env.EXPO_PUBLIC_CONVEX_SITE_URL?.trim().replace(/\/+$/, '');
  if (!siteUrl) {
    throw new Error('Set EXPO_PUBLIC_CONVEX_SITE_URL to serve protected media through Convex.');
  }
  return `${siteUrl}/media?storageId=${encodeURIComponent(storageId)}`;
}

export function isPrivateMediaUrl(url: string | null | undefined): boolean {
  const siteUrl = process.env.EXPO_PUBLIC_CONVEX_SITE_URL?.trim().replace(/\/+$/, '');
  return Boolean(url && siteUrl && url.startsWith(`${siteUrl}/media?`));
}

export async function openPrivateMedia(
  url: string,
  token: string,
  fileName: string,
  contentType: string,
): Promise<void> {
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) throw new Error(`Could not download the attachment (${response.status}).`);

  const safeName = fileName.replace(/[^A-Za-z0-9._-]/g, '_') || 'attachment';
  const bytes = await response.arrayBuffer();
  if (Platform.OS === 'web') {
    if (typeof window === 'undefined' || typeof URL.createObjectURL !== 'function') {
      throw new Error('This browser cannot open downloaded attachments.');
    }
    const objectUrl = URL.createObjectURL(new Blob([bytes], { type: contentType }));
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = safeName;
    link.rel = 'noopener';
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
    return;
  }

  const { File, Paths } = await import('expo-file-system');
  const localFile = new File(Paths.cache, `${Date.now()}-${safeName}`);
  await localFile.write(bytes);
  if (!(await File.canPreview(localFile, { mimeType: contentType }))) {
    throw new Error('No installed app can preview this attachment.');
  }
  await File.preview(localFile, { mimeType: contentType });
}

export async function createSignedUrl(
  client: BackendClient | null,
  bucket: MediaBucket,
  storageId: string,
): Promise<string> {
  const urls = await createSignedUrls(client, bucket, [storageId]);
  const url = urls[storageId];
  if (!url) throw new Error('Could not create a media link.');
  return url;
}

/** Delete uploaded objects. `ids` are Convex storage ids (uploads return them). */
export async function deleteMedia(
  client: BackendClient | null,
  _bucket: MediaBucket,
  ids: (string | null | undefined)[],
): Promise<void> {
  const unique = ids.filter((id): id is string => Boolean(id));
  if (unique.length === 0) return;
  const active = requireMediaClient(client);
  await Promise.all(
    unique.map(async (storageId) => {
      if (isB2ObjectKey(storageId)) {
        await active.action(api.b2.deleteUpload, { objectKey: storageId });
        return;
      }
      await active.mutation(api.media.deleteStorage, { storageId: storageId as Id<'_storage'> });
    }),
  );
}

export type MediaUsageBucket = { bucket: MediaBucket; objects: number; bytes: number };
export type MediaUsageOrphan = { bucket: string; path: string; size: number; last_modified: string };
export type MediaUsage = {
  checked_at: string;
  known_objects: number;
  totals: { objects: number; bytes: number };
  buckets: MediaUsageBucket[];
  orphans: {
    count: number;
    counted: number;
    bytes: number;
    items: MediaUsageOrphan[];
    truncated: boolean;
  };
};

export type OrphanDeleteResult = {
  deleted: number;
  skipped: number;
  failed: number;
  deleted_keys: string[];
  skipped_keys: string[];
  failed_keys: string[];
};

/** The storage audit needs a dedicated staff-only backend listing operation. */
export async function fetchMediaUsage(_client: BackendClient | null): Promise<MediaUsage> {
  throw new Error('The storage audit is not available on the Convex backend yet.');
}

/** Orphan cleanup needs a staff-only backend listing operation. */
export async function deleteOrphanedMedia(
  _client: BackendClient | null,
  _keys: string[],
): Promise<OrphanDeleteResult> {
  throw new Error('Orphan cleanup is not available on the Convex backend yet. Use deleteMedia with storage ids.');
}

/** Point the signed-in user's avatar at an uploaded storage object. */
export async function setAvatar(
  client: BackendClient | null,
  storageId: string,
): Promise<{ avatar_url: string }> {
  const active = requireMediaClient(client);
  const profile = await active.mutation(api.profiles.setAvatar, {
    storageId: storageId as Id<'_storage'>,
  });
  return { avatar_url: profile.avatar_url ?? '' };
}

/**
 * Insert the post document for a finished upload. The post starts
 * `sensitive_review_status: 'pending'` on the server, so it stays invisible in
 * feeds until a staff moderation step flips it to `'safe'`.
 */
export async function savePostMedia(
  client: BackendClient | null,
  args: {
    caption: string;
    mediaType: 'image' | 'video';
    mediaStorageId: string;
    thumbnailStorageId?: string | null;
    topic?: string | null;
  },
): Promise<string> {
  const active = requireMediaClient(client);
  const postId: string = await active.mutation(api.media.savePostMedia, {
    caption: args.caption,
    mediaType: args.mediaType,
    mediaStorageId: args.mediaStorageId as Id<'_storage'>,
    thumbnailStorageId: args.thumbnailStorageId ? args.thumbnailStorageId as Id<'_storage'> : undefined,
    topic: args.topic ?? undefined,
  });
  return postId;
}

/**
 * POST a file body to the Convex upload URL with progress + cancellation.
 *
 * `fetch` cannot report request-body progress on React Native, so the actual
 * transfer uses XMLHttpRequest (available in both Hermes and browsers) and
 * falls back to fetch where XHR is unavailable.
 */
/** Convex caps upload POSTs at two minutes; keep the client just under it. */
export const UPLOAD_TIMEOUT_MS = 120_000;

function postObject(
  url: string,
  body: Blob | ArrayBuffer,
  contentType: string,
  options: UploadOptions = {},
  method: 'POST' | 'PUT' = 'POST',
  timeoutMs = UPLOAD_TIMEOUT_MS,
): Promise<string> {
  if (options.signal?.aborted) return Promise.reject(new UploadCancelledError());

  if (typeof XMLHttpRequest === 'undefined') {
    const timeoutSignal =
      typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
        ? AbortSignal.timeout(timeoutMs)
        : undefined;
    const signal = options.signal && timeoutSignal && typeof AbortSignal.any === 'function'
      ? AbortSignal.any([options.signal, timeoutSignal])
      : options.signal ?? timeoutSignal;
    return fetch(url, {
      method,
      headers: { 'content-type': contentType },
      body: body as BodyInit,
      signal,
    })
      .then(async (response) => {
        if (!response.ok) throw new Error(`Upload failed (${response.status}).`);
        options.onProgress?.(1);
        return await response.text();
      });
  }

  return new Promise<string>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const signal = options.signal;

    const cleanup = () => {
      signal?.removeEventListener('abort', onAbort);
    };
    const onAbort = () => xhr.abort();

    xhr.open(method, url);
    xhr.timeout = timeoutMs;
    xhr.setRequestHeader('content-type', contentType);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        options.onProgress?.(Math.min(1, event.loaded / event.total));
      }
    };
    xhr.onload = () => {
      cleanup();
      if (xhr.status >= 200 && xhr.status < 300) {
        options.onProgress?.(1);
        resolve(xhr.responseText ?? '');
      } else {
        reject(new Error(`Upload failed (${xhr.status}).`));
      }
    };
    xhr.onerror = () => {
      cleanup();
      reject(new Error('Network error while uploading. Please try again.'));
    };
    xhr.ontimeout = () => {
      cleanup();
      reject(new Error('The upload timed out. Please try again.'));
    };
    xhr.onabort = () => {
      cleanup();
      reject(new UploadCancelledError());
    };

    signal?.addEventListener('abort', onAbort, { once: true });
    xhr.send(body as XMLHttpRequestBodyInit);
  });
}


/**
 * Upload: get a one-shot URL from the backend, POST the raw body,
 * return the Convex storage id. The id is the new "path" every consumer
 * stores (media_key, avatar reference, attachment reference).
 */
async function uploadBody(
  client: BackendClient | null,
  bucket: MediaBucket,
  body: Blob | ArrayBuffer,
  contentType: string,
  options: UploadOptions,
): Promise<{ storageId: Id<'_storage'>; contentType: string }> {
  const active = requireMediaClient(client);
  const { url, uploadId } = await createUploadUrl(active, bucket, '', contentType);
  let storageId: Id<'_storage'> | undefined;
  try {
    const response = await postObject(url, body, contentType, options);
    const parsed: unknown = JSON.parse(response);
    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      !('storageId' in parsed) ||
      typeof parsed.storageId !== 'string'
    ) {
      throw new Error('The upload service returned an invalid storage ID.');
    }
    storageId = parsed.storageId as Id<'_storage'>;
  } catch (error) {
    try {
      await active.mutation(api.media.discardUpload, { uploadId });
    } catch (cleanupError) {
      throw new AggregateError(
        [error, cleanupError],
        'The upload failed before it could be confirmed, and Convex could not clean up the upload record.',
      );
    }
    throw new Error('Could not confirm the uploaded file with Convex.', { cause: error });
  }
  try {
    if (options.signal?.aborted) throw new UploadCancelledError();
    await active.mutation(api.media.registerUpload, { uploadId, storageId });
    return { storageId, contentType };
  } catch (error) {
    try {
      await active.mutation(api.media.discardUpload, {
        uploadId,
        ...(storageId ? { storageId } : {}),
      });
    } catch (cleanupError) {
      throw new AggregateError(
        [error, cleanupError],
        'The upload failed and Convex could not confirm cleanup.',
      );
    }
    throw error;
  }
}

export async function uploadFile(
  client: BackendClient | null,
  _userId: string,
  _bucket: MediaBucket = 'post-media',
  _path = '',
  body: Blob | ArrayBuffer,
  contentType: string,
  options: UploadOptions = {},
): Promise<{ path: Id<'_storage'>; contentType: string }> {
  const uploaded = await uploadBody(client, _bucket, body, contentType, options);
  return { path: uploaded.storageId, contentType: uploaded.contentType };
}

/**
 * New post and Reelyx media goes straight to Backblaze B2. The Convex action
 * issues a presigned PUT, then verifies the object with a HEAD before the post
 * is allowed to reference it.
 */
async function uploadB2PostAsset(
  client: BackendClient | null,
  asset: ImagePickerAsset,
  options: UploadOptions,
): Promise<{ path: string; contentType: string }> {
  const active = requireMediaClient(client);
  const contentType = assetContentType(asset);
  if (!contentType) throw new Error('Could not determine the selected file type.');
  const body = await readAssetBody(asset);
  const size = body instanceof ArrayBuffer ? body.byteLength : body.size;
  if (!size) throw new Error('That file is empty.');
  if (size > MAX_UPLOAD_BYTES) throw new Error('That file is larger than 50 MB. Choose a smaller one.');
  if (options.signal?.aborted) throw new UploadCancelledError();

  const begun = await active.action(api.b2.createUpload, { contentType, size });
  try {
    await postObject(begun.uploadUrl, body, contentType, options, 'PUT');
    const confirmed = await active.action(api.b2.confirmUpload, { uploadId: begun.uploadId });
    return { path: confirmed.objectKey, contentType: confirmed.contentType };
  } catch (error) {
    try {
      await active.action(api.b2.deleteUpload, { objectKey: begun.objectKey });
    } catch {
      // Keep the original error; an unconfirmed record cannot be posted.
    }
    throw error;
  }
}

export async function uploadAsset(
  client: BackendClient | null,
  _userId: string,
  asset: ImagePickerAsset,
  _bucket: MediaBucket = 'post-media',
  options: UploadOptions = {},
): Promise<{ path: string; contentType: string; provider: 'convex' | 'b2' }> {
  const contentType = assetContentType(asset);
  if (!contentType) throw new Error('Could not determine the selected file type.');
  if (_bucket === 'avatars') {
    const problem = validateAvatarAsset(asset);
    if (problem) throw new Error(problem);
  }

  // Post and Reelyx media are stored in Backblaze B2. Avatars and support
  // attachments stay on Convex File Storage.
  if (_bucket === 'post-media') {
    const uploaded = await uploadB2PostAsset(client, asset, options);
    return { ...uploaded, provider: 'b2' };
  }

  const body = await readAssetBody(asset);
  const size = body instanceof ArrayBuffer ? body.byteLength : body.size;
  const maxBytes = _bucket === 'avatars' ? MAX_AVATAR_BYTES : MAX_SUPPORT_BYTES;
  if (size > maxBytes) {
    throw new Error(_bucket === 'avatars' ? 'Profile pictures must be 5 MB or smaller.' : `Files must be ${Math.floor(maxBytes / (1024 * 1024))} MB or smaller.`);
  }
  if (options.signal?.aborted) throw new UploadCancelledError();
  const uploaded = await uploadBody(client, _bucket, body, contentType, options);
  return { path: String(uploaded.storageId), contentType: uploaded.contentType, provider: 'convex' };
}

/**
 * Upload an avatar and point the caller's profile at it in one step.
 */
export async function uploadAvatarAsset(
  client: BackendClient | null,
  asset: ImagePickerAsset,
  options: UploadOptions = {},
): Promise<{ avatar_url: string; storageId: string }> {
  const uploaded = await uploadAsset(client, '', asset, 'avatars', options);
  try {
    const { avatar_url } = await setAvatar(client, uploaded.path);
    return { avatar_url, storageId: uploaded.path };
  } catch (error) {
    await deleteMedia(client, 'avatars', [uploaded.path]).catch((cleanupError) => {
      throw new AggregateError([error, cleanupError], 'The profile picture could not be saved or cleaned up.');
    });
    throw error;
  }
}

const AVATAR_CACHE_MS = 5 * 60 * 1000;

/**
 * Resolve the value stored on a profile to a displayable URL.
 *
 * New rows hold the Convex storage id (a bare string). Old rows may hold full
 * http(s) URLs (legacy Convex signed URLs or external demo images) — those are
 * returned as-is, local picker URIs are returned as-is too.
 */
export function avatarStorageIdFromStored(value: string | null | undefined): string | null {
  if (!value) return null;
  if (/^[a-z][a-z0-9+.-]*:/i.test(value)) return null;
  return value || null;
}

// Kept for compatibility with the old export surface; with Convex the stored
// value either is a storage id (handled above) or a direct URL.
export const avatarPathFromStored = avatarStorageIdFromStored;

type AvatarRequest = {
  promise: Promise<string | null>;
  resolve: (url: string | null) => void;
  reject: (error: unknown) => void;
};

const avatarCache = new Map<string, { url: string; expiresAt: number }>();
const avatarRequests = new Map<string, AvatarRequest>();
let avatarQueue: string[] = [];
let avatarTimer: ReturnType<typeof setTimeout> | null = null;

function flushAvatarQueue(): void {
  avatarTimer = null;
  const ids = avatarQueue;
  avatarQueue = [];
  const client = backend;
  if (!client) {
    for (const id of ids) {
      const request = avatarRequests.get(id);
      if (!request) continue;
      avatarRequests.delete(id);
      request.resolve(null);
    }
    return;
  }
  // Convex accepts a large batch per query; keep chunks bounded anyway.
  for (let start = 0; start < ids.length; start += 50) {
    const batch = ids.slice(start, start + 50);
    void client
      .query(api.media.getUrl, { storageIds: batch })
      .then((map: Record<string, string | null>) => {
        for (const id of batch) {
          const request = avatarRequests.get(id);
          if (!request) continue;
          avatarRequests.delete(id);
          const url = map?.[id];
          if (url) {
            avatarCache.set(id, { url, expiresAt: Date.now() + AVATAR_CACHE_MS });
            request.resolve(url);
          } else {
            request.resolve(null);
          }
        }
      })
      .catch((error: unknown) => {
        for (const id of batch) {
          const request = avatarRequests.get(id);
          if (!request) continue;
          avatarRequests.delete(id);
          request.reject(error);
        }
      });
  }
}

/** Resolve an avatar storage id on read. Requests are deduplicated and batched. */
export function resolveAvatarUrl(
  value: string | null | undefined,
  client: BackendClient | null = backend,
): Promise<string | null> {
  if (!value) return Promise.resolve(null);
  const id = avatarStorageIdFromStored(value);
  if (!id) return Promise.resolve(value);

  const cached = avatarCache.get(id);
  if (cached && cached.expiresAt > Date.now()) return Promise.resolve(cached.url);
  if (cached) avatarCache.delete(id);

  const existing = avatarRequests.get(id);
  if (existing) return existing.promise;

  let resolveRequest!: (url: string | null) => void;
  let rejectRequest!: (error: unknown) => void;
  const promise = new Promise<string | null>((resolve, reject) => {
    resolveRequest = resolve;
    rejectRequest = reject;
  });
  avatarRequests.set(id, { promise, resolve: resolveRequest, reject: rejectRequest });
  avatarQueue.push(id);
  if (!avatarTimer) avatarTimer = setTimeout(flushAvatarQueue, 16);
  void client; // the queue uses the shared singleton when one exists
  return promise;
}

/** Drop a cached avatar URL so the next read resolves it again. */
export function invalidateAvatarUrl(value: string | null | undefined): void {
  const id = avatarStorageIdFromStored(value);
  if (id) avatarCache.delete(id);
}
