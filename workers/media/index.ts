import { AwsClient } from 'aws4fetch';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { neon } from '@neondatabase/serverless';

interface Env {
  R2_ACCOUNT_ID: string;
  R2_ACCESS_KEY_ID: string;
  R2_SECRET_ACCESS_KEY: string;
  R2_BUCKET: string;
  NEON_AUTH_JWKS_URL: string;
  /** Server-only Postgres connection string used by the admin media audit. */
  DATABASE_URL?: string;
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

function xmlTag(xml: string, tag: string): string {
  const match = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(xml);
  return match ? match[1] : '';
}

function decodeXml(value: string): string {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)));
}

type R2Object = { key: string; size: number; lastModified: string };

async function listObjects(env: Env, bucket: string): Promise<R2Object[]> {
  const client = new AwsClient({
    accessKeyId: env.R2_ACCESS_KEY_ID,
    secretAccessKey: env.R2_SECRET_ACCESS_KEY,
    service: 's3',
    region: 'auto',
  });
  const objects: R2Object[] = [];
  let token: string | undefined;
  let pages = 0;
  do {
    const url = new URL(`https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com/${bucket}`);
    url.searchParams.set('list-type', '2');
    url.searchParams.set('max-keys', '1000');
    if (token) url.searchParams.set('continuation-token', token);
    const signed = await client.sign(url.toString(), { method: 'GET', aws: { signQuery: true } });
    const response = await fetch(signed.url);
    if (!response.ok) throw new Error(`R2 list failed for ${bucket} (${response.status})`);
    const xml = await response.text();
    for (const match of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
      const key = decodeXml(xmlTag(match[1], 'Key'));
      if (!key) continue;
      objects.push({
        key,
        size: Number(xmlTag(match[1], 'Size')) || 0,
        lastModified: xmlTag(match[1], 'LastModified'),
      });
    }
    token = /<IsTruncated>true<\/IsTruncated>/i.test(xml)
      ? decodeXml(xmlTag(xml, 'NextContinuationToken')) || undefined
      : undefined;
    pages += 1;
  } while (token && pages < 50);
  return objects;
}

async function adminHasPermission(env: Env, userId: string, permission: string): Promise<boolean> {
  if (!env.DATABASE_URL) throw new Error('Media audit is not configured. Set DATABASE_URL as a Worker secret.');
  const sql = neon(env.DATABASE_URL);
  const rows = await sql`
    select private.admin_has_permission_for(${userId}::uuid, ${permission}) as allowed
  `;
  return rows[0]?.allowed === true;
}

async function knownMediaKeys(env: Env): Promise<Set<string>> {
  if (!env.DATABASE_URL) throw new Error('Media audit is not configured. Set DATABASE_URL as a Worker secret.');
  const sql = neon(env.DATABASE_URL);
  const rows = await sql`
    select 'avatars' as bucket, avatar_url as path from public.profiles where avatar_url is not null and avatar_url <> ''
    union all
    select 'post-media', media_key from public.posts where media_key is not null and media_key <> ''
    union all
    select 'post-media', thumbnail_key from public.posts where thumbnail_key is not null and thumbnail_key <> ''
    union all
    select 'support-attachments', storage_path from public.support_ticket_attachments
  `;
  const known = new Set<string>();
  for (const row of rows as { bucket: string; path: string }[]) {
    const path = String(row.path).replace(/^\/+/, '');
    known.add(path.startsWith(`${row.bucket}/`) ? path : `${row.bucket}/${path}`);
  }
  return known;
}

async function writeMediaAudit(
  env: Env,
  userId: string,
  action: string,
  changes: Record<string, unknown>,
  throttleSeconds = 0,
): Promise<void> {
  if (!env.DATABASE_URL) return;
  try {
    const sql = neon(env.DATABASE_URL);
    if (throttleSeconds > 0) {
      await sql`
        insert into public.admin_audit_logs (actor_id, actor_role, action, resource, changes)
        select ${userId}::uuid,
               (select coalesce(custom_role, role::text) from public.admin_roles where user_id = ${userId}::uuid and is_active limit 1),
               ${action}, 'media', ${JSON.stringify(changes)}::jsonb
        where not exists (
          select 1 from public.admin_audit_logs
          where actor_id = ${userId}::uuid and action = ${action}
            and created_at > now() - make_interval(secs => ${throttleSeconds})
        )
      `;
    } else {
      await sql`
        insert into public.admin_audit_logs (actor_id, actor_role, action, resource, changes)
        values (
          ${userId}::uuid,
          (select coalesce(custom_role, role::text) from public.admin_roles where user_id = ${userId}::uuid and is_active limit 1),
          ${action}, 'media', ${JSON.stringify(changes)}::jsonb
        )
      `;
    }
  } catch {
    // Auditing must not make the audit itself unavailable; the caller's
    // permission was already checked and the action still completes.
  }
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

    // Admin media audit: R2 usage and orphaned objects. Authorized by the same
    // JWT plus a server-side permission check in Postgres (posts.view).
    if (url.pathname === '/usage') {
      if (!env.DATABASE_URL) {
        return json(env, { error: 'Media audit is not configured. Set DATABASE_URL as a Worker secret.' }, 503);
      }
      try {
        if (!(await adminHasPermission(env, userId, 'posts.view'))) {
          return json(env, { error: 'You do not have permission to view media storage.' }, 403);
        }

        const known = await knownMediaKeys(env);

        const buckets: { bucket: string; objects: number; bytes: number }[] = [];
        const orphans: { bucket: string; path: string; size: number; last_modified: string }[] = [];
        let objectCount = 0;
        let totalBytes = 0;
        let orphanBytes = 0;
        let orphanCount = 0;
        let pendingOrphans = 0;
        const maxOrphans = 500;
        // Do not offer freshly uploaded objects for deletion: an upload can
        // finish before its database row is written, and that object is not
        // truly orphaned yet.
        const orphanGraceMs = 24 * 60 * 60 * 1000;

        for (const bucket of BUCKETS) {
          const listed = await listObjects(env, bucket);
          let bytes = 0;
          for (const object of listed) {
            bytes += object.size;
            if (!known.has(`${bucket}/${object.key}`)) {
              const modified = object.lastModified ? new Date(object.lastModified).getTime() : 0;
              if (!modified || Date.now() - modified < orphanGraceMs) {
                pendingOrphans += 1;
              } else {
                orphanBytes += object.size;
                orphanCount += 1;
                if (orphans.length < maxOrphans) {
                  orphans.push({ bucket, path: object.key, size: object.size, last_modified: object.lastModified });
                }
              }
            }
          }
          objectCount += listed.length;
          totalBytes += bytes;
          buckets.push({ bucket, objects: listed.length, bytes });
        }

        await writeMediaAudit(env, userId, 'media.audit', {
          objects: objectCount,
          bytes: totalBytes,
          orphans: orphanCount,
          orphan_bytes: orphanBytes,
        }, 60);

        return json(env, {
          checked_at: new Date().toISOString(),
          known_objects: known.size,
          totals: { objects: objectCount, bytes: totalBytes },
          buckets,
          orphans: {
            count: orphanCount,
            counted: orphans.length,
            bytes: orphanBytes,
            items: orphans,
            pending: pendingOrphans,
            grace_hours: 24,
            truncated: orphanCount > orphans.length,
          },
        });
      } catch (error) {
        return json(env, { error: error instanceof Error ? error.message : 'Media audit failed.' }, 502);
      }
    }

    // Delete orphaned objects after re-verifying them. The client's list is
    // untrusted: every key is re-checked against the database and referenced
    // objects are skipped, never deleted.
    if (url.pathname === '/delete-orphans') {
      if (!env.DATABASE_URL) {
        return json(env, { error: 'Media audit is not configured. Set DATABASE_URL as a Worker secret.' }, 503);
      }
      const payload = await request.json().catch(() => null) as { keys?: unknown } | null;
      const requested = Array.isArray(payload?.keys) ? payload.keys.slice(0, 100) : [];
      const keys = Array.from(new Set(requested.filter((key): key is string => {
        if (typeof key !== 'string' || key.includes('..') || key.length > 420) return false;
        const bucket = key.split('/')[0];
        return BUCKETS.has(bucket) && key.length > bucket.length + 1;
      })));
      if (!keys.length) return json(env, { error: 'No valid media keys were provided.' }, 400);

      try {
        if (!(await adminHasPermission(env, userId, 'posts.delete'))) {
          return json(env, { error: 'You do not have permission to delete media.' }, 403);
        }
        const known = await knownMediaKeys(env);
        const deletable = keys.filter((key) => !known.has(key));
        const skipped: string[] = keys.filter((key) => known.has(key));
        const deleted: string[] = [];
        const failed: string[] = [];
        const client = new AwsClient({
          accessKeyId: env.R2_ACCESS_KEY_ID,
          secretAccessKey: env.R2_SECRET_ACCESS_KEY,
          service: 's3',
          region: 'auto',
        });
        const graceMs = 24 * 60 * 60 * 1000;
        for (const key of deletable) {
          try {
            const objectUrl = `https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com/${key}`;
            // Re-check age at delete time: never delete an object that may
            // still be an in-flight upload.
            const head = await client.fetch(objectUrl, { method: 'HEAD' });
            if (!head.ok) {
              failed.push(key);
              continue;
            }
            const modified = head.headers.get('last-modified');
            if (!modified || Date.now() - new Date(modified).getTime() < graceMs) {
              skipped.push(key);
              continue;
            }
            const response = await client.fetch(objectUrl, { method: 'DELETE' });
            if (response.ok) deleted.push(key);
            else failed.push(key);
          } catch {
            failed.push(key);
          }
        }

        await writeMediaAudit(env, userId, 'media.orphan_delete', {
          requested: keys.length,
          deleted: deleted.length,
          skipped_referenced: skipped.length,
          failed: failed.length,
          keys: deleted.slice(0, 100),
        });

        return json(env, {
          deleted: deleted.length,
          skipped: skipped.length,
          failed: failed.length,
          deleted_keys: deleted,
          skipped_keys: skipped,
          failed_keys: failed,
        });
      } catch (error) {
        return json(env, { error: error instanceof Error ? error.message : 'Orphan cleanup failed.' }, 502);
      }
    }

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
