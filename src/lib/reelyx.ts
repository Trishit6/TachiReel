import type { BackendClient } from './backend';
import { api } from './backend';
import { DEMO_POSTS, DEMO_REELYX, DEMO_REELYX_COMMENTS } from './demo-data';
import { createSignedUrls } from './media';
import {
  fetchFollowStates,
  fetchLikedIds,
  fetchSavedIds,
  followUser,
  cancelFollowRequest,
  toggleLike,
  toggleSaved,
  unfollowUser,
  asPostId,
} from './posts';

export type ReelyxAuthor = {
  id?: string | null;
  username: string;
  display_name: string;
  avatar_url: string | null;
};

export type ReelyxVideo = {
  id: string;
  author: ReelyxAuthor;
  caption: string;
  audio: string;
  video: string;
  poster?: string;
  like_count: number;
  comment_count: number;
  view_count?: number;
  share_count?: number;
};

export type ReelyxComment = {
  id: string;
  author: ReelyxAuthor;
  body: string;
  created_at: string;
  pending?: boolean;
};

export type ReelyxPage = { items: ReelyxVideo[]; nextOffset: number | null };

export const REELYX_PAGE_SIZE = 4;

const FALLBACK_AUTHOR: ReelyxAuthor = {
  id: null,
  username: 'tachireel',
  display_name: 'TachiReel',
  avatar_url: null,
};

type VideoRow = {
  id: string;
  caption: string;
  media_storage_id: string;
  thumbnail_storage_id: string | null;
  created_at: string;
  author: ReelyxAuthor | null;
  like_count: number;
  comment_count: number;
  view_count: number;
  share_count: number;
};

type CommentRow = {
  id: string;
  body: string;
  created_at: string;
  author: ReelyxAuthor | null;
};

function uniqueById(items: ReelyxVideo[]): ReelyxVideo[] {
  return [...new Map(items.map((item) => [item.id, item])).values()];
}

function demoVideo(item: (typeof DEMO_REELYX)[number]): ReelyxVideo {
  return {
    id: item.id,
    author: item.author,
    caption: item.caption,
    audio: item.audio,
    video: item.video,
    poster: item.poster,
    like_count: item.like_count,
    comment_count: item.comment_count,
  };
}

async function toVideo(client: BackendClient, row: VideoRow): Promise<ReelyxVideo | null> {
  const urls = await createSignedUrls(client, 'post-media', [
    row.media_storage_id,
    row.thumbnail_storage_id,
  ]);
  const video = urls[row.media_storage_id];
  if (!video) return null;
  const author = row.author ?? FALLBACK_AUTHOR;
  return {
    id: row.id,
    author,
    caption: row.caption,
    audio: `original audio · ${author.username || 'tachireel'}`,
    video,
    poster: row.thumbnail_storage_id ? urls[row.thumbnail_storage_id] : undefined,
    like_count: row.like_count,
    comment_count: row.comment_count,
    view_count: row.view_count,
    share_count: row.share_count,
  };
}

export type ReelyxCreatorStats = { follower_count: number; following_count: number };

export async function fetchReelyxCreatorStats(
  client: BackendClient | null,
  authorIds: (string | null | undefined)[],
): Promise<Record<string, ReelyxCreatorStats>> {
  const ids = [...new Set(authorIds.filter((id): id is string => Boolean(id)))];
  if (!client || ids.length === 0) return {};
  return (await client.query(api.follows.creatorStats, {
    ids: ids as never[],
  })) as Record<string, ReelyxCreatorStats>;
}

export async function fetchReelyxPage(options: {
  client: BackendClient | null;
  offset: number;
  limit?: number;
  /** Reels the caller already holds, so a page never repeats one. */
  excludeIds?: string[];
}): Promise<ReelyxPage> {
  const limit = options.limit ?? REELYX_PAGE_SIZE;
  const excludeIds = options.excludeIds ?? [];
  const offset = Math.max(0, options.offset);

  if (!options.client) {
    const known = new Set(excludeIds);
    const remaining = DEMO_REELYX.filter((item) => !known.has(item.id));
    const items = remaining.slice(offset, offset + limit).map(demoVideo);
    return { items, nextOffset: offset + limit < remaining.length ? offset + limit : null };
  }

  const page = (await options.client.query(api.reelyx.videos, {
    offset,
    limit,
    ...(excludeIds.length > 0 ? { excludeIds: excludeIds as never[] } : {}),
  })) as {
    items: VideoRow[];
    nextOffset: number | null;
  };
  const resolved = await Promise.all(page.items.map((row) => toVideo(options.client!, row)));
  return { items: uniqueById(resolved.filter((item): item is ReelyxVideo => Boolean(item))), nextOffset: page.nextOffset };
}

/** Load one exact video by id so deep links never resolve to a neighbour. */
export async function fetchReelyxVideoById(options: {
  client: BackendClient | null;
  id: string;
}): Promise<ReelyxVideo | null> {
  const demo = DEMO_REELYX.find((item) => item.id === options.id);
  if (demo) return demoVideo(demo);
  const demoPost = DEMO_POSTS.find((post) => post.id === options.id && post.media_type === 'video');
  if (demoPost) {
    return {
      id: demoPost.id,
      author: demoPost.author,
      caption: demoPost.caption,
      audio: `original audio · ${demoPost.author.username}`,
      video: demoPost.media_url ?? '',
      poster: demoPost.poster_url,
      like_count: demoPost.like_count,
      comment_count: demoPost.comment_count,
    };
  }
  if (!options.client) return null;

  const row = (await options.client.query(api.reelyx.videoById, {
    id: asPostId(options.id),
  })) as VideoRow | null;
  if (!row) return null;
  return toVideo(options.client, row);
}

export async function fetchReelyxComments(options: {
  client: BackendClient | null;
  videoId: string;
}): Promise<ReelyxComment[]> {
  if (!options.client) {
    return (DEMO_REELYX_COMMENTS[options.videoId] ?? []).map((comment) => ({
      id: comment.id,
      author: comment.author,
      body: comment.body,
      created_at: comment.created_at,
    }));
  }
  const rows = (await options.client.query(api.comments.list, {
    postId: asPostId(options.videoId),
    limit: 200,
  })) as CommentRow[];
  return rows.map((row) => ({
    id: row.id,
    author: row.author ?? FALLBACK_AUTHOR,
    body: row.body,
    created_at: row.created_at,
  }));
}

export async function addReelyxComment(options: {
  client: BackendClient | null;
  videoId: string;
  userId: string;
  profile: ReelyxAuthor;
  body: string;
}): Promise<ReelyxComment> {
  const body = options.body.trim();
  if (!body) throw new Error('Write a comment before sending.');
  if (body.length > 1000) throw new Error('Comments must be 1,000 characters or fewer.');

  if (!options.client) {
    return {
      id: `demo-comment-${Date.now()}`,
      author: options.profile,
      body,
      created_at: new Date().toISOString(),
    };
  }

  const id = (await options.client.mutation(api.comments.create, {
    postId: asPostId(options.videoId),
    body,
  })) as string;
  return {
    id,
    author: options.profile,
    body,
    created_at: new Date().toISOString(),
  };
}

export type ReelyxMetrics = { view_count: number; share_count: number };

export async function fetchReelyxMetrics(
  client: BackendClient | null,
  videoIds: string[],
): Promise<Record<string, ReelyxMetrics>> {
  const ids = [...new Set(videoIds.filter(Boolean))];
  if (!client || ids.length === 0) return {};
  return (await client.query(api.reelyx.metrics, {
    postIds: ids.map(asPostId),
  })) as Record<string, ReelyxMetrics>;
}

export async function recordReelyxView(client: BackendClient | null, videoId: string): Promise<void> {
  if (!client) return;
  try {
    await client.mutation(api.reelyx.recordView, { postId: asPostId(videoId) });
  } catch {
    // Anonymous playback logs no view; playback itself must still work.
  }
}

export async function recordReelyxShare(client: BackendClient | null, videoId: string): Promise<void> {
  if (!client) return;
  await client.mutation(api.reelyx.recordShare, { postId: asPostId(videoId) });
}

export const fetchReelyxLikedIds = fetchLikedIds;
export const fetchReelyxSavedIds = fetchSavedIds;
export const fetchReelyxFollowStates = fetchFollowStates;
export const toggleReelyxLike = toggleLike;
export const toggleReelyxSave = toggleSaved;
export const followReelyxCreator = followUser;
export const unfollowReelyxCreator = unfollowUser;
export const cancelReelyxFollowRequest = cancelFollowRequest;
