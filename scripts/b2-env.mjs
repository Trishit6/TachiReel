import { existsSync, readFileSync } from 'node:fs';

export function loadB2EnvFile(file = '.env.admin') {
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    if (!match) continue;
    const [, key, raw] = match;
    if (process.env[key] !== undefined) continue;
    process.env[key] = raw.replace(/^(['"])(.*)\1$/, '$2');
  }
}

export function configuredB2Buckets(env = process.env) {
  const configured = env.B2_BUCKET_NAMES || env.B2_BUCKET_NAME || 'TachiReel';
  return [...new Set(configured.split(',').map((name) => name.trim()).filter(Boolean))];
}

export function corsOriginsForBucket(bucketName, env = process.env) {
  const specificKey = `B2_CORS_ORIGINS_${bucketName.replace(/[^A-Za-z0-9]/g, '_')}`;
  const val = env[specificKey] || env.B2_CORS_ORIGINS;
  if (!val) return [];
  return val.split(',').map((s) => s.trim()).filter(Boolean);
}
