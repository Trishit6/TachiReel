
function isCancelled(error: unknown): boolean {
  return (
    (error instanceof Error && error.name === 'UploadCancelledError') ||
    (typeof error === 'object' && error !== null && (error as { name?: string }).name === 'UploadCancelledError')
  );
}

/**
 * Friendly, user-facing text for media failures. The backend keeps the real
 * codes; screens show one of these messages and the original error only goes to
 * the development console.
 */
export const MEDIA_ERROR = {
  UNAUTHENTICATED: 'Your session has expired. Sign in again and retry.',
  MEDIA_TYPE_NOT_ALLOWED: 'That file type is not supported here.',
  MEDIA_TOO_LARGE: 'That file is too large for this upload.',
  MEDIA_OBJECT_KEY_INVALID: "We couldn't find that upload. Choose the file again.",
  MEDIA_UPLOAD_NOT_FOUND: "We couldn't find that upload. Choose the file again.",
  MEDIA_UPLOAD_EXPIRED: 'That upload link expired. Choose the file again.',
  MEDIA_TYPE_MISMATCH: "That file doesn't match its declared type. Choose it again.",
  MEDIA_IN_USE: "That file is still in use and can't be deleted.",
  MEDIA_DELETE_FAILED: 'The file could not be removed. Please try again.',
  FORBIDDEN: "You don't have permission to do that.",
  NOT_CONFIGURED: 'Media storage is not configured yet. Please try again later.',
  OFFLINE: 'Check your connection and try again.',
  STORAGE_UNREACHABLE: "We couldn't reach the upload service. Please try again.",
  UPLOAD_FAILED: 'The upload could not be completed. Please try again.',
  NETWORK: "We couldn't reach the upload service. Please try again.",
  REJECTED: 'The upload was rejected. Choose the file and try again.',
  CANCELLED: 'Upload cancelled. Nothing was saved.',
  NO_AUTH_TOKEN: 'Your session has expired. Please sign in again to upload.',
} as const;

export type MediaUploadFailureCode =
  | 'OFFLINE'
  | 'STORAGE_UNREACHABLE'
  | 'UPLOAD_EXPIRED'
  | 'TOO_LARGE'
  | 'UPLOAD_FAILED'
  | 'NO_AUTH_TOKEN';

export class MediaUploadError extends Error {
  readonly code: MediaUploadFailureCode;

  constructor(code: MediaUploadFailureCode) {
    super(code);
    this.name = 'MediaUploadError';
    this.code = code;
  }
}

export function classifyMediaUploadResponse(
  status: number,
  online: boolean,
): MediaUploadFailureCode {
  if (status === 0) return online ? 'STORAGE_UNREACHABLE' : 'OFFLINE';
  if (status === 401 || status === 403) return 'UPLOAD_EXPIRED';
  if (status === 413) return 'TOO_LARGE';
  return 'UPLOAD_FAILED';
}

const CODE_MESSAGES: Record<string, string> = {
  UNAUTHENTICATED: MEDIA_ERROR.UNAUTHENTICATED,
  MEDIA_TYPE_NOT_ALLOWED: MEDIA_ERROR.MEDIA_TYPE_NOT_ALLOWED,
  MEDIA_TOO_LARGE: MEDIA_ERROR.MEDIA_TOO_LARGE,
  MEDIA_OBJECT_KEY_INVALID: MEDIA_ERROR.MEDIA_OBJECT_KEY_INVALID,
  MEDIA_UPLOAD_NOT_FOUND: MEDIA_ERROR.MEDIA_UPLOAD_NOT_FOUND,
  MEDIA_UPLOAD_EXPIRED: MEDIA_ERROR.MEDIA_UPLOAD_EXPIRED,
  MEDIA_TYPE_MISMATCH: MEDIA_ERROR.MEDIA_TYPE_MISMATCH,
  MEDIA_IN_USE: MEDIA_ERROR.MEDIA_IN_USE,
  MEDIA_DELETE_FAILED: MEDIA_ERROR.MEDIA_DELETE_FAILED,
  FORBIDDEN: MEDIA_ERROR.FORBIDDEN,
  OFFLINE: MEDIA_ERROR.OFFLINE,
  STORAGE_UNREACHABLE: MEDIA_ERROR.STORAGE_UNREACHABLE,
  UPLOAD_EXPIRED: MEDIA_ERROR.MEDIA_UPLOAD_EXPIRED,
  TOO_LARGE: MEDIA_ERROR.MEDIA_TOO_LARGE,
  UPLOAD_FAILED: MEDIA_ERROR.UPLOAD_FAILED,
};

function errorCode(error: unknown): string | null {
  if (error instanceof MediaUploadError) return error.code;
  if (error && typeof error === 'object') {
    const data = (error as { data?: unknown }).data;
    if (typeof data === 'string') return data;
    const code = (error as { code?: unknown }).code;
    if (typeof code === 'string' && code in CODE_MESSAGES) return code;
  }
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  for (const code of Object.keys(CODE_MESSAGES)) {
    if (message.includes(code)) return code;
  }
  return null;
}

export function friendlyMediaError(
  error: unknown,
  fallback = 'Could not finish that upload. Please try again.',
): string {
  if (isCancelled(error)) return MEDIA_ERROR.CANCELLED;

  const code = errorCode(error);
  if (code) return CODE_MESSAGES[code];

  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  if (/Backblaze is not configured/i.test(message)) return MEDIA_ERROR.NOT_CONFIGURED;
  if (/Network request failed|Network error|Failed to fetch|timed out/i.test(message)) {
    return MEDIA_ERROR.NETWORK;
  }
  if (/Upload failed \(|rejected|403|401/i.test(message)) return MEDIA_ERROR.REJECTED;

  if (process.env.NODE_ENV !== 'production' && error) {
    console.warn('[media] upload failed:', error);
  }
  return fallback;
}
