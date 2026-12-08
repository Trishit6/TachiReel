import { and, desc, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { getSessionUser, requireAuth } from '../auth';
import { db, pool } from '../db/client';
import {
  blocks,
  comments,
  follows,
  hashtags,
  notifications,
  post_hashtags,
  post_likes,
  post_media,
  posts,
  profiles,
  reelyx_comments,
  reelyx_likes,
  reelyx_videos,
  saved_posts,
} from '../db/schema';
import {
  fail,
  ok,
  pageInfo,
  paginationSchema,
  readJson,
  readQuery,
  type AppEnv,
  type Pagination,
} from '../http';
import { publish } from '../services/events';
import { createSignedReadUrlMap } from '../services/storage';

const router = new Hono<AppEnv>();

const uuid = z.string().uuid();

function parsePagination(c: Parameters<typeof readQuery>[0]): Pagination {
  return readQuery(c, paginationSchema);
}

async function profileRow(userId: string) {
  const rows = await db
    .select({
      id: profiles.id,
      username: profiles.username,
      display_name: profiles.display_name,
      avatar_url: profiles.avatar_url,
      is_minor: profiles.is_minor,
      profile_visibility: profiles.profile_visibility,
      account_status: profiles.account_status,
      followers_count: profiles.followers_count,
      following_count: profiles.following_count,
      posts_count: profiles.posts_count,
    })
    .from(profiles)
    .where(eq(profiles.id, userId))
    .limit(1);
  return rows[0] ?? null;
}

type ProfileRow = NonNullable<Awaited<ReturnType<typeof profileRow>>>;

async function signedProfile(row: ProfileRow, urls: Record<string, string>) {
  if (!row) return null;
  const avatar = row.avatar_url
    ? row.avatar_url.startsWith('http')
      ? row.avatar_url
      : (urls[row.avatar_url] ?? null)
    : null;
  return {
    id: row.id,
    username: row.username,
    display_name: row.display_name,
    avatar_url: avatar,
    is_minor: row.is_minor,
    profile_visibility: row.profile_visibility,
    account_status: row.account_status,
    followers_count: row.followers_count,
    following_count: row.following_count,
    posts_count: row.posts_count,
  };
}

async function signKeys(keys: readonly (string | null | undefined)[]): Promise<Record<string, string>> {
  const cleaned = keys.filter((key): key is string => Boolean(key && !key.startsWith('http')));
  if (cleaned.length === 0) return {};
  return createSignedReadUrlMap(cleaned);
}

async function postKeys(postIds: readonly string[]): Promise<Record<string, string>> {
  if (postIds.length === 0) return {};
  const media = await db
    .select({ post_id: post_media.post_id, storage_key: post_media.storage_key })
    .from(post_media)
    .where(inArray(post_media.post_id, [...postIds]));
  const rows = await db
    .select({ id: posts.id, media_key: posts.media_key, thumbnail_key: posts.thumbnail_key })
    .from(posts)
    .where(inArray(posts.id, [...postIds]));
  return signKeys([
    ...media.map((row) => row.storage_key),
    ...rows.flatMap((row) => [row.media_key, row.thumbnail_key]),
  ]);
}

async function serializePost(row: PostRow, urls: Record<string, string>) {
  const author = await profileRow(row.author_id);
  const mediaRows = await db
    .select({
      id: post_media.id,
      storage_key: post_media.storage_key,
      mime_type: post_media.mime_type,
      width: post_media.width,
      height: post_media.height,
      sort_order: post_media.sort_order,
    })
    .from(post_media)
    .where(eq(post_media.post_id, row.id));
  return {
    id: row.id,
    caption: row.caption,
    media_type: row.media_type,
    media_url: urls[row.media_key] ?? null,
    thumbnail_url: row.thumbnail_key ? (urls[row.thumbnail_key] ?? null) : null,
    media: mediaRows.map((media) => ({
      id: media.id,
      url: urls[media.storage_key] ?? null,
      mime_type: media.mime_type,
      width: media.width,
      height: media.height,
      sort_order: media.sort_order,
    })),
    topic: row.topic,
    visibility: row.visibility,
    review_status: row.sensitive_review_status,
    is_featured: row.is_featured,
    like_count: row.like_count,
    comment_count: row.comment_count,
    created_at: row.created_at.toISOString(),
    author: await signedProfile(author, urls),
  };
}

type PostRow = {
  id: string;
  author_id: string;
  caption: string;
  media_type: string;
  media_key: string;
  thumbnail_key: string | null;
  topic: string | null;
  visibility: string;
  sensitive_review_status: string;
  is_featured: boolean;
  like_count: number;
  comment_count: number;
  created_at: Date;
  deleted_at: Date | null;
};

const postSelection = {
  id: posts.id,
  author_id: posts.author_id,
  caption: posts.caption,
  media_type: posts.media_type,
  media_key: posts.media_key,
  thumbnail_key: posts.thumbnail_key,
  topic: posts.topic,
  visibility: posts.visibility,
  sensitive_review_status: posts.sensitive_review_status,
  is_featured: posts.is_featured,
  like_count: posts.like_count,
  comment_count: posts.comment_count,
  created_at: posts.created_at,
  deleted_at: posts.deleted_at,
};

const publicPostCondition = and(
  eq(posts.sensitive_review_status, 'safe'),
  eq(posts.visibility, 'public'),
  isNull(posts.deleted_at),
  isNull(posts.removed_at),
);

async function visiblePost(postId: string, viewerId?: string): Promise<PostRow> {
  const rows = await db.select(postSelection).from(posts).where(eq(posts.id, postId)).limit(1);
  const row = rows[0];
  if (
    !row ||
    row.deleted_at !== null ||
    row.sensitive_review_status !== 'safe' ||
    (row.visibility !== 'public' && row.author_id !== viewerId)
  ) {
    throw fail('NOT_FOUND', 'Post not found.', 404);
  }
  return row;
}

function assertOwnedKey(key: string, prefix: string): void {
  if (!key.startsWith(prefix)) {
    throw fail('FORBIDDEN', 'The media key is not owned by this account.', 403);
  }
}

router.get('/posts/feed', async (c) => {
  const query = readQuery(
    c,
    paginationSchema.extend({
      topic: z.string().max(100).optional(),
      author_id: uuid.optional(),
    }),
  );
  const rows = await db
    .select(postSelection)
    .from(posts)
    .where(
      and(
        publicPostCondition,
        query.topic ? eq(posts.topic, query.topic) : undefined,
        query.author_id ? eq(posts.author_id, query.author_id) : undefined,
      ),
    )
    .orderBy(desc(posts.created_at))
    .limit(query.limit)
    .offset(query.offset);
  const urls = await postKeys(rows.map((row) => row.id));
  return c.json(
    ok({
      posts: await Promise.all(rows.map((row) => serializePost(row, urls))),
      page: pageInfo(query, rows.length),
    }),
  );
});

router.get('/posts/saved', async (c) => {
  const user = await requireAuth(c);
  const query = parsePagination(c);
  const rows = await db
    .select(postSelection)
    .from(saved_posts)
    .innerJoin(posts, eq(posts.id, saved_posts.post_id))
    .where(and(eq(saved_posts.user_id, user.id), publicPostCondition))
    .orderBy(desc(saved_posts.created_at))
    .limit(query.limit)
    .offset(query.offset);
  const urls = await postKeys(rows.map((row) => row.id));
  return c.json(
    ok({
      posts: await Promise.all(rows.map((row) => serializePost(row, urls))),
      page: pageInfo(query, rows.length),
    }),
  );
});

router.get('/posts/:id', async (c) => {
  const user = await getOptionalUser(c);
  const postId = uuid.parse(c.req.param('id'));
  const row = await visiblePost(postId, user?.id);
  const urls = await postKeys([row.id]);
  return c.json(ok(await serializePost(row, urls)));
});

router.post('/posts', async (c) => {
  const user = await requireAuth(c);
  const body = await readJson(
    c,
    z.object({
      caption: z.string().max(4000).default(''),
      media_type: z.enum(['photo', 'image', 'video', 'carousel', 'text', 'audio']),
      media_key: z.string().min(1).max(512),
      media_keys: z.array(z.string().min(1).max(512)).min(1).max(10).optional(),
      thumbnail_key: z.string().max(512).optional(),
      topic: z.string().max(100).optional(),
      visibility: z.enum(['public', 'followers', 'private']).default('followers'),
    }),
  );
  const prefix = `posts/${user.id}/`;
  assertOwnedKey(body.media_key, prefix);
  const keys = body.media_keys ?? [body.media_key];
  keys.forEach((key) => assertOwnedKey(key, prefix));
  if (body.thumbnail_key) assertOwnedKey(body.thumbnail_key, prefix);

  const inserted = await db
    .insert(posts)
    .values({
      author_id: user.id,
      caption: body.caption,
      media_type: body.media_type,
      media_key: body.media_key,
      thumbnail_key: body.thumbnail_key,
      topic: body.topic,
      visibility: body.visibility,
      sensitive_review_status: 'pending',
    })
    .returning({ id: posts.id });
  const postId = inserted[0]!.id;
  await db.insert(post_media).values(
    keys.map((key, index) => ({
      post_id: postId,
      storage_key: key,
      sort_order: index,
      mime_type: null,
    })),
  );
  await db.update(profiles).set({ posts_count: sql`${profiles.posts_count} + 1` }).where(eq(profiles.id, user.id));
  publish(user.id, 'post.created', { post_id: postId, review_status: 'pending' });
  return c.json(ok({ id: postId, review_status: 'pending' }), 201);
});

router.post('/posts/:id/like', async (c) => {
  const user = await requireAuth(c);
  const postId = uuid.parse(c.req.param('id'));
  await visiblePost(postId, user.id);
  const inserted = await db
    .insert(post_likes)
    .values({ post_id: postId, user_id: user.id })
    .onConflictDoNothing()
    .returning({ post_id: post_likes.post_id });
  if (inserted[0]) {
    await db.update(posts).set({ like_count: sql`${posts.like_count} + 1` }).where(eq(posts.id, postId));
    publish(user.id, 'post.liked', { post_id: postId });
  }
  return c.json(ok({ liked: inserted.length > 0 }));
});

router.delete('/posts/:id/like', async (c) => {
  const user = await requireAuth(c);
  const postId = uuid.parse(c.req.param('id'));
  const deleted = await db
    .delete(post_likes)
    .where(and(eq(post_likes.post_id, postId), eq(post_likes.user_id, user.id)))
    .returning({ post_id: post_likes.post_id });
  if (deleted[0]) {
    await db.update(posts).set({ like_count: sql`${posts.like_count} - 1` }).where(eq(posts.id, postId));
  }
  return c.json(ok({ liked: false }));
});

router.post('/posts/:id/save', async (c) => {
  const user = await requireAuth(c);
  const postId = uuid.parse(c.req.param('id'));
  await visiblePost(postId, user.id);
  const inserted = await db
    .insert(saved_posts)
    .values({ user_id: user.id, post_id: postId })
    .onConflictDoNothing()
    .returning({ post_id: saved_posts.post_id });
  return c.json(ok({ saved: inserted.length > 0 }));
});

router.delete('/posts/:id/save', async (c) => {
  const user = await requireAuth(c);
  const postId = uuid.parse(c.req.param('id'));
  await db
    .delete(saved_posts)
    .where(and(eq(saved_posts.user_id, user.id), eq(saved_posts.post_id, postId)));
  return c.json(ok({ saved: false }));
});

router.get('/posts/:id/comments', async (c) => {
  const query = parsePagination(c);
  const postId = uuid.parse(c.req.param('id'));
  await visiblePost(postId);
  const rows = await db
    .select({
      id: comments.id,
      body: comments.body,
      author_id: comments.author_id,
      parent_id: comments.parent_id,
      created_at: comments.created_at,
    })
    .from(comments)
    .where(and(eq(comments.post_id, postId), isNull(comments.hidden_at), isNull(comments.removed_at)))
    .orderBy(desc(comments.created_at))
    .limit(query.limit)
    .offset(query.offset);
  const authors = await Promise.all(rows.map((row) => profileRow(row.author_id)));
  const urls = await signKeys(authors.flatMap((author) => (author?.avatar_url ? [author.avatar_url] : [])));
  return c.json(
    ok({
      comments: await Promise.all(
        rows.map(async (row, index) => ({
          id: row.id,
          body: row.body,
          parent_id: row.parent_id,
          created_at: row.created_at.toISOString(),
          author: await signedProfile(authors[index] ?? null, urls),
        })),
      ),
      page: pageInfo(query, rows.length),
    }),
  );
});

router.post('/posts/:id/comments', async (c) => {
  const user = await requireAuth(c);
  const body = await readJson(
    c,
    z.object({ body: z.string().min(1).max(2000), parent_id: uuid.optional() }),
  );
  const postId = uuid.parse(c.req.param('id'));
  const post = await visiblePost(postId, user.id);
  const inserted = await db
    .insert(comments)
    .values({ post_id: postId, author_id: user.id, body: body.body, parent_id: body.parent_id })
    .returning({ id: comments.id });
  await db.update(posts).set({ comment_count: sql`${posts.comment_count} + 1` }).where(eq(posts.id, postId));
  publish(post.author_id, 'comment.created', { post_id: postId, comment_id: inserted[0]!.id });
  return c.json(ok({ id: inserted[0]!.id }), 201);
});

router.get('/follows/ids', async (c) => {
  const user = await requireAuth(c);
  const [following, followers] = await Promise.all([
    db
      .select({ id: follows.followed_id })
      .from(follows)
      .where(and(eq(follows.follower_id, user.id), eq(follows.status, 'accepted'))),
    db
      .select({ id: follows.follower_id })
      .from(follows)
      .where(and(eq(follows.followed_id, user.id), eq(follows.status, 'accepted'))),
  ]);
  return c.json(
    ok({
      following_ids: following.map((row) => row.id),
      follower_ids: followers.map((row) => row.id),
    }),
  );
});

router.post('/follows/request', async (c) => {
  const user = await requireAuth(c);
  const body = await readJson(c, z.object({ target_profile_id: uuid }));
  if (body.target_profile_id === user.id) throw fail('INVALID_TARGET', 'You cannot follow yourself.', 400);
  const target = await profileRow(body.target_profile_id);
  if (!target || target.account_status !== 'active') throw fail('NOT_FOUND', 'Profile not found.', 404);
  const status = target.profile_visibility === 'public' ? 'accepted' : 'pending';
  await db
    .insert(follows)
    .values({ follower_id: user.id, followed_id: body.target_profile_id, status })
    .onConflictDoNothing();
  if (status === 'accepted') {
    await db
      .update(profiles)
      .set({ followers_count: sql`${profiles.followers_count} + 1` })
      .where(eq(profiles.id, body.target_profile_id));
    await db
      .update(profiles)
      .set({ following_count: sql`${profiles.following_count} + 1` })
      .where(eq(profiles.id, user.id));
    publish(body.target_profile_id, 'follow.accepted', { follower_id: user.id });
  } else {
    publish(body.target_profile_id, 'follow.requested', { follower_id: user.id });
  }
  return c.json(ok({ status }), 201);
});

router.post('/follows/respond', async (c) => {
  const user = await requireAuth(c);
  const body = await readJson(c, z.object({ requester_profile_id: uuid, accept: z.boolean() }));
  const updated = await db
    .update(follows)
    .set({ status: body.accept ? 'accepted' : 'rejected' })
    .where(
      and(
        eq(follows.follower_id, body.requester_profile_id),
        eq(follows.followed_id, user.id),
        eq(follows.status, 'pending'),
      ),
    )
    .returning({ follower_id: follows.follower_id });
  if (updated[0] && body.accept) {
    await db.update(profiles).set({ followers_count: sql`${profiles.followers_count} + 1` }).where(eq(profiles.id, user.id));
    await db
      .update(profiles)
      .set({ following_count: sql`${profiles.following_count} + 1` })
      .where(eq(profiles.id, body.requester_profile_id));
    publish(body.requester_profile_id, 'follow.accepted', { follower_id: user.id });
  }
  return c.json(ok({ accepted: body.accept && updated.length > 0 }));
});

router.post('/follows/:id/follow', async (c) => {
  const user = await requireAuth(c);
  const targetId = uuid.parse(c.req.param('id'));
  const target = await profileRow(targetId);
  if (!target || target.profile_visibility !== 'public') {
    throw fail('FOLLOW_REQUIRED', 'This profile requires a follow request.', 409);
  }
  const inserted = await db
    .insert(follows)
    .values({ follower_id: user.id, followed_id: targetId, status: 'accepted' })
    .onConflictDoUpdate({
      target: [follows.follower_id, follows.followed_id],
      set: { status: 'accepted' },
    })
    .returning({ follower_id: follows.follower_id });
  if (inserted[0]) publish(targetId, 'follow.accepted', { follower_id: user.id });
  return c.json(ok({ following: true }));
});

router.post('/follows/:id/unfollow', async (c) => {
  const user = await requireAuth(c);
  const targetId = uuid.parse(c.req.param('id'));
  const deleted = await db
    .delete(follows)
    .where(and(eq(follows.follower_id, user.id), eq(follows.followed_id, targetId)))
    .returning({ followed_id: follows.followed_id });
  if (deleted[0]) {
    await db.update(profiles).set({ followers_count: sql`${profiles.followers_count} - 1` }).where(eq(profiles.id, targetId));
    await db.update(profiles).set({ following_count: sql`${profiles.following_count} - 1` }).where(eq(profiles.id, user.id));
  }
  return c.json(ok({ following: false }));
});

router.get('/follows/is-following/:id', async (c) => {
  const user = await requireAuth(c);
  const targetId = uuid.parse(c.req.param('id'));
  const rows = await db
    .select({ status: follows.status })
    .from(follows)
    .where(and(eq(follows.follower_id, user.id), eq(follows.followed_id, targetId)))
    .limit(1);
  return c.json(ok({ following: rows[0]?.status === 'accepted', status: rows[0]?.status ?? null }));
});

router.get('/people/suggested', async (c) => {
  const user = await requireAuth(c);
  const query = parsePagination(c);
  const rows = await db
    .select({
      id: profiles.id,
      username: profiles.username,
      display_name: profiles.display_name,
      avatar_url: profiles.avatar_url,
      is_minor: profiles.is_minor,
      profile_visibility: profiles.profile_visibility,
      account_status: profiles.account_status,
      followers_count: profiles.followers_count,
      following_count: profiles.following_count,
      posts_count: profiles.posts_count,
    })
    .from(profiles)
    .where(
      and(
        ne(profiles.id, user.id),
        eq(profiles.account_status, 'active'),
        sql`NOT EXISTS (SELECT 1 FROM ${blocks} WHERE ${blocks.blocker_id} = ${user.id} AND ${blocks.blocked_id} = ${profiles.id})`,
        sql`NOT EXISTS (SELECT 1 FROM ${blocks} WHERE ${blocks.blocker_id} = ${profiles.id} AND ${blocks.blocked_id} = ${user.id})`,
        sql`NOT EXISTS (SELECT 1 FROM ${follows} WHERE ${follows.follower_id} = ${user.id} AND ${follows.followed_id} = ${profiles.id})`,
      ),
    )
    .orderBy(desc(profiles.followers_count))
    .limit(query.limit)
    .offset(query.offset);
  const urls = await signKeys(rows.flatMap((row) => (row.avatar_url ? [row.avatar_url] : [])));
  return c.json(
    ok({
      people: await Promise.all(rows.map((row) => signedProfile(row, urls))),
      page: pageInfo(query, rows.length),
    }),
  );
});

router.get('/search', async (c) => {
  const query = readQuery(c, paginationSchema.extend({ q: z.string().min(1).max(100) }));
  const pattern = `%${query.q.replace(/[\\%_]/g, '\\$&')}%`;
  const people = await db
    .select({
      id: profiles.id,
      username: profiles.username,
      display_name: profiles.display_name,
      avatar_url: profiles.avatar_url,
      is_minor: profiles.is_minor,
      profile_visibility: profiles.profile_visibility,
      account_status: profiles.account_status,
      followers_count: profiles.followers_count,
      following_count: profiles.following_count,
      posts_count: profiles.posts_count,
    })
    .from(profiles)
    .where(and(eq(profiles.account_status, 'active'), or(sql`${profiles.username} ILIKE ${pattern}`, sql`${profiles.display_name} ILIKE ${pattern}`)))
    .limit(Math.min(query.limit, 20));
  const postRows = await db
    .select(postSelection)
    .from(posts)
    .where(and(publicPostCondition, sql`${posts.caption} ILIKE ${pattern}`))
    .limit(Math.min(query.limit, 20));
  const tagRows = await db
    .select({ id: hashtags.id, tag: hashtags.tag })
    .from(hashtags)
    .where(sql`${hashtags.tag} ILIKE ${pattern}`)
    .limit(20);
  const urls = await postKeys(postRows.map((row) => row.id));
  const avatarUrls = await signKeys(people.flatMap((row) => (row.avatar_url ? [row.avatar_url] : [])));
  return c.json(
    ok({
      people: await Promise.all(people.map((row) => signedProfile(row, avatarUrls))),
      posts: await Promise.all(postRows.map((row) => serializePost(row, urls))),
      hashtags: tagRows,
    }),
  );
});

async function reelyxFeed(condition: ReturnType<typeof and>, limit: number, offset: number) {
  return db
    .select({
      id: reelyx_videos.id,
      creator_id: reelyx_videos.creator_id,
      storage_key: reelyx_videos.storage_key,
      poster_key: reelyx_videos.poster_key,
      caption: reelyx_videos.caption,
      audio: reelyx_videos.audio,
      duration_seconds: reelyx_videos.duration_seconds,
      is_featured: reelyx_videos.is_featured,
      like_count: reelyx_videos.like_count,
      comment_count: reelyx_videos.comment_count,
      view_count: reelyx_videos.view_count,
      share_count: reelyx_videos.share_count,
      save_count: reelyx_videos.save_count,
      created_at: reelyx_videos.created_at,
    })
    .from(reelyx_videos)
    .leftJoin(posts, eq(posts.id, reelyx_videos.post_id))
    .where(
      and(
        isNull(reelyx_videos.deleted_at),
        eq(reelyx_videos.processing_status, 'ready'),
        eq(reelyx_videos.visibility, 'public'),
        condition,
      ),
    )
    .orderBy(desc(reelyx_videos.created_at))
    .limit(limit)
    .offset(offset);
}

async function serializeVideo(row: ReelyxRow) {
  const creator = await profileRow(row.creator_id);
  const urls = await signKeys([row.storage_key, row.poster_key, ...(creator?.avatar_url ? [creator.avatar_url] : [])]);
  return {
    id: row.id,
    caption: row.caption,
    audio: row.audio,
    duration_seconds: row.duration_seconds,
    is_featured: row.is_featured,
    like_count: row.like_count,
    comment_count: row.comment_count,
    view_count: row.view_count,
    share_count: row.share_count,
    save_count: row.save_count,
    created_at: row.created_at.toISOString(),
    video_url: urls[row.storage_key] ?? null,
    poster_url: row.poster_key ? (urls[row.poster_key] ?? null) : null,
    creator: await signedProfile(creator, urls),
  };
}

type ReelyxRow = {
  id: string;
  creator_id: string;
  storage_key: string;
  poster_key: string | null;
  caption: string | null;
  audio: string | null;
  duration_seconds: number | null;
  is_featured: boolean;
  like_count: number;
  comment_count: number;
  view_count: number;
  share_count: number;
  save_count: number;
  created_at: Date;
};

router.get('/reelyx/feed', async (c) => {
  const query = parsePagination(c);
  const rows = await reelyxFeed(
    or(isNull(posts.id), eq(posts.sensitive_review_status, 'safe')),
    query.limit,
    query.offset,
  );
  return c.json(
    ok({
      videos: await Promise.all(rows.map((row) => serializeVideo(row))),
      page: pageInfo(query, rows.length),
    }),
  );
});

router.get('/reelyx/:id', async (c) => {
  const user = await getOptionalUser(c);
  const videoId = uuid.parse(c.req.param('id'));
  const rows = await db
    .select({
      id: reelyx_videos.id,
      creator_id: reelyx_videos.creator_id,
      storage_key: reelyx_videos.storage_key,
      poster_key: reelyx_videos.poster_key,
      caption: reelyx_videos.caption,
      audio: reelyx_videos.audio,
      duration_seconds: reelyx_videos.duration_seconds,
      is_featured: reelyx_videos.is_featured,
      like_count: reelyx_videos.like_count,
      comment_count: reelyx_videos.comment_count,
      view_count: reelyx_videos.view_count,
      share_count: reelyx_videos.share_count,
      save_count: reelyx_videos.save_count,
      created_at: reelyx_videos.created_at,
      visibility: reelyx_videos.visibility,
      processing_status: reelyx_videos.processing_status,
      sensitive_review_status: posts.sensitive_review_status,
    })
    .from(reelyx_videos)
    .leftJoin(posts, eq(posts.id, reelyx_videos.post_id))
    .where(and(eq(reelyx_videos.id, videoId), isNull(reelyx_videos.deleted_at)))
    .limit(1);
  const row = rows[0];
  if (
    !row ||
    row.processing_status !== 'ready' ||
    (row.sensitive_review_status !== null && row.sensitive_review_status !== 'safe') ||
    (row.visibility !== 'public' && row.creator_id !== user?.id)
  ) {
    throw fail('NOT_FOUND', 'Video not found.', 404);
  }
  return c.json(ok(await serializeVideo(row)));
});

router.get('/reelyx/:id/comments', async (c) => {
  const query = parsePagination(c);
  const videoId = uuid.parse(c.req.param('id'));
  const rows = await db
    .select({
      id: reelyx_comments.id,
      body: reelyx_comments.body,
      author_id: reelyx_comments.author_id,
      created_at: reelyx_comments.created_at,
    })
    .from(reelyx_comments)
    .where(and(eq(reelyx_comments.video_id, videoId), isNull(reelyx_comments.deleted_at)))
    .orderBy(desc(reelyx_comments.created_at))
    .limit(query.limit)
    .offset(query.offset);
  const authors = await Promise.all(rows.map((row) => profileRow(row.author_id)));
  const urls = await signKeys(authors.flatMap((author) => (author?.avatar_url ? [author.avatar_url] : [])));
  return c.json(
    ok({
      comments: await Promise.all(
        rows.map(async (row, index) => ({
          id: row.id,
          body: row.body,
          created_at: row.created_at.toISOString(),
          author: await signedProfile(authors[index] ?? null, urls),
        })),
      ),
      page: pageInfo(query, rows.length),
    }),
  );
});

router.post('/reelyx/:id/comments', async (c) => {
  const user = await requireAuth(c);
  const body = await readJson(c, z.object({ body: z.string().min(1).max(2000) }));
  const videoId = uuid.parse(c.req.param('id'));
  const video = await db
    .select({ creator_id: reelyx_videos.creator_id, visibility: reelyx_videos.visibility })
    .from(reelyx_videos)
    .where(eq(reelyx_videos.id, videoId))
    .limit(1);
  if (!video[0] || (video[0].visibility !== 'public' && video[0].creator_id !== user.id)) {
    throw fail('NOT_FOUND', 'Video not found.', 404);
  }
  const inserted = await db
    .insert(reelyx_comments)
    .values({ video_id: videoId, author_id: user.id, body: body.body })
    .returning({ id: reelyx_comments.id });
  await db
    .update(reelyx_videos)
    .set({ comment_count: sql`${reelyx_videos.comment_count} + 1` })
    .where(eq(reelyx_videos.id, videoId));
  publish(video[0].creator_id, 'reelyx.comment', { video_id: videoId, comment_id: inserted[0]!.id });
  return c.json(ok({ id: inserted[0]!.id }), 201);
});

router.post('/reelyx/:id/like', async (c) => {
  const user = await requireAuth(c);
  const videoId = uuid.parse(c.req.param('id'));
  const inserted = await db
    .insert(reelyx_likes)
    .values({ video_id: videoId, user_id: user.id })
    .onConflictDoNothing()
    .returning({ video_id: reelyx_likes.video_id });
  if (inserted[0]) {
    await db
      .update(reelyx_videos)
      .set({ like_count: sql`${reelyx_videos.like_count} + 1` })
      .where(eq(reelyx_videos.id, videoId));
  }
  return c.json(ok({ liked: inserted.length > 0 }));
});

router.get('/notifications', async (c) => {
  const user = await requireAuth(c);
  const query = parsePagination(c);
  const rows = await db
    .select({
      id: notifications.id,
      type: notifications.type,
      title: notifications.title,
      body: notifications.body,
      data: notifications.data,
      read_at: notifications.read_at,
      created_at: notifications.created_at,
    })
    .from(notifications)
    .where(eq(notifications.user_id, user.id))
    .orderBy(desc(notifications.created_at))
    .limit(query.limit)
    .offset(query.offset);
  return c.json(
    ok({
      notifications: rows.map((row) => ({
        ...row,
        created_at: row.created_at.toISOString(),
        read_at: row.read_at?.toISOString() ?? null,
      })),
      page: pageInfo(query, rows.length),
    }),
  );
});

router.post('/notifications/:id/read', async (c) => {
  const user = await requireAuth(c);
  const id = uuid.parse(c.req.param('id'));
  await db
    .update(notifications)
    .set({ read_at: new Date() })
    .where(and(eq(notifications.id, id), eq(notifications.user_id, user.id), isNull(notifications.read_at)));
  return c.json(ok({ read: true }));
});

router.post('/notifications/read-all', async (c) => {
  const user = await requireAuth(c);
  await db
    .update(notifications)
    .set({ read_at: new Date() })
    .where(and(eq(notifications.user_id, user.id), isNull(notifications.read_at)));
  return c.json(ok({ read: true }));
});

const conversationRowSchema = z.object({
  id: z.string().uuid(),
  created_at: z.coerce.date(),
  updated_at: z.coerce.date(),
  peer_id: z.string().uuid().nullable(),
  peer_username: z.string().nullable(),
  peer_display_name: z.string().nullable(),
  peer_avatar_key: z.string().nullable(),
  last_message: z.string().nullable(),
  unread_count: z.coerce.number().int().nonnegative(),
});

router.get('/conversations', async (c) => {
  const user = await requireAuth(c);
  const query = parsePagination(c);
  const result = await pool.query<Record<string, unknown>>(
    `SELECT c.id,
            c.created_at,
            c.updated_at,
            peer.id AS peer_id,
            peer.username AS peer_username,
            peer.display_name AS peer_display_name,
            peer.avatar_url AS peer_avatar_key,
            (SELECT m.body FROM messages m WHERE m.conversation_id = c.id ORDER BY m.created_at DESC LIMIT 1) AS last_message,
            (SELECT COUNT(*)::int FROM messages m
              JOIN conversation_members cm ON cm.conversation_id = c.id AND cm.user_id = $1
              WHERE m.conversation_id = c.id AND m.sender_id <> $1
                AND (cm.last_read_at IS NULL OR m.created_at > cm.last_read_at)) AS unread_count
       FROM conversations c
       JOIN conversation_members mine ON mine.conversation_id = c.id AND mine.user_id = $1
       LEFT JOIN conversation_members other ON other.conversation_id = c.id AND other.user_id <> $1
       LEFT JOIN profiles peer ON peer.id = other.user_id
      ORDER BY c.updated_at DESC
      LIMIT $2 OFFSET $3`,
    [user.id, query.limit, query.offset],
  );
  const rows = result.rows.map((row) => conversationRowSchema.parse(row));
  const urls = await signKeys(rows.flatMap((row) => (row.peer_avatar_key ? [row.peer_avatar_key] : [])));
  return c.json(
    ok({
      conversations: rows.map((row) => ({
        id: row.id,
        created_at: row.created_at.toISOString(),
        updated_at: row.updated_at.toISOString(),
        peer: row.peer_id
          ? {
              id: row.peer_id,
              username: row.peer_username,
              display_name: row.peer_display_name,
              avatar_url: row.peer_avatar_key ? (urls[row.peer_avatar_key] ?? null) : null,
            }
          : null,
        last_message: row.last_message,
        unread_count: row.unread_count,
      })),
      page: pageInfo(query, rows.length),
    }),
  );
});

router.post('/conversations', async (c) => {
  const user = await requireAuth(c);
  const body = await readJson(c, z.object({ peer_profile_id: uuid }));
  if (body.peer_profile_id === user.id) throw fail('INVALID_TARGET', 'You cannot message yourself.', 400);
  const existing = await pool.query<{ id: string }>(
    `SELECT c.id FROM conversations c
      JOIN conversation_members a ON a.conversation_id = c.id AND a.user_id = $1
      JOIN conversation_members b ON b.conversation_id = c.id AND b.user_id = $2
      LIMIT 1`,
    [user.id, body.peer_profile_id],
  );
  if (existing.rows[0]) return c.json(ok({ id: existing.rows[0].id }));
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const inserted = await client.query<{ id: string }>(
      'INSERT INTO conversations (created_at, updated_at) VALUES (NOW(), NOW()) RETURNING id',
    );
    const conversationId = inserted.rows[0]!.id;
    await client.query(
      'INSERT INTO conversation_members (conversation_id, user_id) VALUES ($1, $2), ($1, $3)',
      [conversationId, user.id, body.peer_profile_id],
    );
    await client.query('COMMIT');
    return c.json(ok({ id: conversationId }), 201);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
});

const messageRowSchema = z.object({
  id: z.string().uuid(),
  conversation_id: z.string().uuid(),
  sender_id: z.string().uuid(),
  body: z.string(),
  created_at: z.coerce.date(),
});

router.get('/conversations/:id/messages', async (c) => {
  const user = await requireAuth(c);
  const query = parsePagination(c);
  const conversationId = uuid.parse(c.req.param('id'));
  const member = await pool.query<{ user_id: string }>(
    'SELECT user_id FROM conversation_members WHERE conversation_id = $1 AND user_id = $2 LIMIT 1',
    [conversationId, user.id],
  );
  if (!member.rows[0]) throw fail('FORBIDDEN', 'You are not a member of this conversation.', 403);
  const result = await pool.query<Record<string, unknown>>(
    `SELECT id, conversation_id, sender_id, body, created_at
       FROM messages WHERE conversation_id = $1
      ORDER BY created_at DESC LIMIT $2 OFFSET $3`,
    [conversationId, query.limit, query.offset],
  );
  await pool.query(
    'UPDATE conversation_members SET last_read_at = NOW() WHERE conversation_id = $1 AND user_id = $2',
    [conversationId, user.id],
  );
  const rows = result.rows.map((row) => messageRowSchema.parse(row));
  return c.json(
    ok({
      messages: rows.map((row) => ({
        ...row,
        created_at: row.created_at.toISOString(),
      })),
      page: pageInfo(query, rows.length),
    }),
  );
});

router.post('/conversations/:id/messages', async (c) => {
  const user = await requireAuth(c);
  const body = await readJson(c, z.object({ body: z.string().min(1).max(4000) }));
  const conversationId = uuid.parse(c.req.param('id'));
  const members = await pool.query<{ user_id: string }>(
    'SELECT user_id FROM conversation_members WHERE conversation_id = $1',
    [conversationId],
  );
  if (!members.rows.some((row) => row.user_id === user.id)) {
    throw fail('FORBIDDEN', 'You are not a member of this conversation.', 403);
  }
  const result = await pool.query<Record<string, unknown>>(
    `INSERT INTO messages (conversation_id, sender_id, body, created_at)
     VALUES ($1, $2, $3, NOW()) RETURNING id, conversation_id, sender_id, body, created_at`,
    [conversationId, user.id, body.body],
  );
  await pool.query('UPDATE conversations SET updated_at = NOW() WHERE id = $1', [conversationId]);
  const message = messageRowSchema.parse(result.rows[0]);
  for (const member of members.rows) {
    publish(member.user_id, 'message.created', {
      conversation_id: conversationId,
      message_id: message.id,
    });
  }
  return c.json(
    ok({ ...message, created_at: message.created_at.toISOString() }),
    201,
  );
});

async function getOptionalUser(c: Parameters<typeof requireAuth>[0]) {
  return getSessionUser(c.req.raw);
}

export default router;
