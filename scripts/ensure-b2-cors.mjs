#!/usr/bin/env node
/**
 * Keep the TachiReel buckets' CORS rules in sync without using the Backblaze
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
 *   B2_ADMIN_KEY_ID, B2_ADMIN_APP_KEY, B2_BUCKET_NAMES
 *   B2_CORS_ORIGINS_TachiReel-key, B2_CORS_ORIGINS_TachiReel
 *   B2_CORS_ORIGINS (fallback for all buckets)
 *   B2_BUCKET_NAME remains a single-bucket fallback.
 * This key can edit bucket settings; never put it in Convex or Vercel.
 */
import { configuredB2Buckets, corsOriginsForBucket, loadB2EnvFile } from './b2-env.mjs';

loadB2EnvFile();

const {
  B2_ADMIN_KEY_ID,
  B2_ADMIN_APP_KEY,
} = process.env;

if (!B2_ADMIN_KEY_ID || !B2_ADMIN_APP_KEY) {
  console.error('Missing B2_ADMIN_KEY_ID / B2_ADMIN_APP_KEY (environment or .env.admin).');
  process.exit(2);
}

const CHECK = process.argv.includes('--check');
const bucketNames = configuredB2Buckets();
if (bucketNames.length === 0) {
  console.error('B2_BUCKET_NAMES did not contain any bucket names.');
  process.exit(2);
}

const API = '/b2api/v4';
const PREFIX = 'tachireel-';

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

const normalize = (rule) =>
  JSON.stringify([
    rule.corsRuleName,
    [...(rule.allowedOrigins ?? [])].sort(),
    [...(rule.allowedOperations ?? [])].sort(),
    [...(rule.allowedHeaders ?? [])].sort(),
    [...(rule.exposeHeaders ?? [])].sort(),
    rule.maxAgeSeconds,
  ]);

let exitCode = 0;
for (const bucketName of bucketNames) {
  const origins = corsOriginsForBucket(bucketName);
  if (origins.length === 0) {
    console.error(`No CORS origins configured for bucket "${bucketName}". Set B2_CORS_ORIGINS_${bucketName.replace(/[^A-Za-z0-9]/g, '_')} or B2_CORS_ORIGINS.`);
    exitCode = 2;
    continue;
  }

  const desired = [
    {
      corsRuleName: `${PREFIX}media`,
      allowedOrigins: origins,
      allowedOperations: [
        's3_put',
        's3_post',
        's3_get',
        's3_head',
        'b2_download_file_by_id',
        'b2_download_file_by_name',
      ],
      allowedHeaders: ['*'],
      exposeHeaders: ['ETag', 'x-amz-request-id'],
      maxAgeSeconds: 86400,
    },
  ];

  let bucket;
  try {
    const { buckets } = await fetch(`${base}${API}/b2_list_buckets`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ accountId: auth.accountId, bucketName }),
    }).then(json);
    bucket = buckets?.find((candidate) => candidate.bucketName === bucketName);
  } catch (error) {
    console.error(
      `Cannot access bucket "${bucketName}". Check the name and grant this admin key listBuckets and writeBuckets for that bucket.`,
    );
    if (process.env.NODE_ENV !== 'production') console.error(error);
    exitCode = 2;
    continue;
  }

  if (!bucket) {
    console.error(
      `Cannot access bucket "${bucketName}". Check the name and grant this admin key listBuckets and writeBuckets for that bucket.`,
    );
    exitCode = 2;
    continue;
  }

  const existing = Array.isArray(bucket.corsRules) ? bucket.corsRules : [];
  const mine = existing.filter((rule) => rule.corsRuleName?.startsWith(PREFIX));
  const inSync =
    mine.length === desired.length &&
    desired.every((wanted) => mine.some((current) => normalize(current) === normalize(wanted)));

  if (inSync) {
    console.log(`B2 CORS is in sync for "${bucketName}" (${origins.join(', ')}).`);
    continue;
  }

  if (CHECK) {
    console.error(`B2 CORS has DRIFTED for "${bucketName}": a tachireel- rule is missing or changed.`);
    console.error('Run "npm run b2:cors" to restore it.');
    if (exitCode === 0) exitCode = 1;
    continue;
  }

  // b2_update_bucket replaces the entire array: keep rules we do not own.
  const corsRules = [
    ...existing.filter((rule) => !rule.corsRuleName?.startsWith(PREFIX)),
    ...desired,
  ];
  await fetch(`${base}${API}/b2_update_bucket`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      accountId: auth.accountId,
      bucketId: bucket.bucketId,
      corsRules,
      ifRevisionIs: bucket.revision,
    }),
  }).then(json);

  console.log(`B2 CORS updated for "${bucketName}" (${origins.join(', ')}).`);
}

process.exitCode = exitCode;