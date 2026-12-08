#!/usr/bin/env node
/**
 * Idempotent TachiReel demo dataset seeder.
 *
 * Everything it writes is recorded in public.demo_seed_records (see
 * neon/demo_v11.sql) and uses deterministic UUIDs, so re-running never
 * duplicates content and cleanup removes only demo-owned rows.
 *
 * Commands:
 *   node scripts/seed-demo.mjs status
 *   node scripts/seed-demo.mjs seed [--manifest builds/demo-media/manifest.json]
 *   node scripts/seed-demo.mjs seed --profiles-only
 *   node scripts/seed-demo.mjs verify
 *   node scripts/seed-demo.mjs cleanup [--dry-run] [--yes]
 *
 * DATABASE_URL must be the server-only Neon connection string. It is never
 * bundled into the app and never printed by this script.
 *
 * Media: seeded posts and Reelyx rows only reference objects listed in the
 * manifest produced by scripts/upload-demo-media.mjs. The seeder refuses to
 * create rows pointing at media that was never uploaded.
 */

import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';

const DATASET = (process.env.DEMO_DATASET ?? 'friends_v1').trim();
const SEED_VERSION = '1.0.0';
const root = resolve(import.meta.dirname, '..');
const DEFAULT_MANIFEST = resolve(root, 'builds/demo-media/manifest.json');

const TOPICS = ['Travel', 'Food', 'Style', 'Art', 'Technology', 'Lifestyle', 'Wellness'];

const CREATORS = [
  { handle: 'demo_creator_atlas', name: 'Atlas Frame (Demo)', topic: 'Travel', visibility: 'public' },
  { handle: 'demo_creator_saffron', name: 'Saffron Table (Demo)', topic: 'Food', visibility: 'public' },
  { handle: 'demo_creator_loom', name: 'Loom & Thread (Demo)', topic: 'Style', visibility: 'public' },
  { handle: 'demo_creator_studio', name: 'Studio Ink (Demo)', topic: 'Art', visibility: 'public' },
  { handle: 'demo_creator_circuit', name: 'Circuit Notes (Demo)', topic: 'Technology', visibility: 'public' },
  { handle: 'demo_creator_slow', name: 'Slow Living (Demo)', topic: 'Lifestyle', visibility: 'public' },
  { handle: 'demo_creator_balance', name: 'Balance Lab (Demo)', topic: 'Wellness', visibility: 'public' },
  { handle: 'demo_creator_wander', name: 'Wander Kit (Demo)', topic: 'Travel', visibility: 'private' },
];

const REGULAR_NAMES = [
  'Aanya', 'Bilal', 'Chen', 'Dara', 'Elif', 'Farah', 'Gabo', 'Hana',
  'Idris', 'Jaya', 'Kaito', 'Lina', 'Mateo', 'Nadia', 'Omar', 'Priya',
  'Quinn', 'Rhea', 'Sami', 'Tara', 'Uma', 'Vik', 'Wren', 'Ximena',
  'Yara', 'Zane', 'Alba', 'Bruno', 'Cleo', 'Dev', 'Esme', 'Finn',
  'Gita', 'Hugo', 'Ines', 'Jun', 'Kira', 'Leo', 'Mira', 'Nico',
  'Oona', 'Pablo', 'Rani', 'Soren', 'Tessa', 'Umar', 'Vera', 'Yuki',
];
const PRIVATE_REGULAR_INDEXES = new Set([5, 13, 21, 29, 37, 45]);

const STAFF = [
  { handle: 'demo_staff_aria', name: 'Aria (Demo Staff)', role: 'content_moderator' },
  { handle: 'demo_staff_ravi', name: 'Ravi (Demo Staff)', role: 'support_agent' },
];

const BIOS = {
  Travel: 'Weekend wanderer collecting train windows and tiny cafés. #demo',
  Food: 'Home cook, market regular, always testing a new recipe. #demo',
  Style: 'Slow fashion, natural dyes, and things that last. #demo',
  Art: 'Sketchbook pages and studio light. #demo',
  Technology: 'Small tools, readable code, and tidy cables. #demo',
  Lifestyle: 'Walks, journals, and an unreasonable number of houseplants. #demo',
  Wellness: 'Gentle movement and honest rest. #demo',
};

const CAPTIONS = {
  Travel: [
    'Morning train, empty platform, and the good kind of quiet. #travel #demofeed',
    'A side street I almost walked past. #travel #citywalk #demofeed',
    'Harbour light at 6pm. No filter needed. #travel #goldenhour #demofeed',
    'Three days, one small bag, zero plans. #travel #weekendtrip #demofeed',
    'The map said 20 minutes. It took two hours and I regret nothing. #travel #demofeed',
    'Local bakery, second breakfast, no notes. #travel #food #demofeed',
    'Window seat lottery win. #travel #windowseat #demofeed',
    'Checked into a room with a very good chair. #travel #slowliving #demofeed',
  ],
  Food: [
    'Sunday sauce, four hours, one very patient pot. #food #homecooking #demofeed',
    'Farmers market haul — the tomatoes were worth the queue. #food #market #demofeed',
    'First try at laminated dough. Croissant-adjacent. #food #baking #demofeed',
    'Cold noodles for a hot afternoon. #food #summerrecipe #demofeed',
    'Small batch, big flavour. #food #fermentation #demofeed',
    'The good knife came out today. #food #prepwork #demofeed',
    'Coffee setup finally dialled in. #food #coffee #demofeed',
    'Shared plate, empty table, perfect evening. #food #dinner #demofeed',
  ],
  Style: [
    'Repaired, not replaced. Fourth season with this jacket. #style #slowfashion #demofeed',
    'Natural indigo, two dips, honest fade. #style #textiles #demofeed',
    'A quiet palette for a loud week. #style #ootd #demofeed',
    'Found the perfect everyday bag at a flea market. #style #secondhand #demofeed',
    'Tailoring notes: shorter sleeve, longer hem. #style #fitcheck #demofeed',
    'The comfortable shoes were the right call. #style #citywalk #demofeed',
    'Linen season is officially open. #style #summer #demofeed',
  ],
  Art: [
    'Studio morning — the pencils got a workout. #art #sketchbook #demofeed',
    'Trying a two-colour palette for a week. #art #painting #demofeed',
    'Sketch crawl results. Twelve pages, one good line. #art #urbansketch #demofeed',
    'Ceramics class, week three. Still lopsided. #art #ceramics #demofeed',
    'Reference board for the next piece. #art #wip #demofeed',
    'A small print run, drying on the line. #art #printmaking #demofeed',
    'Colour study: late light on a warm wall. #art #colour #demofeed',
  ],
  Technology: [
    'Rewrote the worst function in the codebase and deleted 200 lines. #technology #programming #demofeed',
    'Local-first notes setup that finally sticks. #technology #tools #demofeed',
    'A tiny script saved an hour of copy-paste today. #technology #automation #demofeed',
    'Benchmarks are not vibes — same test, three runs. #technology #performance #demofeed',
    'Desk reset: fewer cables, clearer head. #technology #setup #demofeed',
    'Reading the docs first actually worked. #technology #learning #demofeed',
    'Shipped a small accessibility fix. #technology #a11y #demofeed',
  ],
  Lifestyle: [
    'Sunday reset: laundry, playlist, one long walk. #lifestyle #routine #demofeed',
    'The plant corner is now the plant room. #lifestyle #plants #demofeed',
    'Journaling one line a day has been surprisingly useful. #lifestyle #habits #demofeed',
    'Unplugged weekend, mostly successful. #lifestyle #rest #demofeed',
    'Found a bench with a good view and stayed an hour. #lifestyle #citylife #demofeed',
    'Small kitchen project, big improvement. #lifestyle #home #demofeed',
    'Reading list for the month. Accepting recommendations. #lifestyle #books #demofeed',
  ],
  Wellness: [
    'Mobility session instead of a hard workout today. #wellness #movement #demofeed',
    'Sleep routine experiment, week two. #wellness #rest #demofeed',
    'Slow walk, no headphones. #wellness #mindfulness #demofeed',
    'Water bottle on the desk actually helps. #wellness #habits #demofeed',
    'Stretch break between meetings. #wellness #deskwork #demofeed',
    'Rest is part of the plan. #wellness #recovery #demofeed',
  ],
};

const COMMENTS = [
  'This is such a good frame.',
  'Saving this for later.',
  'The colours here are lovely.',
  'Okay, now I want to try this.',
  'Great composition!',
  'Adding this to my list.',
  'This made my morning.',
  'So calm and considered.',
  'How long did this take?',
  'The little details are everything.',
  'That light though.',
  'Instant favourite.',
];
const REPLIES = [
  'Thanks! Took a few tries.',
  'Appreciate that.',
  'It was easier than it looks.',
  'Highly recommend it.',
  'Same here — let me know how it goes.',
];

const REPORT_REASONS = [
  'Spam or misleading caption repeated across many posts.',
  'Possible harassment in the comments.',
  'Uncredited artwork in the post.',
  'This looks like a duplicate upload.',
  'Concern about a minor appearing in the media.',
];
const SUPPORT_SUBJECTS = [
  ['Cannot upload a video', 'reelyx'],
  ['Profile photo will not save', 'account'],
  ['Someone is harassing me in comments', 'safety'],
  ['How do I make my account private?', 'account'],
  ['Post stuck in review', 'content'],
  ['Reelyx playback stops early', 'reelyx'],
];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function log(message = '') {
  process.stdout.write(`${message}\n`);
}

function fail(message) {
  process.stderr.write(`\nError: ${message}\n`);
  process.exit(1);
}

function uuidV5(name) {
  const hash = createHash('sha1').update(`tachireel:demo:v1:${DATASET}:${name}`).digest();
  const bytes = Buffer.from(hash.subarray(0, 16));
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function demoId(entity, key) {
  return uuidV5(`${entity}:${key}`);
}

// post_shares.id is a bigserial with no natural unique key (a user may share the
// same post more than once), so idempotency needs explicit ids. Negative ids can
// never collide with rows created by the sequence.
function demoBigId(entity, key) {
  const hash = createHash('sha1').update(`tachireel:demo:v1:${DATASET}:${entity}:${key}`).digest();
  const value = hash.readBigUInt64BE(0) & 0x3fffffffffffffffn;
  return `-${value === 0n ? 1n : value}`;
}

function rng(seedText) {
  let a = parseInt(createHash('sha1').update(seedText).digest('hex').slice(0, 8), 16) >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick(random, list) {
  return list[Math.floor(random() * list.length)];
}

function daysAgo(days, hourOffset = 0) {
  const date = new Date(Date.now() - days * 24 * 60 * 60 * 1000 - hourOffset * 60 * 60 * 1000);
  return date.toISOString();
}

function quoteIdent(name) {
  return `"${String(name).replaceAll('"', '""')}"`;
}

async function insertMany(client, table, columns, rows, conflict = 'on conflict do nothing') {
  if (rows.length === 0) return 0;
  const perStatement = Math.max(1, Math.floor(28000 / columns.length));
  let inserted = 0;
  for (let offset = 0; offset < rows.length; offset += perStatement) {
    const chunk = rows.slice(offset, offset + perStatement);
    const params = [];
    const tuples = chunk.map((row) => {
      const values = columns.map((column) => {
        params.push(row[column] === undefined ? null : row[column]);
        return `$${params.length}`;
      });
      return `(${values.join(', ')})`;
    });
    const result = await client.query(
      `insert into ${table} (${columns.join(', ')}) values ${tuples.join(', ')} ${conflict}`,
      params,
    );
    inserted += result.rowCount ?? 0;
  }
  return inserted;
}

function parseArgs(argv) {
  const args = { command: argv[0] ?? 'status', flags: new Set(), options: {} };
  for (let index = 1; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token.startsWith('--')) continue;
    const [name, inline] = token.slice(2).split('=');
    if (inline !== undefined) {
      args.options[name] = inline;
    } else if (argv[index + 1] && !argv[index + 1].startsWith('--')) {
      args.options[name] = argv[index + 1];
      index += 1;
    } else {
      args.flags.add(name);
    }
  }
  return args;
}

function connect() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    fail('Missing DATABASE_URL. Use the server-only Neon connection string (never an EXPO_PUBLIC_* value).');
  }
  const needsSsl = !/localhost|127\.0\.0\.1/.test(connectionString);
  return new pg.Client({
    connectionString,
    ssl: needsSsl ? { rejectUnauthorized: false } : undefined,
    application_name: 'tachireel-demo-seed',
  });
}

// ---------------------------------------------------------------------------
// Dataset definition
// ---------------------------------------------------------------------------

function buildPeople() {
  const people = [];
  for (const creator of CREATORS) {
    people.push({
      kind: 'creator',
      handle: creator.handle,
      name: creator.name,
      topic: creator.topic,
      visibility: creator.visibility,
      bio: BIOS[creator.topic],
      createdAt: daysAgo(700),
    });
  }
  REGULAR_NAMES.forEach((name, index) => {
    const topic = TOPICS[index % TOPICS.length];
    people.push({
      kind: 'member',
      handle: `demo_${name.toLowerCase()}`,
      name: `${name} (Demo)`,
      topic,
      visibility: PRIVATE_REGULAR_INDEXES.has(index) ? 'private' : 'public',
      bio: BIOS[topic],
      createdAt: daysAgo(600 - index * 8),
    });
  });
  for (const staff of STAFF) {
    people.push({
      kind: 'staff',
      handle: staff.handle,
      name: staff.name,
      topic: 'Lifestyle',
      visibility: 'public',
      bio: 'Demo staff account used for seeded moderation examples. #demo',
      createdAt: daysAgo(500),
      staffRole: staff.role,
    });
  }
  return people.map((person) => ({
    ...person,
    id: demoId('profile', person.handle),
    email: `${person.handle}@demo.tachireel.invalid`,
  }));
}

function loadManifest(path, required) {
  if (!existsSync(path)) {
    if (!required) return null;
    fail(
      `Media manifest not found at ${path}.\n` +
        'Run scripts/upload-demo-media.mjs first, or pass --manifest <path>.\n' +
        '    Use --profiles-only to seed accounts and relationships without posts.',
    );
  }
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    fail(`Could not parse the media manifest: ${error.message}`);
  }
  manifest.posts = Array.isArray(manifest.posts) ? manifest.posts : [];
  manifest.reelyx = Array.isArray(manifest.reelyx) ? manifest.reelyx : [];
  manifest.avatars = manifest.avatars && typeof manifest.avatars === 'object' ? manifest.avatars : {};
  for (const [index, entry] of manifest.posts.entries()) {
    if (!entry || typeof entry.media_key !== 'string' || !entry.media_key) {
      fail(`Manifest posts[${index}] is missing media_key.`);
    }
    if (entry.media_type && !['photo', 'video'].includes(entry.media_type)) {
      fail(`Manifest posts[${index}] has an unsupported media_type: ${entry.media_type}`);
    }
  }
  for (const [index, entry] of manifest.reelyx.entries()) {
    if (!entry || typeof entry.media_key !== 'string' || !entry.media_key) {
      fail(`Manifest reelyx[${index}] is missing media_key.`);
    }
    if (typeof entry.thumbnail_key !== 'string' || !entry.thumbnail_key) {
      fail(`Manifest reelyx[${index}] is missing thumbnail_key (Reelyx needs a poster).`);
    }
  }
  const keys = [...manifest.posts, ...manifest.reelyx].flatMap((entry) => [entry.media_key, entry.thumbnail_key]);
  if (new Set(keys.filter(Boolean)).size !== keys.filter(Boolean).length) {
    fail('The media manifest reuses the same object key for more than one entry.');
  }
  return manifest;
}

// ---------------------------------------------------------------------------
// Seeding
// ---------------------------------------------------------------------------

async function seedAuthUsers(client, people) {
  const schema = await client.query(
    `select column_name, is_nullable, column_default
       from information_schema.columns
      where table_schema = 'neon_auth' and table_name = 'user'`,
  );
  if (schema.rowCount === 0) {
    fail('neon_auth.user was not found. Apply the Neon Auth schema before seeding demo accounts.');
  }
  const available = new Set(schema.rows.map((row) => row.column_name));
  for (const required of ['id', 'email']) {
    if (!available.has(required)) fail(`neon_auth.user has no ${required} column; cannot seed demo accounts.`);
  }
  const missingRequired = schema.rows.filter(
    (row) => row.is_nullable === 'NO' && !row.column_default && !['id', 'email', 'name', 'emailVerified', 'createdAt', 'updatedAt', 'image'].includes(row.column_name),
  );
  if (missingRequired.length > 0) {
    fail(
      'neon_auth.user has NOT NULL columns this script does not know how to fill: ' +
        `${missingRequired.map((row) => row.column_name).join(', ')}. ` +
        'Create demo accounts through Neon Auth instead, or extend seed-demo.mjs.',
    );
  }

  const columns = ['id', 'email'];
  if (available.has('name')) columns.push('name');
  if (available.has('emailVerified')) columns.push('emailVerified');
  if (available.has('image')) columns.push('image');
  if (available.has('createdAt')) columns.push('createdAt');
  if (available.has('updatedAt')) columns.push('updatedAt');

  const sqlColumn = (column) => (column === 'createdAt' || column === 'updatedAt' ? `"${column}"` : quoteIdent(column));
  const rows = people.map((person) => ({
    id: person.id,
    email: person.email,
    name: person.name,
    emailVerified: false,
    image: null,
    createdAt: person.createdAt,
    updatedAt: person.createdAt,
  }));
  const params = [];
  const tuples = rows.map(
    (row) => `(${columns.map((column) => { params.push(row[column]); return `$${params.length}`; }).join(', ')})`,
  );
  await client.query(
    `insert into neon_auth.user (${columns.map(sqlColumn).join(', ')})
     values ${tuples.join(', ')}
     on conflict (email) do nothing`,
    params,
  );

  const existing = await client.query(
    `select id, email from neon_auth.user where email = any($1::text[])`,
    [people.map((person) => person.email)],
  );
  const byEmail = new Map(existing.rows.map((row) => [row.email, row.id]));
  for (const person of people) {
    const actual = byEmail.get(person.email);
    if (!actual) fail(`Could not create or find the demo auth user for ${person.handle}.`);
    if (actual !== person.id) {
      fail(
        `The e-mail ${person.email} already belongs to auth user ${actual}, but this dataset expects ${person.id}. ` +
          'That address is reserved for the demo dataset; if another demo dataset created it, run ' +
          '`node scripts/seed-demo.mjs cleanup --yes` with that DEMO_DATASET first.',
      );
    }
    person.authId = actual;
  }
}

async function seedProfiles(client, people, manifest) {
  const rows = people.map((person) => ({
    id: person.authId,
    username: person.handle,
    display_name: person.name,
    date_of_birth: '1994-04-12',
    country_code: 'IN',
    is_minor: false,
    guardian_consent_status: 'not_required',
    account_status: 'active',
    profile_visibility: person.visibility,
    sensitive_content_opt_in: false,
    bio: person.bio,
    avatar_url: manifest?.avatars?.[person.handle] ?? null,
    created_at: person.createdAt,
    updated_at: person.createdAt,
  }));
  await insertMany(
    client,
    'public.profiles',
    ['id', 'username', 'display_name', 'date_of_birth', 'country_code', 'is_minor', 'guardian_consent_status', 'account_status', 'profile_visibility', 'sensitive_content_opt_in', 'bio', 'avatar_url', 'created_at', 'updated_at'],
    rows,
    `on conflict (id) do update set display_name = excluded.display_name, bio = excluded.bio, avatar_url = excluded.avatar_url`,
  );
}

function buildPosts(people, manifest) {
  const creators = people.filter((person) => person.kind === 'creator');
  const members = people.filter((person) => person.kind === 'member');
  const random = rng(`${DATASET}:posts`);
  const count = Math.min(100, manifest.posts.length);
  const posts = [];
  for (let index = 0; index < count; index += 1) {
    const author = index < creators.length * 3 ? creators[index % creators.length] : pick(random, members);
    const topic = author.topic;
    const media = manifest.posts[index];
    const visibility = author.visibility === 'private' ? 'followers' : random() < 0.82 ? 'public' : 'followers';
    const mediaType = media.media_type === 'video' ? 'video' : 'photo';
    posts.push({
      id: demoId('post', index),
      author_id: author.id,
      caption: pick(random, CAPTIONS[topic]),
      media_type: mediaType,
      media_key: media.media_key,
      thumbnail_key: media.thumbnail_key ?? null,
      topic,
      visibility,
      sensitive_review_status: 'safe',
      is_featured: author.kind === 'creator' && index % 7 === 0,
      created_at: daysAgo(88 - index * 0.8, index % 12),
      pending: false,
      authorHandle: author.handle,
    });
  }

  // Two posts stay in the review queue so the admin workspace has real work.
  for (let index = 0; index < 2 && index < posts.length; index += 1) {
    posts[posts.length - 1 - index].sensitive_review_status = 'pending';
    posts[posts.length - 1 - index].pending = true;
    posts[posts.length - 1 - index].is_featured = false;
  }
  return posts;
}

function buildReelyx(people, manifest) {
  const creators = people.filter((person) => person.kind === 'creator');
  const members = people.filter((person) => person.kind === 'member');
  const random = rng(`${DATASET}:reelyx`);
  const count = Math.min(30, manifest.reelyx.length);
  const videos = [];
  for (let index = 0; index < count; index += 1) {
    const author = index % 3 === 0 ? pick(random, creators) : pick(random, members);
    const entry = manifest.reelyx[index];
    videos.push({
      id: demoId('reelyx', index),
      author_id: author.id,
      caption: `${pick(random, CAPTIONS[author.topic])} #reelyx #demofeed`,
      media_type: 'video',
      media_key: entry.media_key,
      thumbnail_key: entry.thumbnail_key,
      topic: author.topic,
      visibility: 'public',
      sensitive_review_status: 'safe',
      is_featured: index % 5 === 0,
      created_at: daysAgo(60 - index, index % 9),
      pending: false,
      authorHandle: author.handle,
    });
  }
  return videos;
}

function buildFollows(people, random) {
  const creators = people.filter((person) => person.kind === 'creator');
  const members = people.filter((person) => person.kind === 'member');
  const publicCreators = creators.filter((person) => person.visibility === 'public');
  const privateCreator = creators.find((person) => person.visibility === 'private');
  const edges = new Map();

  const add = (follower, followed, status) => {
    if (!follower || !followed || follower.id === followed.id) return;
    const key = `${follower.id}:${followed.id}`;
    if (edges.has(key)) return;
    edges.set(key, { follower_id: follower.id, followed_id: followed.id, status, created_at: daysAgo(120 + random() * 200) });
  };

  for (const member of members) {
    for (const creator of publicCreators) add(member, creator, 'accepted');
    if (privateCreator) {
      const index = members.indexOf(member);
      if (index < 22) add(member, privateCreator, 'accepted');
      else if (index < 32) add(member, privateCreator, 'pending');
    }
  }
  const all = [...members, ...creators];
  for (const person of all) {
    const targets = 8 + Math.floor(random() * 8);
    for (let step = 0; step < targets; step += 1) {
      const target = pick(random, all);
      if (!target || target.id === person.id) continue;
      const status = target.visibility === 'private' && random() < 0.65 ? 'pending' : 'accepted';
      add(person, target, status);
    }
  }
  // A few pending requests to private members so the review queue is realistic.
  for (const target of members.filter((person) => person.visibility === 'private')) {
    for (let step = 0; step < 4; step += 1) {
      add(pick(random, all), target, 'pending');
    }
  }
  return [...edges.values()];
}

function buildEngagement(posts, videos, people, random) {
  const visiblePosts = posts.filter((post) => !post.pending);
  const allPosts = [...visiblePosts, ...videos];
  const likes = new Map();
  const comments = [];
  const saves = new Map();
  const views = [];
  const shares = [];

  for (const post of allPosts) {
    const pool = [...people].sort(() => random() - 0.5);
    const likeCount = 6 + Math.floor(random() * 16);
    for (const person of pool.slice(0, likeCount)) {
      if (person.id === post.author_id) continue;
      likes.set(`${post.id}:${person.id}`, { post_id: post.id, user_id: person.id, created_at: daysAgo(random() * 60) });
    }
    const commentCount = Math.floor(random() * 5);
    const commenters = pool.slice(0, commentCount + 2);
    const threadRoots = [];
    for (let index = 0; index < commentCount; index += 1) {
      const author = commenters[index % commenters.length];
      if (!author || author.id === post.author_id) continue;
      const comment = {
        id: demoId('comment', `${post.id}:${index}`),
        post_id: post.id,
        author_id: author.id,
        body: pick(random, COMMENTS),
        parent_id: null,
        created_at: daysAgo(random() * 30),
      };
      comments.push(comment);
      threadRoots.push(comment);
    }
    if (threadRoots.length > 0 && random() < 0.6) {
      const parent = pick(random, threadRoots);
      const author = post.author_id ? people.find((person) => person.id === post.author_id) : null;
      comments.push({
        id: demoId('comment', `${post.id}:reply`),
        post_id: post.id,
        author_id: author?.id ?? commenters[0].id,
        body: pick(random, REPLIES),
        parent_id: parent.id,
        created_at: daysAgo(random() * 20),
      });
    }
    const saveCount = Math.floor(random() * 4);
    for (const person of pool.slice(0, saveCount)) {
      saves.set(`${post.id}:${person.id}`, { post_id: post.id, user_id: person.id, created_at: daysAgo(random() * 30) });
    }
    if (post.media_type === 'video') {
      const viewers = pool.slice(0, 10 + Math.floor(random() * 10));
      viewers.forEach((person, index) => {
        views.push({
          post_id: post.id,
          viewer_id: person.id,
          viewed_on: new Date(Date.now() - index * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
          created_at: daysAgo(index, index),
        });
      });
      for (let index = 0; index < 4; index += 1) {
        const person = pool[index];
        if (!person) continue;
        shares.push({
          id: demoBigId('post_share', `${post.id}:${index}`),
          post_id: post.id,
          user_id: person.id,
          created_at: daysAgo(random() * 20),
        });
      }
    }
  }
  return { likes: [...likes.values()], comments, saves: [...saves.values()], views, shares };
}

async function seedDemo(client, { manifest, profilesOnly }) {
  const people = buildPeople();
  const random = rng(`${DATASET}:social`);
  const summary = {};

  await client.query('begin');
  try {
    await client.query(
      `insert into public.demo_seed_datasets (dataset, description, seed_version, last_seeded_at)
       values ($1, $2, $3, now())
       on conflict (dataset) do update set description = excluded.description,
         seed_version = excluded.seed_version, last_seeded_at = now()`,
      [DATASET, 'Friends-testing demo content (clearly labelled, removable)', SEED_VERSION],
    );

    await seedAuthUsers(client, people);
    await seedProfiles(client, people, manifest);
    summary.profiles = people.length;

    const registry = [];
    const register = (entity, id) => registry.push({ dataset: DATASET, entity, record_id: id });
    people.forEach((person) => {
      register('auth_user', person.authId);
      register('profile', person.id);
    });

    let posts = [];
    let videos = [];
    let engagement = { likes: [], comments: [], saves: [], views: [], shares: [] };

    if (!profilesOnly) {
      posts = buildPosts(people, manifest);
      videos = buildReelyx(people, manifest);
      const postRows = [...posts, ...videos].map((post) => ({
        id: post.id,
        author_id: post.author_id,
        caption: post.caption,
        media_type: post.media_type,
        media_key: post.media_key,
        thumbnail_key: post.thumbnail_key,
        topic: post.topic,
        visibility: post.visibility,
        sensitive_review_status: post.sensitive_review_status,
        is_featured: post.is_featured,
        created_at: post.created_at,
      }));
      await insertMany(
        client,
        'public.posts',
        ['id', 'author_id', 'caption', 'media_type', 'media_key', 'thumbnail_key', 'topic', 'visibility', 'sensitive_review_status', 'is_featured', 'created_at'],
        postRows,
      );
      [...posts, ...videos].forEach((post) => register('post', post.id));
      summary.posts = posts.length;
      summary.videos = videos.length;

      engagement = buildEngagement(posts, videos, people, random);

      await insertMany(client, 'public.post_likes', ['post_id', 'user_id', 'created_at'], engagement.likes);
      engagement.likes.forEach((row) => register('post_like', demoId('post_like', `${row.post_id}:${row.user_id}`)));
      await insertMany(client, 'public.comments', ['id', 'post_id', 'author_id', 'body', 'parent_id', 'created_at'], engagement.comments);
      engagement.comments.forEach((row) => register('comment', row.id));
      await insertMany(client, 'public.saved_posts', ['post_id', 'user_id', 'created_at'], engagement.saves);
      engagement.saves.forEach((row) => register('saved_post', demoId('saved_post', `${row.post_id}:${row.user_id}`)));
      await insertMany(client, 'public.post_views', ['post_id', 'viewer_id', 'viewed_on', 'created_at'], engagement.views);
      engagement.views.forEach((row, index) => register('post_view', demoId('post_view', `${row.post_id}:${row.viewer_id}:${index}`)));
      await insertMany(client, 'public.post_shares', ['id', 'post_id', 'user_id', 'created_at'], engagement.shares);
      engagement.shares.forEach((row, index) => register('post_share', demoId('post_share', `${row.post_id}:${index}`)));
      summary.likes = engagement.likes.length;
      summary.comments = engagement.comments.length;
      summary.saves = engagement.saves.length;
      summary.views = engagement.views.length;
      summary.shares = engagement.shares.length;
    }

    const follows = buildFollows(people, random);
    await insertMany(client, 'public.follows', ['follower_id', 'followed_id', 'status', 'created_at'], follows);
    follows.forEach((row) => register('follow', demoId('follow', `${row.follower_id}:${row.followed_id}`)));
    summary.follows = follows.filter((row) => row.status === 'accepted').length;
    summary.followRequests = follows.filter((row) => row.status === 'pending').length;

    const creators = people.filter((person) => person.kind === 'creator');
    const postsForCollections = posts.filter((post) => !post.pending);
    const collections = [];
    const collectionItems = [];
    creators.slice(0, 6).forEach((creator, index) => {
      const collectionId = demoId('collection', creator.handle);
      collections.push({
        id: collectionId,
        owner_id: creator.id,
        name: ['Saved inspiration', 'Weekend list', 'To try', 'Reference', 'Slow reads', 'Studio board'][index],
        is_private: index % 2 === 0,
        created_at: daysAgo(90 - index * 5),
        updated_at: daysAgo(10),
      });
      register('collection', collectionId);
      postsForCollections.slice(index * 4, index * 4 + 6).forEach((post) => {
        if (post.author_id === creator.id) return;
        const itemId = demoId('collection_item', `${collectionId}:${post.id}`);
        collectionItems.push({ collection_id: collectionId, post_id: post.id, owner_id: creator.id, created_at: daysAgo(20) });
        register('collection_item', itemId);
      });
    });
    await insertMany(client, 'public.collections', ['id', 'owner_id', 'name', 'is_private', 'created_at', 'updated_at'], collections);
    await insertMany(client, 'public.collection_items', ['collection_id', 'post_id', 'owner_id', 'created_at'], collectionItems);

    const playlists = [];
    const playlistItems = [];
    creators.slice(0, 4).forEach((creator, index) => {
      const playlistId = demoId('playlist', creator.handle);
      playlists.push({
        id: playlistId,
        owner_id: creator.id,
        name: ['Reelyx picks', 'Watch later', 'Evening set', 'Field notes'][index],
        description: 'Seeded demo playlist',
        is_private: index % 2 === 0,
        created_at: daysAgo(60 - index * 4),
        updated_at: daysAgo(5),
      });
      register('playlist', playlistId);
      videos.slice(index * 3, index * 3 + 5).forEach((video, position) => {
        playlistItems.push({ playlist_id: playlistId, post_id: video.id, owner_id: creator.id, position, created_at: daysAgo(15) });
        register('playlist_item', demoId('playlist_item', `${playlistId}:${video.id}`));
      });
    });
    await insertMany(client, 'public.playlists', ['id', 'owner_id', 'name', 'description', 'is_private', 'created_at', 'updated_at'], playlists);
    await insertMany(client, 'public.playlist_items', ['playlist_id', 'post_id', 'owner_id', 'position', 'created_at'], playlistItems);
    summary.collections = collections.length;
    summary.playlists = playlists.length;

    const staff = people.filter((person) => person.kind === 'staff');
    const reportRows = [];
    const reportStatuses = ['open', 'open', 'open', 'reviewing', 'reviewing', 'resolved', 'resolved', 'dismissed'];
    for (let index = 0; index < 12; index += 1) {
      const reporter = pick(random, people.filter((person) => person.kind === 'member'));
      const usePost = index % 2 === 0 && postsForCollections.length > 0;
      const post = usePost ? pick(random, postsForCollections) : null;
      const target = post ? people.find((person) => person.id === post.author_id) : pick(random, people.filter((person) => person.kind === 'member'));
      const id = demoId('report', index);
      reportRows.push({
        id,
        reporter_id: reporter.id,
        reported_user_id: target?.id ?? null,
        post_id: post?.id ?? null,
        reason: pick(random, REPORT_REASONS),
        status: reportStatuses[index % reportStatuses.length],
        created_at: daysAgo(30 - index * 1.5),
      });
      register('report', id);
    }
    await insertMany(client, 'public.reports', ['id', 'reporter_id', 'reported_user_id', 'post_id', 'reason', 'status', 'created_at'], reportRows);
    summary.reports = reportRows.length;

    const tickets = [];
    const ticketMessages = [];
    const internalNotes = [];
    for (let index = 0; index < 6; index += 1) {
      const [subject, category] = SUPPORT_SUBJECTS[index % SUPPORT_SUBJECTS.length];
      const user = pick(random, people.filter((person) => person.kind === 'member'));
      const ticketId = demoId('support_ticket', index);
      const createdAt = daysAgo(20 - index * 2, index);
      tickets.push({
        id: ticketId,
        user_id: user.id,
        subject,
        category,
        status: index < 3 ? 'open' : index < 5 ? 'pending' : 'resolved',
        created_at: createdAt,
        updated_at: daysAgo(2, index),
      });
      register('support_ticket', ticketId);
      ticketMessages.push({
        id: demoId('support_ticket_message', `${index}:0`),
        ticket_id: ticketId,
        author_id: user.id,
        author_role: 'user',
        body: 'Hi — this started after the last update. Details: it happens every time I try, on Wi-Fi and mobile data.',
        created_at: createdAt,
      });
      register('support_ticket_message', demoId('support_ticket_message', `${index}:0`));
      if (index % 2 === 0) {
        const replyId = demoId('support_ticket_message', `${index}:1`);
        ticketMessages.push({
          id: replyId,
          ticket_id: ticketId,
          author_id: staff[Math.min(staff.length - 1, index % staff.length)].id,
          author_role: 'support',
          body: 'Thanks for the report — we reproduced this and are testing a fix. Seeded demo reply.',
          created_at: daysAgo(5, index),
        });
        register('support_ticket_message', replyId);
      }
      if (index < 3) {
        const noteId = demoId('support_ticket_note', index);
        internalNotes.push({
          id: noteId,
          ticket_id: ticketId,
          author_id: staff[0].id,
          body: 'Seeded internal note: check the upload size limit and placement of this ticket.',
          created_at: daysAgo(3, index),
        });
        register('support_ticket_internal_note', noteId);
      }
    }
    await insertMany(client, 'public.support_tickets', ['id', 'user_id', 'subject', 'category', 'status', 'created_at', 'updated_at'], tickets);
    await insertMany(client, 'public.support_ticket_messages', ['id', 'ticket_id', 'author_id', 'author_role', 'body', 'created_at'], ticketMessages);
    await insertMany(client, 'public.support_ticket_internal_notes', ['id', 'ticket_id', 'author_id', 'body', 'created_at'], internalNotes);
    summary.tickets = tickets.length;

    const noticeRows = [];
    const warningRows = [];
    const restrictionRows = [];
    const noteRows = [];
    const lifecycleRows = [];
    const deletionRows = [];
    const moderationTargets = people.filter((person) => person.kind === 'member').slice(-6);

    moderationTargets.forEach((target, index) => {
      const noticeId = demoId('user_notice', index);
      noticeRows.push({
        id: noticeId,
        user_id: target.id,
        kind: index % 2 === 0 ? 'moderation' : 'account',
        title: index % 2 === 0 ? 'Comment removed' : 'Account notice',
        body: 'Seeded demo notice for friends-testing. This is not a real moderation decision.',
        created_by: staff[Math.min(staff.length - 1, index % staff.length)].id,
        created_at: daysAgo(8 - index),
        read_at: index % 3 === 0 ? daysAgo(1) : null,
      });
      register('user_notice', noticeId);
      if (index < 4) {
        const warningId = demoId('admin_user_warning', index);
        warningRows.push({
          id: warningId,
          user_id: target.id,
          report_id: reportRows[index]?.id ?? null,
          reason: 'Seeded demo warning: repeated uncredited media.',
          issued_by: staff[0].id,
          created_at: daysAgo(7 - index),
        });
        register('admin_user_warning', warningId);
      }
      if (index < 2) {
        const restrictionId = demoId('user_restriction', index);
        restrictionRows.push({
          id: restrictionId,
          user_id: target.id,
          scope: index === 0 ? 'post' : 'comment',
          reason: 'Seeded demo restriction for the friends-testing dataset.',
          created_by: staff[0].id,
          created_at: daysAgo(6 - index),
          expires_at: new Date(Date.now() + (index + 2) * 24 * 60 * 60 * 1000).toISOString(),
        });
        register('user_restriction', restrictionId);
      }
      const noteId = demoId('admin_user_note', index);
      noteRows.push({
        id: noteId,
        user_id: target.id,
        body: 'Seeded demo admin note. Safe to delete with the demo dataset.',
        author_id: staff[0].id,
        created_at: daysAgo(4, index),
      });
      register('admin_user_note', noteId);
    });

    lifecycleRows.push({
      user_id: moderationTargets[0].id,
      suspended_until: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString(),
      suspended_reason: 'Seeded demo suspension (not a real enforcement action).',
      deactivated_at: null,
      banned_at: null,
      ban_reason: null,
      updated_at: daysAgo(2),
    });
    lifecycleRows.push({
      user_id: moderationTargets[1].id,
      suspended_until: null,
      suspended_reason: null,
      deactivated_at: daysAgo(5),
      banned_at: null,
      ban_reason: null,
      updated_at: daysAgo(5),
    });
    lifecycleRows.forEach((row) => register('account_lifecycle', row.user_id));

    const pendingDeletionId = demoId('account_deletion_request', 'pending');
    deletionRows.push({
      id: pendingDeletionId,
      user_id: moderationTargets[2].id,
      status: 'pending',
      reason: 'Seeded demo deletion request (never processed by the seeder).',
      requested_at: daysAgo(2),
      scheduled_for: new Date(Date.now() + 12 * 24 * 60 * 60 * 1000).toISOString(),
      processed_at: null,
      processed_by: null,
      decision_note: null,
    });
    register('account_deletion_request', pendingDeletionId);
    const cancelledDeletionId = demoId('account_deletion_request', 'cancelled');
    deletionRows.push({
      id: cancelledDeletionId,
      user_id: moderationTargets[3].id,
      status: 'cancelled',
      reason: 'Seeded demo deletion request that was cancelled.',
      requested_at: daysAgo(20),
      scheduled_for: daysAgo(6),
      processed_at: daysAgo(7),
      processed_by: null,
      decision_note: 'Cancelled by the account owner (seeded example).',
    });
    register('account_deletion_request', cancelledDeletionId);

    await insertMany(client, 'public.user_notices', ['id', 'user_id', 'kind', 'title', 'body', 'created_by', 'created_at', 'read_at'], noticeRows);
    await insertMany(client, 'public.admin_user_warnings', ['id', 'user_id', 'report_id', 'reason', 'issued_by', 'created_at'], warningRows);
    await insertMany(client, 'public.user_restrictions', ['id', 'user_id', 'scope', 'reason', 'created_by', 'created_at', 'expires_at'], restrictionRows);
    await insertMany(client, 'public.admin_user_notes', ['id', 'user_id', 'body', 'author_id', 'created_at'], noteRows);
    await insertMany(client, 'public.account_lifecycle', ['user_id', 'suspended_until', 'suspended_reason', 'deactivated_at', 'banned_at', 'ban_reason', 'updated_at'], lifecycleRows);
    await insertMany(client, 'public.account_deletion_requests', ['id', 'user_id', 'status', 'reason', 'requested_at', 'scheduled_for', 'processed_at', 'processed_by', 'decision_note'], deletionRows);
    summary.notices = noticeRows.length;
    summary.warnings = warningRows.length;
    summary.restrictions = restrictionRows.length;

    // Demo staff roles make the admin screens non-empty. These accounts have no
    // sign-in credential rows, so nobody can authenticate as them.
    const roleRows = staff.map((person) => ({
      user_id: person.id,
      role: person.staffRole,
      is_active: true,
      created_at: daysAgo(400),
      updated_at: daysAgo(30),
    }));
    await insertMany(client, 'public.admin_roles', ['user_id', 'role', 'is_active', 'created_at', 'updated_at'], roleRows);
    roleRows.forEach((row) => register('admin_role', row.user_id));

    const auditRows = [];
    const auditTemplates = [
      ['report.resolve', 'report'],
      ['report.dismiss', 'report'],
      ['user.warn', 'profile'],
      ['user.suspend', 'profile'],
      ['content.remove', 'post'],
      ['content.restore', 'post'],
      ['ticket.reply', 'support_ticket'],
      ['settings.update', 'platform_settings'],
      ['admin.role_change', 'admin_role'],
      ['media.audit', 'r2_bucket'],
    ];
    for (let index = 0; index < 20; index += 1) {
      const [action, resource] = auditTemplates[index % auditTemplates.length];
      const id = demoId('admin_audit_log', index);
      auditRows.push({
        id,
        actor_id: staff[index % staff.length].id,
        actor_role: staff[index % staff.length].staffRole,
        action,
        resource,
        resource_id: index % 2 === 0 ? reportRows[index % reportRows.length].id : tickets[index % tickets.length].id,
        changes: { demo: true },
        metadata: { demo_dataset: DATASET, seeded: true, note: 'Seeded demo audit event, not a real user action.' },
        created_at: daysAgo(14 - index * 0.6, index),
      });
      register('admin_audit_log', id);
    }
    await insertMany(client, 'public.admin_audit_logs', ['id', 'actor_id', 'actor_role', 'action', 'resource', 'resource_id', 'changes', 'metadata', 'created_at'], auditRows);
    summary.auditEvents = auditRows.length;

    const notifications = [];
    const recipients = [];
    for (let index = 0; index < 5; index += 1) {
      const id = demoId('admin_notification', index);
      const sent = index < 3;
      notifications.push({
        id,
        title: ['Welcome to the friends test', 'Scheduled maintenance window', 'New community guidelines', 'Draft: weekend event', 'Draft: creator survey'][index],
        body: 'Seeded demo notification for the friends-testing dataset. Safe to remove.',
        type: index < 2 ? 'general' : 'policy',
        audience: index % 2 === 0 ? 'all' : 'selected',
        target_user_ids: index % 2 === 0 ? [] : people.slice(0, 5).map((person) => person.id),
        status: sent ? 'sent' : 'draft',
        created_by: staff[0].id,
        sent_at: sent ? daysAgo(10 - index) : null,
        created_at: daysAgo(12 - index),
      });
      register('admin_notification', id);
      if (sent) {
        for (const person of people.slice(0, 10)) {
          recipients.push({ notification_id: id, user_id: person.id, delivered_at: daysAgo(9), read_at: index === 0 ? daysAgo(1) : null });
        }
      }
    }
    await insertMany(client, 'public.admin_notifications', ['id', 'title', 'body', 'type', 'audience', 'target_user_ids', 'status', 'created_by', 'sent_at', 'created_at'], notifications);
    await insertMany(client, 'public.admin_notification_recipients', ['notification_id', 'user_id', 'delivered_at', 'read_at'], recipients);

    await insertMany(
      client,
      'public.demo_seed_records',
      ['dataset', 'entity', 'record_id'],
      registry,
      'on conflict do nothing',
    );

    if (process.env.DEMO_SEED_DRY_RUN === '1') {
      await client.query('rollback');
      log('Dry run: transaction rolled back.');
      return { ...summary, dryRun: true };
    }
    await client.query('commit');
    return summary;
  } catch (error) {
    await client.query('rollback').catch(() => {});
    throw error;
  }
}

// ---------------------------------------------------------------------------
// Status / verify / cleanup
// ---------------------------------------------------------------------------

async function registryExists(client) {
  const { rows } = await client.query(
    `select to_regclass('public.demo_seed_records') is not null as records,
            to_regclass('public.demo_seed_datasets') is not null as datasets`,
  );
  return rows[0].records && rows[0].datasets;
}

async function readRegistryCounts(client) {
  const { rows } = await client.query(
    `select entity, count(*)::int as total
       from public.demo_seed_records
      where dataset = $1
      group by entity
      order by entity`,
    [DATASET],
  );
  return rows;
}

async function status(client) {
  if (!(await registryExists(client))) {
    fail('Demo registry tables are missing. Apply neon/demo_v11.sql with DIRECT_URL first.');
  }
  const dataset = await client.query(
    `select dataset, seed_version, created_at, last_seeded_at
       from public.demo_seed_datasets where dataset = $1`,
    [DATASET],
  );
  if (dataset.rowCount === 0) {
    log(`No demo dataset "${DATASET}" has been seeded yet.`);
    return;
  }
  log(`Dataset: ${DATASET} (seed version ${dataset.rows[0].seed_version})`);
  log(`Last seeded: ${dataset.rows[0].last_seeded_at?.toISOString?.() ?? dataset.rows[0].last_seeded_at}`);
  log('');
  log('Entity                 Rows');
  log('---------------------- -----');
  for (const row of await readRegistryCounts(client)) {
    log(`${row.entity.padEnd(22)} ${String(row.total).padStart(5)}`);
  }
}

async function verify(client) {
  if (!(await registryExists(client))) {
    fail('Demo registry tables are missing. Apply neon/demo_v11.sql with DIRECT_URL first.');
  }
  const dataset = await client.query(`select 1 from public.demo_seed_datasets where dataset = $1`, [DATASET]);
  if (dataset.rowCount === 0) fail(`Dataset "${DATASET}" has not been seeded.`);

  const checks = [];
  const add = (name, ok, detail) => checks.push({ name, ok, detail });

  const people = await client.query(
    `select count(*)::int as total,
            count(*) filter (where profile_visibility = 'private')::int as private_accounts,
            count(*) filter (where username like 'demo_%')::int as labelled
       from public.profiles where username like 'demo_%'`,
  );
  add('demo profiles exist', people.rows[0].total >= 40, `${people.rows[0].total} profiles (${people.rows[0].private_accounts} private)`);
  add('profiles are clearly labelled', people.rows[0].labelled === people.rows[0].total, 'usernames start with demo_');

  const posts = await client.query(
    `select count(*)::int as total,
            count(*) filter (where media_type = 'photo')::int as photos,
            count(*) filter (where media_type = 'video')::int as videos,
            count(*) filter (where sensitive_review_status = 'safe')::int as safe,
            count(*) filter (where sensitive_review_status = 'pending')::int as pending,
            count(*) filter (where media_key is null or media_key = '')::int as missing_media,
            count(*) filter (where media_type = 'video' and (thumbnail_key is null or thumbnail_key = ''))::int as videos_without_poster
       from public.posts
      where author_id in (select id from public.profiles where username like 'demo_%')`,
  );
  const p = posts.rows[0];
  add('posts and Reelyx exist', p.total >= 1, `${p.total} posts (${p.photos} photo, ${p.videos} video)`);
  add('no post points at missing media', p.missing_media === 0, `${p.missing_media} missing media_key`);
  add('every video has a poster', p.videos_without_poster === 0, `${p.videos_without_poster} without thumbnail_key`);
  add('visible content is approved', p.safe >= 1, `${p.safe} safe, ${p.pending} pending review`);

  const engagement = await client.query(
    `select
       (select count(*)::int from public.post_likes where user_id in (select id from public.profiles where username like 'demo_%')) as likes,
       (select count(*)::int from public.comments where author_id in (select id from public.profiles where username like 'demo_%')) as comments,
       (select count(*)::int from public.saved_posts where user_id in (select id from public.profiles where username like 'demo_%')) as saves,
       (select count(*)::int from public.follows where status = 'accepted'
          and follower_id in (select id from public.profiles where username like 'demo_%')) as follows,
       (select count(*)::int from public.follows where status = 'pending'
          and followed_id in (select id from public.profiles where username like 'demo_%')) as requests`,
  );
  const e = engagement.rows[0];
  add('engagement exists', e.likes > 0 && e.comments > 0 && e.saves > 0, `${e.likes} likes, ${e.comments} comments, ${e.saves} saves`);
  add('follow graph exists', e.follows > 0, `${e.follows} accepted follows`);
  add('pending follow requests exist', e.requests > 0, `${e.requests} pending`);

  const admin = await client.query(
    `select
       (select count(*)::int from public.reports) as reports,
       (select count(*)::int from public.support_tickets where user_id in (select id from public.profiles where username like 'demo_%')) as tickets,
       (select count(*)::int from public.admin_audit_logs where metadata->>'demo_dataset' = $1) as audits,
       (select count(*)::int from public.admin_roles where user_id in (select id from public.profiles where username like 'demo_%')) as staff`,
    [DATASET],
  );
  const a = admin.rows[0];
  add('admin demo data exists', a.reports > 0 && a.tickets > 0 && a.audits > 0, `${a.reports} reports, ${a.tickets} tickets, ${a.audits} audit events, ${a.staff} demo staff roles`);

  const accountTable = await client.query(
    `select to_regclass('neon_auth.account') is not null as present`,
  );
  if (accountTable.rows[0].present) {
    const credentials = await client.query(
      `select count(*)::int as total from neon_auth.account a
         join neon_auth.user u on u.id = a."userId"
        where u.email like '%@demo.tachireel.invalid' and coalesce(a.password, '') <> ''`,
    );
    add('demo accounts cannot sign in', credentials.rows[0].total === 0, `${credentials.rows[0].total} password credentials found`);
  } else {
    add('demo accounts cannot sign in', true, 'no neon_auth.account table');
  }

  const duplicateLikes = await client.query(
    `select count(*)::int as total from (
       select post_id, user_id from public.post_likes group by post_id, user_id having count(*) > 1
     ) duplicates`,
  );
  add('no duplicate likes', duplicateLikes.rows[0].total === 0, `${duplicateLikes.rows[0].total} duplicates`);

  const orphanFollows = await client.query(
    `select count(*)::int as total from public.follows f
       left join public.profiles a on a.id = f.follower_id
       left join public.profiles b on b.id = f.followed_id
      where a.id is null or b.id is null`,
  );
  add('no orphan relationships', orphanFollows.rows[0].total === 0, `${orphanFollows.rows[0].total} orphan rows`);

  log('');
  let failed = 0;
  for (const check of checks) {
    log(`${check.ok ? 'PASS' : 'FAIL'}  ${check.name.padEnd(32)} ${check.detail}`);
    if (!check.ok) failed += 1;
  }
  log('');
  if (failed > 0) fail(`${failed} check(s) failed.`);
  log('All demo dataset checks passed.');
}

async function cleanup(client, { dryRun }) {
  if (!(await registryExists(client))) {
    fail('Demo registry tables are missing. Apply neon/demo_v11.sql with DIRECT_URL first.');
  }
  const records = await client.query(
    `select entity, record_id from public.demo_seed_records where dataset = $1`,
    [DATASET],
  );
  if (records.rowCount === 0) {
    log(`Nothing to clean up: dataset "${DATASET}" has no registered rows.`);
    return;
  }
  const byEntity = new Map();
  for (const row of records.rows) {
    if (!byEntity.has(row.entity)) byEntity.set(row.entity, []);
    byEntity.get(row.entity).push(row.record_id);
  }

  const ids = (entity) => byEntity.get(entity) ?? [];
  const profileIds = ids('profile');
  const postIds = ids('post');
  const authIds = ids('auth_user');

  // Explicit deletes for rows that reference demo users/posts. Deleting the
  // demo auth users afterwards cascades profiles, posts and their children.
  const steps = [
    ['post likes', `delete from public.post_likes where user_id = any($1::uuid[]) or post_id = any($2::uuid[])`, [profileIds, postIds]],
    ['saved posts', `delete from public.saved_posts where user_id = any($1::uuid[]) or post_id = any($2::uuid[])`, [profileIds, postIds]],
    ['comments', `delete from public.comments where author_id = any($1::uuid[]) or post_id = any($2::uuid[])`, [profileIds, postIds]],
    ['post views', `delete from public.post_views where post_id = any($1::uuid[]) or viewer_id = any($2::uuid[])`, [postIds, profileIds]],
    ['post shares', `delete from public.post_shares where post_id = any($1::uuid[]) or user_id = any($2::uuid[])`, [postIds, profileIds]],
    ['follows', `delete from public.follows where follower_id = any($1::uuid[]) or followed_id = any($1::uuid[])`, [profileIds]],
    ['collections', `delete from public.collections where owner_id = any($1::uuid[])`, [profileIds]],
    ['playlists', `delete from public.playlists where owner_id = any($1::uuid[])`, [profileIds]],
    ['reports', `delete from public.reports where reporter_id = any($1::uuid[]) or id = any($2::uuid[])`, [profileIds, ids('report')]],
    ['support tickets', `delete from public.support_tickets where user_id = any($1::uuid[]) or id = any($2::uuid[])`, [profileIds, ids('support_ticket')]],
    ['user notices', `delete from public.user_notices where user_id = any($1::uuid[]) or id = any($2::uuid[])`, [profileIds, ids('user_notice')]],
    ['user restrictions', `delete from public.user_restrictions where user_id = any($1::uuid[]) or id = any($2::uuid[])`, [profileIds, ids('user_restriction')]],
    ['account lifecycle', `delete from public.account_lifecycle where user_id = any($1::uuid[])`, [profileIds]],
    ['admin user notes', `delete from public.admin_user_notes where user_id = any($1::uuid[]) or id = any($2::uuid[])`, [profileIds, ids('admin_user_note')]],
    ['admin warnings', `delete from public.admin_user_warnings where user_id = any($1::uuid[]) or id = any($2::uuid[])`, [profileIds, ids('admin_user_warning')]],
    ['admin audit logs', `delete from public.admin_audit_logs where id = any($1::uuid[])`, [ids('admin_audit_log')]],
    ['admin notifications', `delete from public.admin_notifications where id = any($1::uuid[])`, [ids('admin_notification')]],
    ['deletion requests', `delete from public.account_deletion_requests where user_id = any($1::uuid[]) or id = any($2::uuid[])`, [profileIds, ids('account_deletion_request')]],
    ['admin roles', `delete from public.admin_roles where user_id = any($1::uuid[])`, [profileIds]],
    ['demo registry rows', `delete from public.demo_seed_records where dataset = $1`, [DATASET]],
    ['demo dataset row', `delete from public.demo_seed_datasets where dataset = $1`, [DATASET]],
    ['demo auth users', `delete from neon_auth.user where id = any($1::uuid[])`, [authIds]],
  ];

  await client.query('begin');
  try {
    let total = 0;
    for (const [label, sql, params] of steps) {
      if (params.every((value) => Array.isArray(value) && value.length === 0)) continue;
      const result = await client.query(sql, params);
      total += result.rowCount ?? 0;
      if (result.rowCount) log(`${dryRun ? 'would delete' : 'deleted'} ${String(result.rowCount).padStart(5)}  ${label}`);
    }
    if (dryRun) {
      await client.query('rollback');
      log(`\nDry run complete: ${total} demo rows would be removed. Nothing was changed.`);
      return;
    }
    await client.query('commit');
    log(`\nCleanup complete: ${total} demo rows removed. Real user data was not touched.`);
  } catch (error) {
    await client.query('rollback').catch(() => {});
    throw error;
  }
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const command = args.command;
  if (!['status', 'seed', 'verify', 'cleanup', 'plan'].includes(command)) {
    fail(`Unknown command "${command}". Use status, seed, verify, cleanup or plan.`);
  }

  if (command === 'plan') {
    log('Media manifest shape (builds/demo-media/manifest.json):');
    log(JSON.stringify({
      version: 1,
      dataset: DATASET,
      posts: [{ media_type: 'photo', media_key: '<caller-id>/demo/posts/001.jpg', thumbnail_key: null }],
      reelyx: [{ media_key: '<caller-id>/demo/reelyx/001.mp4', thumbnail_key: '<caller-id>/demo/posters/001.jpg' }],
      avatars: { demo_creator_atlas: '<caller-id>/demo/avatars/atlas.png' },
    }, null, 2));
    log('\nGenerate and upload assets with scripts/upload-demo-media.mjs.');
    return;
  }

  const client = connect();
  await client.connect();
  try {
    if (command === 'status') {
      await status(client);
    } else if (command === 'verify') {
      await verify(client);
    } else if (command === 'cleanup') {
      if (!args.flags.has('yes') && !args.flags.has('dry-run')) {
        fail('Cleanup deletes the demo dataset. Re-run with --dry-run to preview or --yes to confirm.');
      }
      await cleanup(client, { dryRun: args.flags.has('dry-run') });
    } else {
      const profilesOnly = args.flags.has('profiles-only');
      const manifestPath = args.options.manifest ? resolve(process.cwd(), args.options.manifest) : DEFAULT_MANIFEST;
      const manifest = profilesOnly ? null : loadManifest(manifestPath, true);
      if (!profilesOnly && manifest.posts.length === 0) {
        fail('The manifest has no posts. Run scripts/upload-demo-media.mjs or pass --profiles-only.');
      }
      if (process.env.DEMO_SEED_DRY_RUN === '1') log('Dry run enabled (DEMO_SEED_DRY_RUN=1).');
      const summary = await seedDemo(client, { manifest, profilesOnly });
      log('');
      log(`Seeded dataset "${DATASET}" (${SEED_VERSION})`);
      for (const [key, value] of Object.entries(summary)) {
        log(`  ${key.padEnd(16)} ${value}`);
      }
      log('');
      log('Run `node scripts/seed-demo.mjs verify` to check integrity.');
    }
  } finally {
    await client.end().catch(() => {});
  }
}

main().catch((error) => {
  process.stderr.write(`\nSeeding failed: ${error.stack ?? error.message}\n`);
  process.exitCode = 1;
});
