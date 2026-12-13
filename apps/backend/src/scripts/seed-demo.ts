/**
 * Seed a large demo dataset into MariaDB.
 *
 * Run: npm run seed:demo   (from the repository root)
 *
 * Every row it writes uses an id starting with "seed-", so the script is safe
 * to re-run: it deletes its own rows first and then inserts fresh ones.
 * Media is referenced by public HTTPS URLs (picsum images, sample MP4 clips),
 * so no local files are needed for the demo content. Inserts are batched, so
 * tens of thousands of rows load in a few seconds.
 */

import 'dotenv/config';
import mysql from 'mysql2/promise';
import bcrypt from 'bcryptjs';

const DB = {
  host: process.env.DB_HOST ?? '127.0.0.1',
  port: Number(process.env.DB_PORT ?? 3307),
  user: process.env.DB_USER ?? 'root',
  password: process.env.DB_PASSWORD ?? '1234',
  database: process.env.DB_NAME ?? 'tachireel',
};

// Volume knobs
const DEMO_USERS = 60;
const IMAGE_COUNT = 500;
const VIDEO_COUNT = 250;
const COMMENT_COUNT = 3000;

let seed = 20261213;
function random(): number {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
}
function pick<T>(items: T[]): T {
  return items[Math.floor(random() * items.length)]!;
}
function between(min: number, max: number): number {
  return min + Math.floor(random() * (max - min + 1));
}
function shuffle<T>(items: T[]): T[] {
  return [...items].sort(() => random() - 0.5);
}

const FIRST = ['Nila', 'Dev', 'Rosa', 'Kai', 'Mira', 'Arjun', 'Sana', 'Theo', 'Lea', 'Omar', 'Ivy', 'Jonas', 'Priya', 'Noah', 'Amara', 'Luca', 'Zara', 'Finn', 'Maya', 'Eli', 'Nora', 'Ravi', 'Hana', 'Leo', 'Ines', 'Sami', 'Tara', 'Yuki', 'Owen', 'Anya', 'Ben', 'Cleo', 'Ada', 'Rui', 'Selma', 'Otto', 'Lina', 'Kofi', 'Esme', 'Hugo'];
const LAST = ['Perera', 'Silva', 'Lopez', 'Nakamura', 'Khan', 'Rao', 'Iqbal', 'Muller', 'Novak', 'Haddad', 'Chen', 'Weber', 'Sharma', 'Brown', 'Okafor', 'Rossi', 'Ahmed', 'Larsen', 'Patel', 'Cohen', 'Berg', 'Menon', 'Sato', 'Duarte', 'Aziz', 'Kaur', 'Kim', 'Ford', 'Volkov', 'Mehta', 'Klein', 'Ortiz', 'Haas', 'Moreau', 'Costa', 'Bakker'];
const TOPICS = ['travel', 'food', 'street', 'nature', 'design', 'fitness', 'music', 'books', 'coffee', 'city', 'ocean', 'mountains', 'baking', 'gardens', 'film', 'pottery', 'hiking', 'pets'];
const CAPTIONS = [
  'Golden hour on the ridge, no filter needed.',
  'Found a tiny bookshop and stayed for hours.',
  'Sunday baking: sourdough attempt number nine.',
  'The market was loud, bright and perfect.',
  'Slow morning, strong coffee, open window.',
  'New trail, old shoes, very happy legs.',
  'Street lights after the rain.',
  'A quiet corner of the city nobody knows.',
  'Fresh mango, chilli and lime. That is the whole recipe.',
  'Three hours of piano practise paid off today.',
  'Ocean was freezing and worth it.',
  'Studio cleanup day. Found four lost pens.',
  'Tiny garden update: the basil survived.',
  'Late train home with the good playlist.',
  'Mountains at 6am, coffee at 7, nap at 8.',
  'Made flatbread from scratch. It vanished.',
  'A wall of colour on my walk home.',
  'Reading in the park until the light went.',
  'Sunrise run, five kilometres, zero regrets.',
  'This little cafe makes the best cardamom buns.',
  'Film camera roll came back and I love it.',
  'Little lamp, big mood.',
  'Weekend plan: absolutely nothing.',
  'Collected sea glass for an hour.',
  'The quiet after a very loud week.',
  'Plant number twelve joined the family.',
  'Sketching strangers on the bus again.',
  'Cooked for eight people and nobody cried.',
  'Clouds did something dramatic today.',
  'New recipe, same messy kitchen.',
  'Slow walk, good podcast, no destination.',
  'The dog found every puddle on the trail.',
  'Saturday pottery class: still lopsided.',
  'Rain on the window is my favourite soundtrack.',
  'Tiny concert in a tiny room. Perfect night.',
  'The light in this stairwell is doing a lot.',
  'Homemade noodles, third try, finally right.',
  'Watched the whole storm from the balcony.',
];

const VIDEO_URLS = [
  'https://media.w3.org/2010/05/sintel/trailer.mp4',
  'https://media.w3.org/2010/05/bunny/trailer.mp4',
  'https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4',
  'https://test-videos.co.uk/vids/bigbuckbunny/mp4/h264/360/Big_Buck_Bunny_360_10s_1MB.mp4',
  'https://filesamples.com/samples/video/mp4/sample_640x360.mp4',
];

const NOW = Date.now();
const DAY = 24 * 60 * 60 * 1000;

type SeedUser = { id: string; username: string; displayName: string; email: string };

/** Multi-row insert in chunks; IGNORE keeps a re-run from failing on duplicates. */
async function insertRows(
  conn: mysql.Connection,
  table: string,
  columns: string[],
  rows: unknown[][],
): Promise<void> {
  if (rows.length === 0) return;
  const CHUNK = 300;
  const columnList = columns.map((column) => `\`${column}\``).join(', ');
  for (let start = 0; start < rows.length; start += CHUNK) {
    const chunk = rows.slice(start, start + CHUNK);
    const placeholders = chunk.map(() => `(${columns.map(() => '?').join(', ')})`).join(', ');
    await conn.query(
      `INSERT IGNORE INTO \`${table}\` (${columnList}) VALUES ${placeholders}`,
      chunk.flat(),
    );
  }
}

async function main(): Promise<void> {
  const conn = await mysql.createConnection(DB);
  console.log('Connected to', `${DB.host}:${DB.port}/${DB.database}`);

  // ---- Clean up a previous run -------------------------------------------
  const tables = [
    'messages',
    'conversation_reads',
    'conversations',
    'notifications',
    'post_views',
    'saved_posts',
    'post_likes',
    'comment_likes',
    'comments',
    'follows',
    'posts',
    'users',
  ];
  for (const table of tables) {
    await conn.query(`DELETE FROM \`${table}\` WHERE id LIKE 'seed-%'`);
  }

  // ---- Users --------------------------------------------------------------
  const passwordHash = await bcrypt.hash('User@123', 10);
  const adminHash = await bcrypt.hash('password', 10);

  const users: SeedUser[] = [];
  const accounts: Array<{
    id: string;
    email: string;
    username: string;
    displayName: string;
    isStaff: boolean;
    role: string | null;
    hash: string;
  }> = [
    { id: 'seed-user-admin', email: 'admin@admin.com', username: 'admin', displayName: 'Admin User', isStaff: true, role: 'super_admin', hash: adminHash },
    { id: 'seed-user-main', email: 'user@user.com', username: 'tachi_user', displayName: 'Tachi User', isStaff: false, role: null, hash: passwordHash },
  ];

  for (let index = 0; index < DEMO_USERS; index += 1) {
    const first = FIRST[index % FIRST.length]!;
    const last = LAST[(index * 7) % LAST.length]!;
    accounts.push({
      id: `seed-user-${index + 1}`,
      email: `demo${index + 1}@tachireel.local`,
      username: `${first.toLowerCase()}_${last.toLowerCase()}`.slice(0, 28),
      displayName: `${first} ${last}`,
      isStaff: false,
      role: null,
      hash: passwordHash,
    });
  }

  for (const [index, account] of accounts.entries()) {
    const createdAt = NOW - between(30, 500) * DAY;
    const avatarUrl = `https://i.pravatar.cc/300?img=${(index % 70) + 1}`;
    const bio = `Small moments, good coffee and long walks. ${account.displayName.split(' ')[0]} is based near the coast.`;
    const dateOfBirth = `199${between(0, 9)}-0${between(1, 9)}-1${between(0, 9)}`;

    const [existing] = await conn.execute('SELECT id FROM users WHERE email = ? LIMIT 1', [account.email]);
    const existingId = (existing as Array<{ id: string }>)[0]?.id;
    const userId = existingId ?? account.id;

    if (existingId) {
      await conn.execute(
        `UPDATE users SET password_hash = ?, clerk_user_id = ?, username = ?, display_name = ?, avatar_url = ?,
          bio = ?, date_of_birth = ?, account_status = 'active', is_staff = ?, admin_role = ?, updated_at = ?
         WHERE id = ?`,
        [account.hash, userId, account.username, account.displayName, avatarUrl, bio, dateOfBirth, account.isStaff ? 1 : 0, account.role, NOW, userId],
      );
    } else {
      await conn.execute(
        `INSERT INTO users (id, clerk_user_id, password_hash, email, username, display_name, avatar_url, bio, date_of_birth,
          is_minor, guardian_consent_status, account_status, profile_visibility, sensitive_content_opt_in,
          sensitive_content_reviewed, is_staff, admin_role, last_seen_at, show_activity_status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'not_required', 'active', 'public', 0, 1, ?, ?, ?, 1, ?, ?)`,
        [
          userId, userId, account.hash, account.email, account.username, account.displayName, avatarUrl, bio, dateOfBirth,
          account.isStaff ? 1 : 0, account.role, NOW - between(0, 5) * 60 * 60 * 1000, createdAt, NOW,
        ],
      );
    }
    users.push({ id: userId, username: account.username, displayName: account.displayName, email: account.email });
  }
  console.log(`Users: ${users.length}`);

  // ---- Posts + reels ------------------------------------------------------
  const postIds: string[] = [];
  const videoIds: string[] = [];
  const postRows: unknown[][] = [];
  const totalPosts = IMAGE_COUNT + VIDEO_COUNT;

  for (let index = 0; index < totalPosts; index += 1) {
    const isVideo = index >= IMAGE_COUNT;
    const id = isVideo ? `seed-reel-${index - IMAGE_COUNT + 1}` : `seed-post-${index + 1}`;
    const author = pick(users);
    const topic = pick(TOPICS);
    const createdAt = NOW - between(1, 120) * DAY - between(0, 23) * 60 * 60 * 1000;
    const media = isVideo
      ? VIDEO_URLS[(index - IMAGE_COUNT) % VIDEO_URLS.length]
      : `https://picsum.photos/seed/tachireel${index + 1}/1080/1350`;
    const thumbnail = isVideo ? `https://picsum.photos/seed/reel${index}/720/1280` : null;

    postRows.push([
      id,
      author.id,
      `${pick(CAPTIONS)} #${topic}`,
      topic,
      isVideo ? 'video' : 'image',
      media,
      thumbnail,
      'safe',
      'published',
      between(60, 25000),
      between(0, 400),
      createdAt,
      createdAt,
      createdAt,
    ]);
    postIds.push(id);
    if (isVideo) videoIds.push(id);
  }

  await insertRows(
    conn,
    'posts',
    [
      'id', 'author_id', 'caption', 'topic', 'media_type', 'media_storage_id', 'thumbnail_storage_id',
      'sensitive_review_status', 'publish_status', 'view_count', 'share_count', 'published_at', 'created_at', 'updated_at',
    ],
    postRows,
  );
  console.log(`Posts: ${postIds.length} (reels: ${videoIds.length})`);

  // ---- Follows ------------------------------------------------------------
  const followRows: unknown[][] = [];
  const pairs = new Set<string>();
  let followId = 0;
  for (const user of users) {
    const targets = shuffle(users).slice(0, between(10, 28));
    for (const target of targets) {
      if (target.id === user.id) continue;
      const key = `${user.id}->${target.id}`;
      if (pairs.has(key)) continue;
      pairs.add(key);
      followId += 1;
      const status = random() < 0.93 ? 'accepted' : 'pending';
      followRows.push([`seed-follow-${followId}`, user.id, target.id, status, NOW - between(1, 120) * DAY]);
    }
  }
  // Pending requests for the two named accounts so the screen has content.
  for (const [index, follower] of shuffle(users).slice(0, 6).entries()) {
    const key = `${follower.id}->seed-user-main`;
    if (pairs.has(key)) continue;
    pairs.add(key);
    followRows.push([`seed-follow-request-${index + 1}`, follower.id, 'seed-user-main', 'pending', NOW - between(1, 5) * DAY]);
  }
  await insertRows(conn, 'follows', ['id', 'follower_id', 'followed_id', 'status', 'created_at'], followRows);
  console.log(`Follows: ${followRows.length}`);

  // ---- Likes, saves, views ------------------------------------------------
  const likeRows: unknown[][] = [];
  const viewRows: unknown[][] = [];
  const saveRows: unknown[][] = [];
  const today = new Date().toISOString().slice(0, 10);
  let likeId = 0;
  let viewId = 0;
  let saveId = 0;

  for (const postId of postIds) {
    for (const liker of shuffle(users).slice(0, between(5, 45))) {
      likeId += 1;
      likeRows.push([`seed-like-${likeId}`, postId, liker.id, NOW - between(0, 60) * DAY]);
    }
    for (const viewer of shuffle(users).slice(0, between(4, 25))) {
      viewId += 1;
      viewRows.push([`seed-view-${viewId}`, postId, viewer.id, today, NOW - between(0, 2) * 60 * 60 * 1000]);
    }
  }
  for (const user of shuffle(users).slice(0, 25)) {
    for (const postId of shuffle(postIds).slice(0, between(5, 40))) {
      saveId += 1;
      saveRows.push([`seed-save-${saveId}`, postId, user.id, NOW - between(0, 40) * DAY]);
    }
  }
  await insertRows(conn, 'post_likes', ['id', 'post_id', 'user_id', 'created_at'], likeRows);
  await insertRows(conn, 'post_views', ['id', 'post_id', 'user_id', 'day', 'created_at'], viewRows);
  await insertRows(conn, 'saved_posts', ['id', 'post_id', 'user_id', 'created_at'], saveRows);
  console.log(`Likes: ${likeRows.length}, views: ${viewRows.length}, saves: ${saveRows.length}`);

  // ---- Comments -----------------------------------------------------------
  const COMMENT_BODIES = [
    'This is lovely.', 'Where was this?', 'The light here is unreal.', 'Saving this for later.',
    'Okay now I want that.', 'Beautifully framed.', 'You always find the good spots.',
    'This made my morning.', 'Recipe please!', 'That colour palette though.', 'Same energy.',
    'I needed this today.', 'Wow.', 'Please post more of these.', 'The quiet ones are the best ones.',
    'Adding this to my list.', 'The mood of this shot.', 'How long was the hike?', 'This is so calm.',
    'Perfect little moment.', 'Stunning.', 'I can almost smell the coffee.', 'Best one yet.',
  ];
  const commentRows: unknown[][] = [];
  for (let index = 0; index < COMMENT_COUNT; index += 1) {
    const createdAt = NOW - between(0, 60) * DAY;
    commentRows.push([
      `seed-comment-${index + 1}`,
      pick(postIds),
      pick(users).id,
      pick(COMMENT_BODIES),
      null,
      createdAt,
      createdAt,
    ]);
  }
  await insertRows(conn, 'comments', ['id', 'post_id', 'author_id', 'body', 'reply_to', 'created_at', 'updated_at'], commentRows);
  console.log(`Comments: ${commentRows.length}`);

  // ---- Notifications ------------------------------------------------------
  const NOTIFICATION_TYPES = ['like', 'comment', 'follow', 'mention', 'reelyx_like', 'follow_accepted'];
  const NOTIFICATION_BODY: Record<string, string> = {
    like: 'liked your moment',
    comment: 'commented on your moment',
    follow: 'started following you',
    mention: 'mentioned you in a comment',
    reelyx_like: 'liked your reel',
    follow_accepted: 'accepted your follow request',
  };
  const notificationRows: unknown[][] = [];
  let notificationId = 0;
  const notificationTargets = [...new Map([users[0]!, users[1]!, ...shuffle(users).slice(0, 30)].map((user) => [user.id, user])).values()];
  for (const target of notificationTargets) {
    for (let index = 0; index < between(15, 40); index += 1) {
      const type = pick(NOTIFICATION_TYPES);
      const actor = pick(users.filter((user) => user.id !== target.id));
      notificationId += 1;
      notificationRows.push([
        `seed-notification-${notificationId}`,
        target.id,
        type,
        NOTIFICATION_BODY[type],
        actor.id,
        pick(postIds),
        index > 5 ? 1 : 0,
        NOW - between(0, 45) * DAY,
      ]);
    }
  }
  await insertRows(
    conn,
    'notifications',
    ['id', 'user_id', 'type', 'body', 'actor_id', 'target_id', 'read', 'created_at'],
    notificationRows,
  );
  console.log(`Notifications: ${notificationRows.length}`);

  // ---- Conversations and messages ----------------------------------------
  const CHAT_LINES = [
    'Hey! Did you see the new reel?', 'Yes, that light was perfect.', 'Want to shoot something this weekend?',
    'I am free on Saturday morning.', 'Meet at the usual cafe?', 'Perfect, 9am.', 'Bring the film camera.',
    'Also I saved that recipe you sent.', 'Making it tonight.', 'Send photos when it is done!',
    'That trail looks steep.', 'It is, but the view pays you back.', 'Coffee after?', 'Always.',
    'Your last post blew up.', 'It did? I did not check.', 'Three thousand likes now.',
    'No way.', 'Way.', 'Okay, celebrating with noodles.', 'Correct choice.',
    'The new edit is almost done.', 'Send me a draft.', 'Tonight, promise.', 'Bring snacks.',
  ];
  const conversationRows: unknown[][] = [];
  const readRows: unknown[][] = [];
  const messageRows: unknown[][] = [];
  let conversationIndex = 0;
  let messageCount = 0;

  for (const owner of shuffle(users).slice(0, 20)) {
    const partners = users.filter((user) => user.id !== owner.id);
    for (const partner of shuffle(partners).slice(0, between(4, 9))) {
      conversationIndex += 1;
      const conversationId = `seed-conv-${conversationIndex}`;
      const startedAt = NOW - between(2, 60) * DAY;
      const lastAt = NOW - between(0, 3) * DAY;

      conversationRows.push([conversationId, JSON.stringify([owner.id, partner.id]), pick(CHAT_LINES), lastAt, startedAt]);
      for (const [memberIndex, member] of [owner, partner].entries()) {
        readRows.push([
          `seed-read-${conversationIndex}-${memberIndex}`,
          conversationId,
          member.id,
          NOW,
          member.id === owner.id ? between(0, 4) : 0,
        ]);
      }

      const lineCount = between(6, 30);
      const conversationStart = NOW - between(0, 30) * DAY;
      for (let index = 0; index < lineCount; index += 1) {
        const sender = index % 2 === 0 ? partner : owner;
        messageCount += 1;
        const sentAt = conversationStart + index * 60_000;
        messageRows.push([
          `seed-message-${messageCount}`,
          conversationId,
          sender.id,
          pick(CHAT_LINES),
          `seed-client-${messageCount}`,
          'text',
          sentAt,
          sentAt,
        ]);
      }
    }
  }

  await insertRows(conn, 'conversations', ['id', 'member_ids', 'last_message_preview', 'updated_at', 'created_at'], conversationRows);
  await insertRows(conn, 'conversation_reads', ['id', 'conversation_id', 'user_id', 'read_at', 'unread_count'], readRows);
  await insertRows(
    conn,
    'messages',
    ['id', 'conversation_id', 'sender_id', 'body', 'client_message_id', 'kind', 'created_at', 'updated_at'],
    messageRows,
  );
  console.log(`Conversations: ${conversationRows.length}, messages: ${messageRows.length}`);

  await conn.end();
  console.log('\nDemo data ready.');
  console.log('  admin@admin.com / password      (staff)');
  console.log('  user@user.com   / User@123');
  console.log(`  demo1@tachireel.local … demo${DEMO_USERS}@tachireel.local / User@123`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
