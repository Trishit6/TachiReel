import { Platform } from 'react-native';
import type { ImagePickerAsset } from 'expo-image-picker';
import type { Id } from './backend';
import {
  AVATAR_MAX_BYTES,
  POST_MAX_BYTES,
  isAllowedMediaType,
  isB2ObjectKey,
  maxBytesForBucket,
  type MediaBucket,
} from './mediaPolicy';
import { api, backend, isConvexConfigured, type BackendClient, currentToken } from './backend';
import {
  isPrivateMediaReference,
  resolvePrivateMediaReference,
} from './media-url';
import { classifyMediaUploadResponse, MediaUploadError } from './media-errors';

export type { MediaBucket } from './mediaPolicy';
export const MAX_AVATAR_BYTES = AVATAR_MAX_BYTES;

/** Upload directly to Backblaze B2 through the Convex upload actions. */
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

export const MAX_UPLOAD_BYTES = POST_MAX_BYTES;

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
  if (!isAllowedMediaType('post-media', type)) {
    return 'Choose a JPG, PNG, WebP, HEIC, HEIF, MP4, MOV or WebM file.';
  }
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
    heic: 'image/heic',
    heif: 'image/heif',
    mp4: 'video/mp4',
    mov: 'video/quicktime',
    webm: 'video/webm',
  };
  return extension ? byExtension[extension] ?? '' : asset.type === 'video' ? 'video/mp4' : '';
}

export function validateAvatarAsset(asset: ImagePickerAsset): string | null {
  const contentType = assetContentType(asset);
  if (!isAllowedMediaType('avatars', contentType)) {
    return 'Choose a JPG, PNG or WebP image.';
  }
  if (asset.fileSize != null && asset.fileSize > MAX_AVATAR_BYTES) {
    return 'Profile pictures must be 5 MB or smaller.';
  }
  return null;
}

/**
 * Read the bytes to send. React Native's fetch cannot serialize a Blob body
 * reliably, so native keeps the ArrayBuffer from `expo-file-system`'s File.
 * Web sends the Blob/File directly.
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
    // Authorized private files come back as `tachireel-private-media:<key>`.
    // Exchange them for the authenticated /media proxy URL, never the raw
    // scheme, and drop references the site URL cannot resolve.
    const url = resolveMediaReference(map?.[id]);
    if (url) result[id] = url;
  }
  return result;
}

/**
 * Normalize any stored media value before it reaches an image/video source.
 * Raw `tachireel-private-media:` references become `/media?storageId=...`;
 * unresolvable references become `null` so a placeholder renders instead of
 * the browser error `net::ERR_UNKNOWN_URL_SCHEME`.
 */
export function resolveMediaReference(url: string | null | undefined): string | null {
  return resolvePrivateMediaReference(url, process.env.EXPO_PUBLIC_API_URL);
}

export function privateMediaUrl(storageId: string): string {
  const siteUrl = process.env.EXPO_PUBLIC_API_URL?.trim().replace(/\/+$/, '');
  if (!siteUrl) {
    throw new Error('Set EXPO_PUBLIC_API_URL to serve protected media through Convex.');
  }
  return `${siteUrl}/media?storageId=${encodeURIComponent(storageId)}`;
}

export function isPrivateMediaUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  // Unresolved private media reference (should be normalized before rendering).
  if (isPrivateMediaReference(url)) return true;
  const siteUrl = process.env.EXPO_PUBLIC_API_URL?.trim().replace(/\/+$/, '');
  if (!siteUrl) return false;
  const marker = `${siteUrl}/media?storageId=`;
  if (!url.startsWith(marker)) return false;
  // //media serves avatars to signed-out viewers; every other object needs the
  // caller's token, so only those are fetched with an Authorization header.
  const raw = url.slice(marker.length).split('&')[0];
  let key = raw;
  try {
    key = decodeURIComponent(raw);
  } catch {
    // A malformed key stays on the private path and fails server-side.
  }
  return !key.startsWith('avatars/');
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

/** Delete uploaded objects. `ids` are B2 object keys (uploads return them). */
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
      // Legacy Convex-storage cleanup for files written before the B2 move.
      const legacy = /^[A-Za-z0-9_-]+$/.test(storageId) ? (storageId as Id<'_storage'>) : null;
      if (legacy) await active.mutation(api.media.deleteLegacyStorage, { storageId: legacy });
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
  throw new Error('Orphan cleanup is not available on the Convex backend yet. Use deleteMedia with object keys.');
}

/** Point the signed-in user's avatar at a verified B2 upload. */
export async function setAvatar(
  client: BackendClient | null,
  storageId: string,
): Promise<{ avatar_url: string }> {
  const active = requireMediaClient(client);
  const profile = await active.mutation(api.profiles.setAvatar, { key: storageId });
  return { avatar_url: profile.avatar_url ?? '' };
}

/**
 * POST a file body to a presigned upload URL with progress + cancellation.
 *
 * `fetch` cannot report request-body progress on React Native, so the actual
 * transfer uses XMLHttpRequest (available in both Hermes and browsers) and
 * falls back to fetch where XHR is unavailable.
 */
/** Backblaze uploads are short-lived; keep the client just under the link TTL. */
export const UPLOAD_TIMEOUT_MS = 120_000;

function uploadResponseError(status: number): MediaUploadError {
  const online = typeof navigator === 'undefined' || navigator.onLine !== false;
  const code = classifyMediaUploadResponse(status, online);
  if (
    status === 0 &&
    code === 'STORAGE_UNREACHABLE' &&
    process.env.NODE_ENV !== 'production'
  ) {
    console.warn(
      '[media] The storage upload failed with status 0 while the browser is online; check the bucket CORS policy and storage endpoint.',
    );
  }
  return new MediaUploadError(code);
}

function postObject(
  url: string,
  body: Blob | ArrayBuffer,
  contentType: string,
  options: UploadOptions = {},
  method: 'POST' | 'PUT' = 'PUT',
  timeoutMs = UPLOAD_TIMEOUT_MS,
  authToken?: string,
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
    const headers: Record<string, string> = { 'content-type': contentType };
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    return fetch(url, {
      method,
      headers,
      body: body as BodyInit,
      signal,
    })
      .then(async (response) => {
        if (!response.ok) throw uploadResponseError(response.status);
        options.onProgress?.(1);
        return await response.text();
      })
      .catch((error: unknown) => {
        if (error instanceof MediaUploadError) throw error;
        if (options.signal?.aborted) throw new UploadCancelledError();
        if (error instanceof Error && error.name === 'TimeoutError') {
          throw new MediaUploadError('UPLOAD_FAILED');
        }
        throw uploadResponseError(0);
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
    if (authToken) xhr.setRequestHeader('Authorization', `Bearer ${authToken}`);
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
        reject(uploadResponseError(xhr.status));
      }
    };
    xhr.onerror = () => {
      cleanup();
      reject(uploadResponseError(xhr.status));
    };
    xhr.ontimeout = () => {
      cleanup();
      reject(new MediaUploadError('UPLOAD_FAILED'));
    };
    xhr.onabort = () => {
      cleanup();
      reject(new UploadCancelledError());
    };

    signal?.addEventListener('abort', onAbort, { once: true });
    xhr.send(body as XMLHttpRequestBodyInit);
  });
}

function bodySize(body: Blob | ArrayBuffer): number {
  return body instanceof ArrayBuffer ? body.byteLength : body.size;
}

function sizeProblem(bucket: MediaBucket): string {
  if (bucket === 'avatars') return 'Profile pictures must be 5 MB or smaller.';
  return `Files must be ${Math.floor(maxBytesForBucket(bucket) / (1024 * 1024))} MB or smaller.`;
}

/**
 * Get a presigned PUT from the Convex action, upload directly to the private
 * B2 bucket, then verify the object with a HEAD before returning its key.
 */
async function uploadB2Body(
  client: BackendClient | null,
  bucket: MediaBucket,
  body: Blob | ArrayBuffer,
  contentType: string,
  options: UploadOptions,
): Promise<{ objectKey: string; contentType: string }> {
  const active = requireMediaClient(client);
  const type = contentType.toLowerCase();
  if (!isAllowedMediaType(bucket, type)) {
    throw new Error('This file type is not supported for that upload.');
  }
  const size = bodySize(body);
  if (size <= 0) throw new Error('That file is empty.');
  if (size > maxBytesForBucket(bucket)) throw new Error(sizeProblem(bucket));
  if (options.signal?.aborted) throw new UploadCancelledError();

  const begin = () => active.action(api.b2.createUpload, { bucket, contentType: type, size });
  let begun = await begin();
  let retriedExpiredUrl = false;
  while (true) {
    const token = await currentToken();
    if (!token) {
      throw new MediaUploadError('NO_AUTH_TOKEN');
    }
    try {
      await postObject(begun.uploadUrl, body, type, options, 'PUT', UPLOAD_TIMEOUT_MS, token);
      break;
    } catch (error) {
      try {
        await active.action(api.b2.deleteUpload, { objectKey: begun.objectKey });
      } catch (cleanupError) {
        throw new AggregateError(
          [error, cleanupError],
          'The failed upload could not be cleaned up.',
        );
      }
      if (
        !retriedExpiredUrl &&
        error instanceof MediaUploadError &&
        error.code === 'UPLOAD_EXPIRED'
      ) {
        retriedExpiredUrl = true;
        begun = await begin();
        continue;
      }
      throw error;
    }
  }

  try {
    const confirmed = await active.action(api.b2.confirmUpload, { uploadId: begun.uploadId });
    return { objectKey: confirmed.objectKey, contentType: confirmed.contentType };
  } catch (error) {
    try {
      await active.action(api.b2.deleteUpload, { objectKey: begun.objectKey });
    } catch (cleanupError) {
      throw new AggregateError(
        [error, cleanupError],
        'The unconfirmed upload could not be cleaned up.',
      );
    }
    throw error;
  }
}

export async function uploadFile(
  client: BackendClient | null,
  _userId: string,
  bucket: MediaBucket = 'post-media',
  _path = '',
  body: Blob | ArrayBuffer,
  contentType: string,
  options: UploadOptions = {},
): Promise<{ path: string; contentType: string }> {
  const uploaded = await uploadB2Body(client, bucket, body, contentType, options);
  return { path: uploaded.objectKey, contentType: uploaded.contentType };
}

export async function uploadAsset(
  client: BackendClient | null,
  _userId: string,
  asset: ImagePickerAsset,
  bucket: MediaBucket = 'post-media',
  options: UploadOptions = {},
): Promise<{ path: string; contentType: string; provider: 'b2' }> {
  const contentType = assetContentType(asset);
  if (!contentType) throw new Error('Could not determine the selected file type.');
  if (bucket === 'avatars') {
    const problem = validateAvatarAsset(asset);
    if (problem) throw new Error(problem);
  }
  const body = await readAssetBody(asset);
  const uploaded = await uploadB2Body(client, bucket, body, contentType, options);
  return { path: uploaded.objectKey, contentType: uploaded.contentType, provider: 'b2' };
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
 * New rows hold a B2 object key (a bare string) or a full avatar URL; old rows
 * may hold a Convex storage id. Local picker URIs are returned as-is too.
 */
export function avatarStorageIdFromStored(value: string | null | undefined): string | null {
  if (!value) return null;
  if (/^[a-z][a-z0-9+.-]*:/i.test(value)) return null;
  return value || null;
}

// Kept for compatibility with the old export surface; the stored value either
// is an object key (handled above) or a direct URL.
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
  // The backend accepts a large batch per query; keep chunks bounded anyway.
  for (let start = 0; start < ids.length; start += 50) {
    const batch = ids.slice(start, start + 50);
    void client
      .query(api.media.getUrl, { storageIds: batch })
      .then((map: Record<string, string | null>) => {
        for (const id of batch) {
          const request = avatarRequests.get(id);
          if (!request) continue;
          avatarRequests.delete(id);
          // Avatars resolve to public URLs, but normalize defensively so a
          // private reference can never reach an image source.
          const url = resolveMediaReference(map?.[id]);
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

/** Resolve an avatar object key on read. Requests are deduplicated and batched. */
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

/**
 * Drop cached media URLs when the session ends so signed/private references do
 * not outlive the signed-in user. Pending avatar lookups resolve to null.
 */
export function clearSignedUrlCache(): void {
  avatarCache.clear();
  if (avatarTimer) {
    clearTimeout(avatarTimer);
    avatarTimer = null;
  }
  avatarQueue = [];
  for (const request of avatarRequests.values()) request.resolve(null);
  avatarRequests.clear();
}

/** Drop a cached avatar URL so the next read resolves it again. */
export function invalidateAvatarUrl(value: string | null | undefined): void {
  const id = avatarStorageIdFromStored(value);
  if (id) avatarCache.delete(id);
}
