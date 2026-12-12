import { configuredB2Buckets, corsOriginsForBucket, loadB2EnvFile } from './b2-env.mjs';

loadB2EnvFile();

const region = process.env.B2_REGION || 'eu-central-003';
if (!/^[a-z0-9-]+$/.test(region)) {
  console.error('B2_REGION must be a region name such as eu-central-003.');
  process.exit(2);
}

const endpoint = (process.env.B2_ENDPOINT || `https://s3.${region}.backblazeb2.com`).replace(/\/+$/, '');
const buckets = configuredB2Buckets();
const testPath = 'avatars/cors-test.jpg';
let failed = false;

async function preflight(bucket, origin, method) {
  const url = `${endpoint}/${encodeURIComponent(bucket)}/${testPath}`;
  const response = await fetch(url, {
    method: 'OPTIONS',
    headers: {
      Origin: origin,
      'Access-Control-Request-Method': method,
      'Access-Control-Request-Headers': 'content-type',
    },
  });
  const allowedOrigin = response.headers.get('access-control-allow-origin');
  const allowedMethods = (response.headers.get('access-control-allow-methods') || '')
    .split(',')
    .map((value) => value.trim().toUpperCase());
  return { response, allowedOrigin, allowedMethods };
}

for (const bucket of buckets) {
  const allowedOrigins = corsOriginsForBucket(bucket);
  // Check that each allowed origin works for this bucket
  for (const origin of allowedOrigins) {
    for (const method of ['PUT', 'GET', 'HEAD']) {
      try {
        const { response, allowedOrigin, allowedMethods } =
          await preflight(bucket, origin, method);
        const ok =
          response.ok &&
          allowedOrigin === origin &&
          allowedMethods.includes(method);
        console.log(
          `${ok ? 'PASS' : 'FAIL'} ${bucket} ${method} ${response.status} ` +
            `allow-origin=${allowedOrigin ?? '(missing)'} ` +
            `allow-methods=${allowedMethods.join(',') || '(missing)'} (origin: ${origin})`,
        );
        if (!ok) failed = true;
      } catch (error) {
        console.error(`FAIL ${bucket} ${method} (origin: ${origin}): ${error instanceof Error ? error.message : 'request failed'}`);
        failed = true;
      }
    }
  }

  // Check that a forbidden origin is rejected
  const forbiddenOrigin = 'https://evil.example';
  try {
    const { response, allowedOrigin } = await preflight(bucket, forbiddenOrigin, 'PUT');
    const ok = allowedOrigin !== forbiddenOrigin;
    console.log(
      `${ok ? 'PASS' : 'FAIL'} ${bucket} evil-origin ${response.status} ` +
        `allow-origin=${allowedOrigin ?? '(missing)'}`,
    );
    if (!ok) failed = true;
  } catch (error) {
    console.error(`FAIL ${bucket} evil-origin: ${error instanceof Error ? error.message : 'request failed'}`);
    failed = true;
  }

  // Check that the OTHER environment's origins are NOT allowed on this bucket
  // (e.g., localhost should be rejected by production bucket)
  const allOrigins = new Set();
  for (const b of buckets) {
    for (const o of corsOriginsForBucket(b)) {
      allOrigins.add(o);
    }
  }
  for (const otherOrigin of allOrigins) {
    if (allowedOrigins.includes(otherOrigin)) continue; // this origin IS allowed, skip
    try {
      const { response, allowedOrigin } = await preflight(bucket, otherOrigin, 'PUT');
      const ok = allowedOrigin !== otherOrigin;
      console.log(
        `${ok ? 'PASS' : 'FAIL'} ${bucket} cross-env-reject ${response.status} ` +
          `allow-origin=${allowedOrigin ?? '(missing)'} (tested: ${otherOrigin})`,
      );
      if (!ok) failed = true;
    } catch (error) {
      console.error(`FAIL ${bucket} cross-env-reject (tested: ${otherOrigin}): ${error instanceof Error ? error.message : 'request failed'}`);
      failed = true;
    }
  }
}

if (buckets.length === 0) {
  console.error('No bucket names are configured in B2_BUCKET_NAMES or B2_BUCKET_NAME.');
  process.exitCode = 2;
} else if (failed) {
  process.exitCode = 1;
}