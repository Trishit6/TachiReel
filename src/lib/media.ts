import { Platform } from 'react-native';
import type { ImagePickerAsset } from 'expo-image-picker';
import { neon, type NeonClient } from './neon';

export type MediaBucket = 'avatars' | 'post-media' | 'support-attachments';

const signUrl = process.env.EXPO_PUBLIC_MEDIA_SIGN_URL?.trim().replace(/\/$/, '');
export const isMediaConfigured = Boolean(signUrl);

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
    /** Unreferenced objects still inside the upload grace window. */
    pending?: number;
    grace_hours?: number;
    truncated: boolean;
  };
};

type SignError = { error?: string; message?: string };

function mediaError(payload: unknown, fallback: string): string {
  if (payload && typeof payload === 'object') {
    const value = (payload as SignError).error ?? (payload as SignError).message;
    if (typeof value === 'string' && value) return value;
  }
  return fallback;
}

async function callSigner<T>(path: string, body: unknown): Promise<T> {
  if (!signUrl) throw new Error('Media storage is not configured. Set EXPO_PUBLIC_MEDIA_SIGN_URL.');
  const client = neon;
  if (!client) throw new Error('Connect a Neon project before uploading media.');
  const { data } = await client.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error('You need to sign in to manage media.');
  const response = await fetch(`${signUrl}${path}`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw new Error(mediaError(payload, `Media request failed (${response.status}).`));
  return payload as T;
}

/**
 * Admin-only storage audit. The Worker verifies the session JWT and rechecks the
 * posts.view permission in Postgres before listing the bucket.
 */
export async function fetchMediaUsage(): Promise<MediaUsage> {
  return callSigner<MediaUsage>('/usage', {});
}

export type OrphanDeleteResult = {
  deleted: number;
  skipped: number;
  failed: number;
  deleted_keys: string[];
  skipped_keys: string[];
  failed_keys: string[];
};

/**
 * Ask the Worker to delete orphan candidates. The Worker rechecks posts.delete
 * and re-verifies every key against the database; referenced objects are
 * skipped even if the client sends them.
 */
export async function deleteOrphanedMedia(keys: string[]): Promise<OrphanDeleteResult> {
  return callSigner<OrphanDeleteResult>('/delete-orphans', { keys });
}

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

export async function createUploadUrl(
  bucket: MediaBucket,
  path: string,
  contentType: string,
): Promise<{ url: string; path: string; key: string }> {
  return callSigner('/sign-upload', { bucket, path, contentType });
}

export async function createSignedUrls(
  bucket: MediaBucket,
  paths: (string | null | undefined)[],
  expiresIn = 3600,
): Promise<Record<string, string>> {
  const unique = [...new Set(paths.filter((path): path is string => Boolean(path)))];
  if (unique.length === 0) return {};
  const { urls } = await callSigner<{ urls: { path: string; url: string }[] }>('/sign-download', {
    bucket,
    paths: unique,
    expiresIn,
  });
  const result: Record<string, string> = {};
  for (const item of urls ?? []) {
    if (item.path && item.url) result[item.path] = item.url;
  }
  return result;
}

export async function createSignedUrl(
  bucket: MediaBucket,
  path: string,
  expiresIn = 3600,
): Promise<string> {
  const urls = await createSignedUrls(bucket, [path], expiresIn);
  const url = urls[path];
  if (!url) throw new Error('Could not create a media link.');
  return url;
}

export async function deleteMedia(bucket: MediaBucket, paths: string[]): Promise<void> {
  const unique = paths.filter(Boolean);
  if (unique.length === 0) return;
  await callSigner('/delete', { bucket, paths: unique });
}

/**
 * PUT a presigned object with progress + cancellation.
 *
 * `fetch` cannot report request-body progress on React Native, so the actual
 * transfer uses XMLHttpRequest (available in both Hermes and browsers) and
 * falls back to fetch where XHR is unavailable.
 */
function putObject(
  url: string,
  body: Blob | ArrayBuffer,
  contentType: string,
  options: UploadOptions = {},
): Promise<void> {
  if (options.signal?.aborted) return Promise.reject(new UploadCancelledError());

  if (typeof XMLHttpRequest === 'undefined') {
    return fetch(url, {
      method: 'PUT',
      headers: { 'content-type': contentType },
      body: body as BodyInit,
      signal: options.signal,
    }).then((response) => {
      if (!response.ok) throw new Error(`Upload failed (${response.status}).`);
      options.onProgress?.(1);
    });
  }

  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const signal = options.signal;

    const cleanup = () => {
      signal?.removeEventListener('abort', onAbort);
    };
    const onAbort = () => xhr.abort();

    xhr.open('PUT', url);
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
        resolve();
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

export async function uploadFile(
  userId: string,
  bucket: MediaBucket,
  path: string,
  body: Blob | ArrayBuffer,
  contentType: string,
  options: UploadOptions = {},
): Promise<{ path: string; contentType: string }> {
  const { url } = await createUploadUrl(bucket, path, contentType);
  await putObject(url, body, contentType, options);
  return { path, contentType };
}

export async function uploadAsset(
  _client: NeonClient,
  userId: string,
  asset: ImagePickerAsset,
  bucket: MediaBucket = 'post-media',
  options: UploadOptions = {},
): Promise<{ path: string; contentType: string }> {
  const contentType = asset.mimeType ?? (asset.type === 'video' ? 'video/mp4' : 'image/jpeg');
  const path = `${userId}/${Date.now()}-${Math.random().toString(36).slice(2, 10)}.${fileExtension(asset)}`;
  const { url } = await createUploadUrl(bucket, path, contentType);
  const body = await readAssetBody(asset);
  if (options.signal?.aborted) throw new UploadCancelledError();
  await putObject(url, body, contentType, options);
  return { path, contentType };
}

const AVATAR_URL_TTL_SECONDS = 60 * 60;
const AVATAR_CACHE_MS = (AVATAR_URL_TTL_SECONDS - 5 * 60) * 1000;

/**
 * Resolve the object path stored for an avatar.
 *
 * New rows hold the bare storage path. Rows written before the switch hold a full
 * signed URL; extract the key after `/avatars/` so it can be signed again.
 * External URLs (demo/legacy profile images) and local picker URIs return null.
 */
export function avatarPathFromStored(value: string | null | undefined): string | null {
  if (!value) return null;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(value)) return value.replace(/^\/+/, '').split('?')[0] || null;
  if (!/^https?:\/\//i.test(value)) return null;
  try {
    const url = new URL(value);
    const marker = '/avatars/';
    const index = url.pathname.indexOf(marker);
    if (index < 0) return null;
    return decodeURIComponent(url.pathname.slice(index + marker.length)) || null;
  } catch {
    return null;
  }
}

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
  const paths = avatarQueue;
  avatarQueue = [];
  // The signer accepts at most 50 paths per request.
  for (let start = 0; start < paths.length; start += 50) {
    const batch = paths.slice(start, start + 50);
    void createSignedUrls('avatars', batch, AVATAR_URL_TTL_SECONDS)
      .then((urls) => {
        for (const path of batch) {
          const request = avatarRequests.get(path);
          if (!request) continue;
          avatarRequests.delete(path);
          const url = urls[path];
          if (url) {
            avatarCache.set(path, { url, expiresAt: Date.now() + AVATAR_CACHE_MS });
            request.resolve(url);
          } else {
            request.resolve(null);
          }
        }
      })
      .catch((error) => {
        for (const path of batch) {
          const request = avatarRequests.get(path);
          if (!request) continue;
          avatarRequests.delete(path);
          request.reject(error);
        }
      });
  }
}

/** Sign an avatar path on read. Requests are deduplicated and batched. */
export function resolveAvatarUrl(value: string | null | undefined): Promise<string | null> {
  if (!value) return Promise.resolve(null);
  const path = avatarPathFromStored(value);
  if (!path) return Promise.resolve(value);

  const cached = avatarCache.get(path);
  if (cached && cached.expiresAt > Date.now()) return Promise.resolve(cached.url);
  if (cached) avatarCache.delete(path);

  const existing = avatarRequests.get(path);
  if (existing) return existing.promise;

  let resolveRequest!: (url: string | null) => void;
  let rejectRequest!: (error: unknown) => void;
  const promise = new Promise<string | null>((resolve, reject) => {
    resolveRequest = resolve;
    rejectRequest = reject;
  });
  avatarRequests.set(path, { promise, resolve: resolveRequest, reject: rejectRequest });
  avatarQueue.push(path);
  if (!avatarTimer) avatarTimer = setTimeout(flushAvatarQueue, 16);
  return promise;
}

/** Drop a cached signed avatar URL so the next read signs it again. */
export function invalidateAvatarUrl(value: string | null | undefined): void {
  const path = avatarPathFromStored(value);
  if (path) avatarCache.delete(path);
}
