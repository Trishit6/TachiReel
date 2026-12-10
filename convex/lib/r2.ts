import { AwsClient } from "aws4fetch";

/**
 * Cloudflare R2 object storage (S3-compatible).
 *
 * The app never holds R2 credentials: uploads get a short-lived presigned PUT
 * URL and reads get a presigned GET URL, both generated inside Convex with
 * server-only env vars:
 *   R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET
 * and optionally R2_PUBLIC_BASE_URL for a public custom domain (avatars).
 */

const ACCOUNT_ID = process.env.R2_ACCOUNT_ID ?? "";
const ACCESS_KEY_ID = process.env.R2_ACCESS_KEY_ID ?? "";
const SECRET_ACCESS_KEY = process.env.R2_SECRET_ACCESS_KEY ?? "";
const BUCKET = process.env.R2_BUCKET ?? "";
const PUBLIC_BASE_URL = (process.env.R2_PUBLIC_BASE_URL ?? "").replace(/\/+$/, "");

/** Download links are long-lived: a query result may be cached for a while. */
const GET_TTL_SECONDS = 60 * 60 * 24 * 7;
/** Upload links only need to outlive a slow mobile upload. */
const PUT_TTL_SECONDS = 60 * 60;

export function isR2Configured(): boolean {
  return Boolean(ACCOUNT_ID && ACCESS_KEY_ID && SECRET_ACCESS_KEY && BUCKET);
}

function requireConfigured(): void {
  if (!isR2Configured()) {
    throw new Error(
      "Object storage is not configured. Set R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY and R2_BUCKET on the Convex deployment.",
    );
  }
}

let client: AwsClient | null = null;

function r2(): AwsClient {
  requireConfigured();
  if (!client) {
    client = new AwsClient({
      accessKeyId: ACCESS_KEY_ID,
      secretAccessKey: SECRET_ACCESS_KEY,
      service: "s3",
      region: "auto",
    });
  }
  return client;
}

function encodeKey(key: string): string {
  return key.split("/").map(encodeURIComponent).join("/");
}

/** S3 API endpoint for an object (never exposed to the client). */
export function objectUrl(key: string): string {
  requireConfigured();
  return `https://${ACCOUNT_ID}.r2.cloudflarestorage.com/${BUCKET}/${encodeKey(key)}`;
}

/** Public CDN URL when the bucket has a public domain configured. */
export function publicUrl(key: string): string | null {
  if (!PUBLIC_BASE_URL) return null;
  return `${PUBLIC_BASE_URL}/${encodeKey(key)}`;
}

async function presign(key: string, method: "GET" | "PUT", expiresIn: number, contentType?: string) {
  const url = new URL(objectUrl(key));
  url.searchParams.set("X-Amz-Expires", String(expiresIn));
  const request = new Request(url.toString(), {
    method,
    ...(contentType ? { headers: { "content-type": contentType } } : {}),
  });
  const signed = await r2().sign(request, { aws: { signQuery: true } });
  return signed.url;
}

/** Short-lived presigned PUT URL; the content-type is part of the signature. */
export async function presignPutUrl(key: string, contentType: string): Promise<string> {
  return await presign(key, "PUT", PUT_TTL_SECONDS, contentType);
}

/** Presigned GET URL. Prefers the public domain for avatars when configured. */
export async function presignGetUrl(key: string): Promise<string> {
  return await presign(key, "GET", GET_TTL_SECONDS);
}

/** URL to serve a stored object, or null when storage is not configured. */
export async function mediaUrl(key: string | null | undefined): Promise<string | null> {
  if (!key) return null;
  if (/^[a-z][a-z0-9+.-]*:/i.test(key)) return key; // already an absolute URL
  const pub = publicUrl(key);
  if (pub) return pub;
  if (!isR2Configured()) return null;
  return await presignGetUrl(key);
}

/** Delete one object. Actions only (it performs a network request). */
export async function deleteObject(key: string): Promise<void> {
  const response = await r2().fetch(objectUrl(key), { method: "DELETE" });
  if (!response.ok && response.status !== 404) {
    throw new Error(`R2 delete failed (${response.status}).`);
  }
}

export type ListedObject = { key: string; size: number; lastModified: string };

/** List objects under a prefix (S3 ListObjectsV2). Actions only. */
export async function listObjects(prefix: string, maxKeys = 1000): Promise<ListedObject[]> {
  const url = new URL(`https://${ACCOUNT_ID}.r2.cloudflarestorage.com/${BUCKET}`);
  url.searchParams.set("list-type", "2");
  url.searchParams.set("prefix", prefix);
  url.searchParams.set("max-keys", String(Math.min(maxKeys, 1000)));
  const response = await r2().fetch(url.toString(), { method: "GET" });
  if (!response.ok) throw new Error(`R2 list failed (${response.status}).`);
  const xml = await response.text();
  const objects: ListedObject[] = [];
  for (const match of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
    const body = match[1];
    const key = /<Key>([\s\S]*?)<\/Key>/.exec(body)?.[1];
    if (!key) continue;
    objects.push({
      key: decodeXml(key),
      size: Number(/<Size>(\d+)<\/Size>/.exec(body)?.[1] ?? 0),
      lastModified: /<LastModified>([\s\S]*?)<\/LastModified>/.exec(body)?.[1] ?? "",
    });
  }
  return objects;
}

function decodeXml(value: string): string {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

const MIME_EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/heic": "heic",
  "image/heif": "heif",
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/webm": "webm",
  "application/pdf": "pdf",
  "text/plain": "txt",
};

export function extensionFor(contentType: string): string {
  return MIME_EXTENSIONS[contentType.toLowerCase()] ?? "bin";
}

/** A namespaced object key. The server (not the client) chooses it. */
export function newObjectKey(bucket: string, userId: string, contentType: string): string {
  const unique = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return `${bucket}/${userId}/${unique}.${extensionFor(contentType)}`;
}
