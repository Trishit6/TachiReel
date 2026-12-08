import { randomUUID } from 'node:crypto';
import type { Context, ErrorHandler, MiddlewareHandler } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { ApiError, errorEnvelope, fail } from './http';

const MAX_BODY_BYTES = 2 * 1024 * 1024;

type Bucket = { count: number; resetAt: number };
const buckets = new Map<string, Bucket>();

function clientIp(c: Context): string {
  const forwarded = c.req.raw.headers.get('x-forwarded-for');
  return forwarded?.split(',')[0]?.trim() ?? c.req.raw.headers.get('x-real-ip') ?? 'unknown';
}

function normalizePath(path: string): string {
  return path
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ':id')
    .replace(/\/\d+(?=\/|$)/g, '/:id');
}

function rateLimitFor(path: string): { limit: number; windowMs: number } {
  if (path.startsWith('/api/auth/sign-in') || path.startsWith('/api/auth/sign-up')) {
    return { limit: 10, windowMs: 60_000 };
  }
  if (path.startsWith('/api/auth/')) return { limit: 30, windowMs: 60_000 };
  if (path.startsWith('/api/admin/')) return { limit: 180, windowMs: 60_000 };
  return { limit: 120, windowMs: 60_000 };
}

export const requestLogger: MiddlewareHandler = async (c, next) => {
  const started = Date.now();
  const requestId = randomUUID();
  c.set('requestId', requestId);
  c.header('x-request-id', requestId);
  await next();
  const path = new URL(c.req.raw.url).pathname;
  console.log(
    JSON.stringify({
      method: c.req.method,
      path,
      status: c.res.status,
      ms: Date.now() - started,
      request_id: requestId,
    }),
  );
};

export const bodyLimit: MiddlewareHandler = async (c, next) => {
  const declared = Number(c.req.raw.headers.get('content-length') ?? '0');
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    throw fail('PAYLOAD_TOO_LARGE', 'Request body is too large.', 413);
  }
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD' && declared === 0) {
    const text = await c.req.raw.clone().text();
    if (Buffer.byteLength(text, 'utf8') > MAX_BODY_BYTES) {
      throw fail('PAYLOAD_TOO_LARGE', 'Request body is too large.', 413);
    }
  }
  await next();
};

export const rateLimiter: MiddlewareHandler = async (c, next) => {
  const path = normalizePath(new URL(c.req.raw.url).pathname);
  const rule = rateLimitFor(path);
  const key = `${clientIp(c)}:${c.req.method}:${path}`;
  const now = Date.now();
  for (const [bucketKey, bucket] of buckets) {
    if (bucket.resetAt <= now) buckets.delete(bucketKey);
  }
  const current = buckets.get(key);
  if (!current || current.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + rule.windowMs });
  } else if (current.count >= rule.limit) {
    c.header('retry-after', Math.ceil((current.resetAt - now) / 1000).toString());
    throw fail('RATE_LIMITED', 'Too many requests. Try again shortly.', 429);
  } else {
    current.count += 1;
  }
  await next();
};

export const onError: ErrorHandler = (error, c) => {
  if (error instanceof ApiError) {
    return c.json(errorEnvelope(error), error.status as ContentfulStatusCode);
  }
  console.error(
    JSON.stringify({
      level: 'error',
      request_id: c.get('requestId') ?? null,
      name: error instanceof Error ? error.name : 'UnknownError',
    }),
  );
  return c.json(errorEnvelope(fail('INTERNAL_ERROR', 'An unexpected error occurred.', 500)), 500);
};
