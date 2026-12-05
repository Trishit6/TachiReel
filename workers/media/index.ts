import { AwsClient } from 'aws4fetch';
import { createRemoteJWKSet, jwtVerify } from 'jose';

interface Env {
  R2_ACCOUNT_ID: string;
  R2_ACCESS_KEY_ID: string;
  R2_SECRET_ACCESS_KEY: string;
  R2_BUCKET: string;
  NEON_AUTH_JWKS_URL: string;
  APP_ORIGIN?: string;
}

const BUCKETS = new Set(['avatars', 'post-media', 'support-attachments']);
let jwks: ReturnType<typeof createRemoteJWKSet> | null = null;

function headers(env: Env): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': env.APP_ORIGIN || '*',
    'Access-Control-Allow-Headers': 'authorization, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Content-Type': 'application/json',
  };
}

function json(env: Env, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: headers(env) });
}

function safePath(value: unknown): string {
  if (typeof value !== 'string') return '';
  const path = value.replace(/^\/+/, '');
  if (!path || path.includes('..') || path.length > 400) return '';
  return path;
}

async function signedUrl(env: Env, method: 'GET' | 'PUT', key: string, expires: number, contentType?: string): Promise<string> {
  const client = new AwsClient({
    accessKeyId: env.R2_ACCESS_KEY_ID,
    secretAccessKey: env.R2_SECRET_ACCESS_KEY,
    service: 's3',
    region: 'auto',
  });
  const url = new URL(`https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com/${key}`);
  url.searchParams.set('X-Amz-Expires', String(expires));
  const request = await client.sign(url.toString(), {
    method,
    headers: contentType ? { 'content-type': contentType } : undefined,
    aws: { signQuery: true },
  });
  return request.url;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === 'OPTIONS') return new Response('ok', { headers: headers(env) });
    if (request.method !== 'POST') return json(env, { error: 'Method not allowed' }, 405);

    const auth = request.headers.get('Authorization');
    if (!auth?.startsWith('Bearer ')) return json(env, { error: 'Sign in to manage media.' }, 401);

    if (!jwks) jwks = createRemoteJWKSet(new URL(env.NEON_AUTH_JWKS_URL));
    let userId: string;
    try {
      const { payload } = await jwtVerify(auth.slice('Bearer '.length), jwks);
      if (typeof payload.sub !== 'string') throw new Error('Missing subject');
      userId = payload.sub;
    } catch {
      return json(env, { error: 'Your session has expired. Log in again.' }, 401);
    }

    const url = new URL(request.url);
    const body = await request.json().catch(() => null) as
      | { bucket?: unknown; path?: unknown; paths?: unknown; contentType?: unknown; expiresIn?: unknown }
      | null;
    if (!body) return json(env, { error: 'Invalid request body.' }, 400);

    const bucket = typeof body.bucket === 'string' ? body.bucket : '';
    if (!BUCKETS.has(bucket)) return json(env, { error: 'Unknown media bucket.' }, 400);

    if (url.pathname === '/sign-upload') {
      const path = safePath(body.path);
      const contentType = typeof body.contentType === 'string' ? body.contentType : 'application/octet-stream';
      if (!path || !path.startsWith(`${userId}/`)) return json(env, { error: 'Invalid upload path.' }, 400);
      const key = `${bucket}/${path}`;
      const signed = await signedUrl(env, 'PUT', key, 900, contentType);
      return json(env, { url: signed, path, key });
    }

    if (url.pathname === '/sign-download') {
      const paths = Array.isArray(body.paths) ? body.paths.slice(0, 50) : [];
      const expires = Math.min(Math.max(Number(body.expiresIn) || 3600, 60), 604800);
      const urls = [];
      for (const raw of paths) {
        const path = safePath(raw);
        if (!path) continue;
        urls.push({ path, url: await signedUrl(env, 'GET', `${bucket}/${path}`, expires) });
      }
      return json(env, { urls });
    }

    if (url.pathname === '/delete') {
      const paths = Array.isArray(body.paths) ? body.paths.slice(0, 50) : [];
      const keys = paths
        .map(safePath)
        .filter((path) => path && path.startsWith(`${userId}/`))
        .map((path) => `${bucket}/${path}`);
      if (!keys.length) return json(env, { error: 'Invalid delete path.' }, 400);
      // R2 does not support presigned deletes; the Worker owns the delete call.
      const client = new AwsClient({
        accessKeyId: env.R2_ACCESS_KEY_ID,
        secretAccessKey: env.R2_SECRET_ACCESS_KEY,
        service: 's3',
        region: 'auto',
      });
      await Promise.all(keys.map((key) => client.fetch(`https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com/${key}`, { method: 'DELETE' })));
      return json(env, { ok: true });
    }

    return json(env, { error: 'Not found' }, 404);
  },
};
