#!/usr/bin/env node
/**
 * Keep the TachiReel bucket's CORS rules in sync without using the Backblaze
 * web UI (its CORS modal can overwrite the s3_put rule presigned uploads need).
 *
 * Usage:
 *   node scripts/ensure-b2-cors.mjs           # apply missing/changed rules
 *   node scripts/ensure-b2-cors.mjs --check   # exit 1 if they drifted
 *
 * b2_update_bucket replaces the whole corsRules array, so only rules whose
 * name starts with `tachireel-` are replaced; any other rules are preserved.
 * lifecycleRules and every other bucket setting are omitted from the request,
 * so Backblaze leaves them untouched.
 *
 * Credentials come from the environment or a gitignored .env.admin file:
 *   B2_ADMIN_KEY_ID, B2_ADMIN_APP_KEY, B2_BUCKET_NAME, B2_CORS_ORIGINS
 * This key can edit bucket settings; never put it in Convex or Vercel.
 */
import { existsSync, readFileSync } from 'node:fs';

function loadEnvFile(file) {
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    if (!match) continue;
    const [, key, raw] = match;
    if (process.env[key] !== undefined) continue;
    process.env[key] = raw.replace(/^(['"])(.*)\1$/, '$2');
  }
}

loadEnvFile('.env.admin');

const {
  B2_ADMIN_KEY_ID,
  B2_ADMIN_APP_KEY,
  B2_BUCKET_NAME = 'TachiReel',
  B2_CORS_ORIGINS = 'https://tachireel.vercel.app',
} = process.env;

if (!B2_ADMIN_KEY_ID || !B2_ADMIN_APP_KEY) {
  console.error('Missing B2_ADMIN_KEY_ID / B2_ADMIN_APP_KEY (environment or .env.admin).');
  process.exit(2);
}

const CHECK = process.argv.includes('--check');
const origins = B2_CORS_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean);
if (origins.length === 0) {
  console.error('B2_CORS_ORIGINS did not contain any origins.');
  process.exit(2);
}

const API = '/b2api/v4';
const PREFIX = 'tachireel-';
const desired = [
  {
    corsRuleName: `${PREFIX}s3`,
    allowedOrigins: origins,
    allowedOperations: ['s3_put', 's3_post', 's3_get', 's3_head'],
    allowedHeaders: ['*'],
    exposeHeaders: ['etag', 'x-amz-request-id'],
    maxAgeSeconds: 3600,
  },
  {
    corsRuleName: `${PREFIX}native-download`,
    allowedOrigins: origins,
    allowedOperations: ['b2_download_file_by_id', 'b2_download_file_by_name'],
    allowedHeaders: ['range'],
    exposeHeaders: ['x-bz-content-sha1'],
    maxAgeSeconds: 3600,
  },
];

async function json(response) {
  if (!response.ok) {
    throw new Error(`${response.status} ${await response.text()}`);
  }
  return response.json();
}

const auth = await fetch(`https://api.backblazeb2.com${API}/b2_authorize_account`, {
  headers: {
    Authorization: `Basic ${Buffer.from(`${B2_ADMIN_KEY_ID}:${B2_ADMIN_APP_KEY}`).toString('base64')}`,
  },
}).then(json);

// v4 nests endpoints under apiInfo; keep the v3 apiUrl fallback for older keys.
const base = auth.apiInfo?.storageApi?.apiUrl ?? auth.apiUrl;
if (!base) throw new Error('B2 authorization response did not include a storage API URL.');

const headers = {
  Authorization: auth.authorizationToken,
  'Content-Type': 'application/json',
};

const { buckets } = await fetch(`${base}${API}/b2_list_buckets`, {
  method: 'POST',
  headers,
  body: JSON.stringify({ accountId: auth.accountId, bucketName: B2_BUCKET_NAME }),
}).then(json);

const bucket = buckets?.find((candidate) => candidate.bucketName === B2_BUCKET_NAME) ?? buckets?.[0];
if (!bucket) {
  console.error('Bucket not found, or this key cannot list it.');
  process.exit(2);
}
if (bucket.bucketName !== B2_BUCKET_NAME) {
  console.error(`Expected bucket "${B2_BUCKET_NAME}" but got "${bucket.bucketName}".`);
  process.exit(2);
}

const normalize = (rule) =>
  JSON.stringify([
    rule.corsRuleName,
    [...(rule.allowedOrigins ?? [])].sort(),
    [...(rule.allowedOperations ?? [])].sort(),
    [...(rule.allowedHeaders ?? [])].sort(),
    [...(rule.exposeHeaders ?? [])].sort(),
    rule.maxAgeSeconds,
  ]);

const existing = Array.isArray(bucket.corsRules) ? bucket.corsRules : [];
const mine = existing.filter((rule) => rule.corsRuleName?.startsWith(PREFIX));
const inSync =
  mine.length === desired.length &&
  desired.every((wanted) => mine.some((current) => normalize(current) === normalize(wanted)));

if (inSync) {
  console.log(`B2 CORS is in sync (${origins.join(', ')}).`);
  process.exit(0);
}

if (CHECK) {
  console.error('B2 CORS has DRIFTED: a tachireel- rule is missing or changed.');
  console.error('Run "npm run b2:cors" to restore it.');
  process.exit(1);
}

// b2_update_bucket replaces the entire array: keep rules we do not own.
const corsRules = [
  ...existing.filter((rule) => !rule.corsRuleName?.startsWith(PREFIX)),
  ...desired,
];
const body = { accountId: auth.accountId, bucketId: bucket.bucketId, corsRules };
if (Number.isInteger(bucket.revision)) body.ifRevisionIs = bucket.revision;

await fetch(`${base}${API}/b2_update_bucket`, {
  method: 'POST',
  headers,
  body: JSON.stringify(body),
}).then(json);

console.log(`B2 CORS updated for ${B2_BUCKET_NAME} (${origins.join(', ')}).`);
