import type { Id } from '../../convex/_generated/dataModel';
import { api, type BackendClient } from './convex';

export type CreatorStats = {
  followers: number | null;
  following: number | null;
  posts: number | null;
  reelyx: number | null;
  likes: number | null;
  comments: number | null;
  views: number | null;
  unavailable: string[];
};

export type CreatorPost = {
  id: string;
  caption: string;
  media_type: 'photo' | 'video';
  visibility: 'public' | 'followers' | 'private';
  publish_status: 'draft' | 'scheduled' | 'published' | 'failed';
  created_at: string;
  scheduled_for: string | null;
  published_at: string | null;
  like_count: number;
  comment_count: number;
  view_count: number | null;
  is_pinned?: boolean;
};

export async function fetchCreatorStats(client: BackendClient, _userId: string): Promise<CreatorStats> {
  const stats = (await client.query(api.posts.myStats, {})) as {
    followers: number;
    following: number;
    posts: number;
    reelyx: number;
    likes: number;
    comments: number;
    views: number;
  };
  return {
    followers: stats.followers,
    following: stats.following,
    posts: stats.posts,
    reelyx: stats.reelyx,
    likes: stats.likes,
    comments: stats.comments,
    views: stats.views,
    unavailable: [],
  };
}

export async function fetchMyCreatorPosts(client: BackendClient, _userId: string): Promise<CreatorPost[]> {
  const rows = (await client.query(api.posts.myPosts, { limit: 100 })) as {
    id: string;
    caption: string;
    media_type: 'image' | 'video';
    visibility: 'public' | 'followers' | 'private';
    publish_status: 'draft' | 'scheduled' | 'published' | 'failed';
    created_at: string;
    scheduled_for: string | null;
    published_at: string | null;
    like_count: number;
    comment_count: number;
    view_count: number;
  }[];
  return rows.map((row) => ({
    id: row.id,
    caption: row.caption,
    media_type: row.media_type === 'video' ? 'video' : 'photo',
    visibility: row.visibility ?? 'public',
    publish_status: row.publish_status ?? 'published',
    created_at: row.created_at,
    scheduled_for: row.scheduled_for,
    published_at: row.published_at,
    like_count: row.like_count,
    comment_count: row.comment_count,
    view_count: row.view_count,
    is_pinned: Boolean((row as { is_pinned?: boolean }).is_pinned),
  }));
}

export async function updateMyPost(
  client: BackendClient,
  postId: string,
  patch: {
    caption?: string;
    description?: string;
    visibility?: 'public' | 'followers' | 'private';
    scheduled_for?: string | null;
    publish_status?: 'draft' | 'scheduled' | 'published' | 'failed';
    is_pinned?: boolean;
  },
): Promise<void> {
  const scheduled = patch.scheduled_for === undefined
    ? undefined
    : patch.scheduled_for === null
      ? null
      : Date.parse(patch.scheduled_for);
  if (scheduled !== undefined && scheduled !== null && Number.isNaN(scheduled)) {
    throw new Error('That schedule date is not valid.');
  }
  await client.mutation(api.posts.updateMine, {
    postId: postId as Id<'posts'>,
    ...(patch.caption !== undefined ? { caption: patch.caption } : {}),
    ...(patch.visibility !== undefined ? { visibility: patch.visibility } : {}),
    ...(patch.publish_status !== undefined ? { publish_status: patch.publish_status } : {}),
    ...(scheduled !== undefined ? { scheduled_for: scheduled } : {}),
    ...(patch.is_pinned !== undefined ? { is_pinned: patch.is_pinned } : {}),
  });
}

export async function deleteMyPost(client: BackendClient, postId: string): Promise<void> {
  await client.mutation(api.posts.deleteMine, { postId: postId as Id<'posts'> });
}
