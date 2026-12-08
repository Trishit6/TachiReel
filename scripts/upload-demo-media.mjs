#!/usr/bin/env node
/**
 * Uploads demo media through the deployed R2 signing Worker and writes the
 * manifest consumed by scripts/seed-demo.mjs.
 *
 * The seeder only references objects that this script has uploaded and then
 * re-verified with a signed download, so the database never points at missing
 * media. Authorization is the real Worker path: a signed-in account obtains a
 * short-lived presigned PUT for its own `<user-id>/` prefix.
 *
 * Required environment:
 *   EXPO_PUBLIC_NEON_URL       Neon branch URL (same value the app uses)
 *   EXPO_PUBLIC_MEDIA_SIGN_URL Deployed tachireel-media Worker
 *   DEMO_UPLOAD_EMAIL          Operator account e-mail (never a demo account)
 *   DEMO_UPLOAD_PASSWORD       Operator password (server-only; do not commit)
 *
 * Usage:
 *   node scripts/upload-demo-media.mjs --generate
 *   node scripts/upload-demo-media.mjs --dir builds/demo-media/assets
 *   node scripts/upload-demo-media.mjs --dir <assets> --manifest <path>
 *   node scripts/upload-demo-media.mjs --generate --upload
 *
 * Layout of --dir:
 *   posts/    photos and/or short videos for the feed (sorted by name)
 *   reelyx/   vertical videos for Reelyx
 *   posters/  optional posters; a video needs `posters/<stem>.jpg|png`
 *   avatars/  optional <handle>.png for demo profile pictures
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { extname, join, resolve } from 'node:path';
import { deflateSync } from 'node:zlib';

const root = resolve(import.meta.dirname, '..');
const DEFAULT_DIR = resolve(root, 'builds/demo-media/assets');
const DEFAULT_MANIFEST = resolve(root, 'builds/demo-media/manifest.json');

function log(message = '') {
  process.stdout.write(`${message}\n`);
}

function fail(message) {
  process.stderr.write(`\nError: ${message}\n`);
  process.exit(1);
}

function parseArgs(argv) {
  const options = {};
  const flags = new Set();
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token.startsWith('--')) continue;
    const [name, inline] = token.slice(2).split('=');
    if (inline !== undefined) options[name] = inline;
    else if (argv[index + 1] && !argv[index + 1].startsWith('--')) options[name] = argv[(index += 1)];
    else flags.add(name);
  }
  return { options, flags };
}

const CONTENT_TYPES = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
};

function contentTypeFor(path) {
  const type = CONTENT_TYPES[extname(path).toLowerCase()];
  if (!type) fail(`Unsupported media type: ${extname(path) || path}. Use jpg, png, webp, mp4 or mov.`);
  return type;
}

// ---------------------------------------------------------------------------
// Placeholder generation (license-clean, deterministic PNGs)
// ---------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const typeBuffer = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])));
  return Buffer.concat([length, typeBuffer, data, crc]);
}

function renderPng(width, height, pixel) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 2; // truecolour
  const raw = Buffer.alloc((width * 3 + 1) * height);
  let offset = 0;
  for (let y = 0; y < height; y += 1) {
    raw[offset] = 0; // filter: none
    offset += 1;
    for (let x = 0; x < width; x += 1) {
      const [r, g, b] = pixel(x, y);
      raw[offset] = r;
      raw[offset + 1] = g;
      raw[offset + 2] = b;
      offset += 3;
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 6 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const PALETTES = [
  [246, 196, 142], [232, 158, 138], [148, 186, 160], [138, 170, 208],
  [198, 168, 224], [240, 220, 130], [120, 160, 180], [210, 140, 120],
];

function generateImage(width, height, seed) {
  const palette = PALETTES[seed % PALETTES.length];
  const accent = PALETTES[(seed + 3) % PALETTES.length];
  const hash = createHash('sha1').update(String(seed)).digest();
  const cx = width * (0.25 + (hash[0] / 255) * 0.5);
  const cy = height * (0.25 + (hash[1] / 255) * 0.5);
  const radius = Math.min(width, height) * (0.18 + (hash[2] / 255) * 0.22);
  const tilt = hash[3] / 255;
  return renderPng(width, height, (x, y) => {
    const gradient = (x / width) * 0.55 + (y / height) * 0.45;
    const base = [
      Math.round(palette[0] * (0.55 + gradient * 0.45)),
      Math.round(palette[1] * (0.55 + gradient * 0.45)),
      Math.round(palette[2] * (0.6 + gradient * 0.4)),
    ];
    const band = Math.abs(y - (cy + Math.sin((x / width) * Math.PI * 2 + tilt * 6) * height * 0.08));
    if (band < height * 0.02) return accent;
    const distance = Math.hypot(x - cx, y - cy);
    if (distance < radius) {
      const inner = 1 - distance / radius;
      return [
        Math.round(base[0] * (1 - inner) + accent[0] * inner),
        Math.round(base[1] * (1 - inner) + accent[1] * inner),
        Math.round(base[2] * (1 - inner) + accent[2] * inner),
      ];
    }
    return base;
  });
}

function findFfmpeg() {
  if (process.env.FFMPEG_PATH) {
    if (existsSync(process.env.FFMPEG_PATH)) return process.env.FFMPEG_PATH;
    fail(`FFMPEG_PATH points at a missing file: ${process.env.FFMPEG_PATH}`);
  }
  const onPath = spawnSync(process.platform === 'win32' ? 'where.exe' : 'which', ['ffmpeg'], { encoding: 'utf8' });
  const fromPath = onPath.status === 0 ? onPath.stdout.split(/\r?\n/)[0]?.trim() : '';
  if (fromPath && existsSync(fromPath)) return fromPath;
  const wingetRoot = join(process.env.LOCALAPPDATA ?? '', 'Microsoft', 'WinGet', 'Packages');
  if (existsSync(wingetRoot)) {
    for (const entry of readdirSync(wingetRoot)) {
      if (!/ffmpeg/i.test(entry)) continue;
      const found = findFile(join(wingetRoot, entry), 'ffmpeg.exe', 4);
      if (found) return found;
    }
  }
  for (const candidate of ['C:/ffmpeg/bin/ffmpeg.exe', '/usr/bin/ffmpeg', '/usr/local/bin/ffmpeg']) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

function findFile(directory, name, depth) {
  if (depth < 0) return null;
  let entries;
  try {
    entries = readdirSync(directory, { withFileTypes: true });
  } catch {
    return null;
  }
  for (const entry of entries) {
    const full = join(directory, entry.name);
    if (entry.isFile() && entry.name.toLowerCase() === name.toLowerCase()) return full;
    if (entry.isDirectory()) {
      const nested = findFile(full, name, depth - 1);
      if (nested) return nested;
    }
  }
  return null;
}

function hexFor(palette) {
  return `0x${palette.map((value) => value.toString(16).padStart(2, '0')).join('')}`;
}

function encodeClip(ffmpeg, outputPath, seed, seconds) {
  const background = PALETTES[seed % PALETTES.length];
  const accent = PALETTES[(seed + 3) % PALETTES.length];
  const filter =
    `gradients=s=720x1280:c0=${hexFor(background)}:c1=${hexFor(accent)}` +
    `:x0=0:y0=0:x1=720:y1=1280:speed=0.012:duration=${seconds}:rate=30`;
  const result = spawnSync(
    ffmpeg,
    [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'lavfi', '-i', filter,
      '-t', String(seconds),
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '30',
      '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-an',
      outputPath,
    ],
    { encoding: 'utf8' },
  );
  if (result.status !== 0) {
    fail(`ffmpeg failed for ${outputPath}:\n${result.stderr ?? result.stdout ?? 'no output'}`);
  }
}

function generateVideos(targetDir) {
  const ffmpeg = findFfmpeg();
  if (!ffmpeg) {
    log('');
    log('ffmpeg was not found, so the Reelyx video feed will be empty.');
    log('Install it (winget install --id Gyan.FFmpeg) or set FFMPEG_PATH, then re-run --generate.');
    log('You can also drop your own licensed .mp4 files into reelyx/ next to matching posters.');
    return 0;
  }
  mkdirSync(join(targetDir, 'posts'), { recursive: true });
  mkdirSync(join(targetDir, 'reelyx'), { recursive: true });
  let created = 0;

  // Ten feed posts are videos (not just Reelyx clips) so the home feed shows
  // mixed media. Stems are distinct from the photo names to keep posters unique.
  for (let index = 1; index <= 10; index += 1) {
    const name = `v${String(index).padStart(3, '0')}`;
    encodeClip(ffmpeg, join(targetDir, 'posts', `${name}.mp4`), index + 1200, 6 + (index % 5));
    writeFileSync(join(targetDir, 'posters', `${name}.png`), generateImage(608, 1080, index + 1300));
    created += 1;
  }

  for (let index = 1; index <= 30; index += 1) {
    const name = String(index).padStart(3, '0');
    encodeClip(ffmpeg, join(targetDir, 'reelyx', `${name}.mp4`), index, 8 + (index % 12));
    created += 1;
  }
  log(`Generated ${created} license-clean video clips with ffmpeg.`);
  return created;
}

function generateAssets(targetDir) {
  mkdirSync(join(targetDir, 'posts'), { recursive: true });
  mkdirSync(join(targetDir, 'posters'), { recursive: true });
  mkdirSync(join(targetDir, 'avatars'), { recursive: true });
  for (let index = 1; index <= 90; index += 1) {
    const name = String(index).padStart(3, '0');
    writeFileSync(join(targetDir, 'posts', `${name}.png`), generateImage(1080, 1350, index));
    writeFileSync(join(targetDir, 'posters', `${name}.png`), generateImage(608, 1080, index + 500));
  }
  for (let index = 1; index <= 30; index += 1) {
    const name = String(index).padStart(3, '0');
    writeFileSync(join(targetDir, 'posters', `r${name}.png`), generateImage(608, 1080, index + 900));
  }
  const handles = [
    'demo_creator_atlas', 'demo_creator_saffron', 'demo_creator_loom', 'demo_creator_studio',
    'demo_creator_circuit', 'demo_creator_slow', 'demo_creator_balance', 'demo_creator_wander',
  ];
  handles.forEach((handle, index) => {
    writeFileSync(join(targetDir, 'avatars', `${handle}.png`), generateImage(512, 512, index + 77));
  });
  log(`Generated license-clean placeholder images in ${targetDir}`);
  generateVideos(targetDir);
}

// ---------------------------------------------------------------------------
// Worker client
// ---------------------------------------------------------------------------

function readConfig() {
  const neonUrl = process.env.EXPO_PUBLIC_NEON_URL?.trim();
  const mediaUrl = process.env.EXPO_PUBLIC_MEDIA_SIGN_URL?.trim();
  const email = process.env.DEMO_UPLOAD_EMAIL?.trim();
  const password = process.env.DEMO_UPLOAD_PASSWORD;
  const missing = [];
  if (!neonUrl) missing.push('EXPO_PUBLIC_NEON_URL');
  if (!mediaUrl) missing.push('EXPO_PUBLIC_MEDIA_SIGN_URL');
  if (!email) missing.push('DEMO_UPLOAD_EMAIL');
  if (!password) missing.push('DEMO_UPLOAD_PASSWORD');
  if (missing.length > 0) fail(`Missing required environment: ${missing.join(', ')}`);
  for (const [name, value] of [['EXPO_PUBLIC_NEON_URL', neonUrl], ['EXPO_PUBLIC_MEDIA_SIGN_URL', mediaUrl]]) {
    let parsed;
    try {
      parsed = new URL(value);
    } catch {
      fail(`${name} is not a valid URL.`);
    }
    if (parsed.protocol !== 'https:') fail(`${name} must be an https URL for a hosted backend.`);
    if (/localhost|127\.0\.0\.1/.test(parsed.hostname)) fail(`${name} points at localhost. Use the deployed endpoint.`);
  }
  return { neonUrl: neonUrl.replace(/\/$/, ''), mediaUrl: mediaUrl.replace(/\/$/, ''), email, password };
}

function cookieHeader(response) {
  const getSetCookie = response.headers.getSetCookie?.bind(response.headers);
  const raw = getSetCookie ? getSetCookie() : [];
  const pairs = raw.length > 0
    ? raw
    : (response.headers.get('set-cookie') ?? '').split(/,(?=\s*[^;,=\s]+=)/g).filter(Boolean);
  return pairs.map((value) => value.split(';')[0]).filter(Boolean).join('; ');
}

async function signIn({ neonUrl, email, password }) {
  const response = await fetch(`${neonUrl}/auth/sign-in/email`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const text = await response.text();
  if (!response.ok) fail(`Neon Auth sign-in failed (${response.status}). ${text.slice(0, 200)}`);
  const payload = (() => {
    try {
      return JSON.parse(text);
    } catch {
      return {};
    }
  })();
  const userId = payload.user?.id ?? payload.session?.userId;
  if (!userId) fail('Could not read the signed-in user id from the Neon Auth response.');

  // Neon Auth issues a JWT session token; mapBetterAuthSession exposes it as
  // access_token, and the media Worker verifies it against NEON_AUTH_JWKS_URL.
  let token = typeof payload.token === 'string' ? payload.token : '';
  if (!token) {
    const cookie = cookieHeader(response);
    if (!cookie) fail('Neon Auth returned neither a token nor a session cookie.');
    const sessionResponse = await fetch(`${neonUrl}/auth/get-session`, {
      method: 'GET',
      headers: { cookie },
    });
    const sessionPayload = await sessionResponse.json().catch(() => null);
    token = sessionPayload?.session?.token ?? sessionPayload?.token ?? '';
  }
  if (!token) fail('Neon Auth did not return a session token. Check that EXPO_PUBLIC_NEON_URL points at Neon Auth.');
  return { token, userId };
}

function authHeaders(session, extra = {}) {
  return { authorization: `Bearer ${session.token}`, ...extra };
}

async function signUpload(config, session, bucket, path, contentType) {
  const response = await fetch(`${config.mediaUrl}/sign-upload`, {
    method: 'POST',
    headers: authHeaders(session, { 'content-type': 'application/json' }),
    body: JSON.stringify({ bucket, path, contentType }),
  });
  const text = await response.text();
  if (!response.ok) fail(`sign-upload failed for ${path} (${response.status}). ${text.slice(0, 300)}`);
  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    fail(`sign-upload returned invalid JSON for ${path}.`);
  }
  if (!payload.url || !payload.key) fail(`sign-upload did not return url/key for ${path}.`);
  return payload;
}

async function verifyDownload(config, session, bucket, path) {
  const response = await fetch(`${config.mediaUrl}/sign-download`, {
    method: 'POST',
    headers: authHeaders(session, { 'content-type': 'application/json' }),
    body: JSON.stringify({ bucket, paths: [path], expiresIn: 120 }),
  });
  if (!response.ok) return false;
  const payload = await response.json().catch(() => null);
  const url = payload?.urls?.[0]?.url;
  if (!url) return false;
  const head = await fetch(url, { method: 'HEAD' });
  return head.ok;
}

async function uploadFile(config, session, bucket, relativePath, fullPath) {
  const contentType = contentTypeFor(fullPath);
  const bytes = readFileSync(fullPath);
  const path = `${session.userId}/demo/${relativePath}`;
  const signed = await signUpload(config, session, bucket, path, contentType);
  const put = await fetch(signed.url, {
    method: 'PUT',
    headers: { 'content-type': contentType, 'content-length': String(bytes.length) },
    body: bytes,
  });
  if (!put.ok) fail(`R2 upload failed for ${signed.key} (${put.status}). ${(await put.text()).slice(0, 200)}`);
  const verified = await verifyDownload(config, session, bucket, path);
  if (!verified) fail(`Uploaded ${signed.key} but could not read it back through a signed download.`);
  return signed.key;
}

function listFiles(directory) {
  if (!existsSync(directory)) return [];
  return readdirSync(directory)
    .filter((name) => !name.startsWith('.') && statSync(join(directory, name)).isFile())
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
}

function findPoster(postersDir, stem) {
  for (const extension of ['.png', '.jpg', '.jpeg', '.webp']) {
    const candidate = join(postersDir, `${stem}${extension}`);
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

async function main() {
  const { options, flags } = parseArgs(process.argv.slice(2));
  const assetsDir = resolve(options.dir ?? DEFAULT_DIR);
  const manifestPath = resolve(options.manifest ?? DEFAULT_MANIFEST);

  if (flags.has('generate')) {
    generateAssets(assetsDir);
    if (!flags.has('upload')) {
      log('\nSet the environment variables and re-run without --generate to upload,');
      log('or pass --generate --upload to generate and upload in one step.');
      return;
    }
  }
  if (!existsSync(assetsDir)) fail(`Assets directory not found: ${assetsDir}. Run with --generate first.`);

  const config = readConfig();
  log(`Signing in as the operator account…`);
  const session = await signIn(config);
  log(`Signed in (user ${session.userId}). Uploading through ${config.mediaUrl}`);

  const postsDir = join(assetsDir, 'posts');
  const reelyxDir = join(assetsDir, 'reelyx');
  const postersDir = join(assetsDir, 'posters');
  const avatarsDir = join(assetsDir, 'avatars');

  const dataset = (process.env.DEMO_DATASET ?? 'friends_v1').trim();
  const manifest = { version: 1, dataset, generated_at: new Date().toISOString(), posts: [], reelyx: [], avatars: {} };

  for (const name of listFiles(postsDir)) {
    const fullPath = join(postsDir, name);
    const key = await uploadFile(config, session, 'post-media', `posts/${name}`, fullPath);
    const isVideo = ['.mp4', '.mov'].includes(extname(name).toLowerCase());
    let thumbnailKey = null;
    if (isVideo) {
      const poster = findPoster(postersDir, name.replace(/\.[^.]+$/, ''));
      if (!poster) fail(`Video ${name} has no poster in ${postersDir}. Add <stem>.png.`);
      thumbnailKey = await uploadFile(config, session, 'post-media', `posters/${name.replace(/\.[^.]+$/, '')}${extname(poster)}`, poster);
    }
    manifest.posts.push({ media_type: isVideo ? 'video' : 'photo', media_key: key, thumbnail_key: thumbnailKey });
    log(`  uploaded ${name}`);
  }

  for (const name of listFiles(reelyxDir)) {
    const fullPath = join(reelyxDir, name);
    if (!['.mp4', '.mov'].includes(extname(name).toLowerCase())) fail(`reelyx/${name} is not an mp4/mov video.`);
    const stem = name.replace(/\.[^.]+$/, '');
    const poster = findPoster(postersDir, `r${stem}`) ?? findPoster(postersDir, stem);
    if (!poster) fail(`Reelyx video ${name} has no poster. Add posters/${stem}.png or posters/r${stem}.png.`);
    const key = await uploadFile(config, session, 'post-media', `reelyx/${name}`, fullPath);
    const thumbnailKey = await uploadFile(config, session, 'post-media', `posters/${poster.split(/[\\/]/).pop()}`, poster);
    manifest.reelyx.push({ media_key: key, thumbnail_key: thumbnailKey });
    log(`  uploaded ${name}`);
  }

  for (const name of listFiles(avatarsDir)) {
    const handle = name.replace(/\.[^.]+$/, '');
    const key = await uploadFile(config, session, 'avatars', `avatars/${name}`, join(avatarsDir, name));
    manifest.avatars[handle] = key;
    log(`  uploaded avatar ${name}`);
  }

  if (manifest.posts.length === 0) fail('No feed media was uploaded. Add files to posts/.');
  mkdirSync(resolve(manifestPath, '..'), { recursive: true });
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  log('');
  log(`Wrote ${manifestPath}`);
  log(`  ${manifest.posts.length} feed items, ${manifest.reelyx.length} Reelyx videos, ${Object.keys(manifest.avatars).length} avatars`);
  if (manifest.reelyx.length === 0) log('\nNo Reelyx videos were uploaded, so the demo will have an empty video feed.');
  log('\nNext: node scripts/seed-demo.mjs seed');
}

main().catch((error) => {
  process.stderr.write(`\nUpload failed: ${error.stack ?? error.message}\n`);
  process.exitCode = 1;
});
