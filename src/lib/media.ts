import { Platform } from 'react-native';
import type { ImagePickerAsset } from 'expo-image-picker';
import type { Id } from '../../convex/_generated/dataModel';
import { api, backend, isConvexConfigured, type BackendClient } from './convex';

export type MediaBucket = 'avatars' | 'post-media' | 'support-attachments';

/**
 * Media now lives in Convex file storage. The old Cloudflare presign Worker
 * (EXPO_PUBLIC_MEDIA_SIGN_URL) is gone: uploads POST the raw body to a
 * one-shot URL from `api.media.generateUploadUrl`, and reads resolve storage
 * ids through `api.media.getUrl`.
 */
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
  if (asset.fileSize && asset.fileSize > MAX_UPLOAD_BYTES) return 'That file is larger than 50 MB. Choose a smaller one.';
  const type = asset.mimeType ?? '';
  const allowed = type.startsWith('image/') || type.startsWith('video/');
  if (type && !allowed) return 'Choose a photo or video file.';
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
    const url = map?.[id];
    if (url) result[id] = url;
  }
  return result;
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
      try {
        await active.mutation(api.media.deleteStorage, { storageId });
      } catch {
        // Already deleted or not owned by this caller; cleanup is best-effort.
      }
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

/**
 * Admin storage audit. The old media Worker backed this with bucket listing;
 * Convex file storage exposes no listing API to the client, so the audit view
 * needs a dedicated staff-only function on the backend before this can
 * return live numbers. It fails loudly rather than reporting made-up totals.
 */
export async function fetchMediaUsage(_client: BackendClient | null): Promise<MediaUsage> {
  throw new Error('The storage audit is not available on the Convex backend yet.');
}

/**
 * Orphan deletion needs the same bucket listing the audit used. Individual
 * objects can still be removed with `deleteMedia` (storage ids).
 */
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
  return active.mutation(api.media.setAvatar, {
    storageId,
  });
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
    mediaStorageId: args.mediaStorageId,
    thumbnailStorageId: args.thumbnailStorageId ?? undefined,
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
function postObject(
  url: string,
  body: Blob | ArrayBuffer,
  contentType: string,
  options: UploadOptions = {},
): Promise<string> {
  if (options.signal?.aborted) return Promise.reject(new UploadCancelledError());

  if (typeof XMLHttpRequest === 'undefined') {
    return fetch(url, {
      method: 'POST',
      headers: { 'content-type': contentType },
      body: body as BodyInit,
      signal: options.signal,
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

    xhr.open('POST', url);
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
): Promise<{ storageId: string; contentType: string }> {
  const active = requireMediaClient(client);
  const { url, uploadId } = await createUploadUrl(active, bucket, '', contentType);
  const response = await postObject(url, body, contentType, options);
  let storageId: Id<'_storage'>;
  try {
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
    throw new Error('Could not confirm the uploaded file with Convex.', { cause: error });
  }
  try {
    if (options.signal?.aborted) throw new UploadCancelledError();
    await active.mutation(api.media.registerUpload, { uploadId, storageId });
  } catch (error) {
    await active.mutation(api.media.discardUpload, { uploadId, storageId }).catch(() => undefined);
    throw error;
  }
  return { storageId, contentType };
}

export async function uploadFile(
  client: BackendClient | null,
  _userId: string,
  _bucket: MediaBucket = 'post-media',
  _path = '',
  body: Blob | ArrayBuffer,
  contentType: string,
  options: UploadOptions = {},
): Promise<{ path: string; contentType: string }> {
  const uploaded = await uploadBody(client, _bucket, body, contentType, options);
  return { path: uploaded.storageId, contentType: uploaded.contentType };
}

export async function uploadAsset(
  client: BackendClient | null,
  _userId: string,
  asset: ImagePickerAsset,
  _bucket: MediaBucket = 'post-media',
  options: UploadOptions = {},
): Promise<{ path: string; contentType: string }> {
  const contentType = asset.mimeType ?? (asset.type === 'video' ? 'video/mp4' : 'image/jpeg');
  const body = await readAssetBody(asset);
  if (options.signal?.aborted) throw new UploadCancelledError();
  const uploaded = await uploadBody(client, _bucket, body, contentType, options);
  return { path: uploaded.storageId, contentType: uploaded.contentType };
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
  const { avatar_url } = await setAvatar(client, uploaded.path);
  return { avatar_url, storageId: uploaded.path };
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
