import type { Id } from '../../convex/_generated/dataModel';
import { api, type BackendClient } from './convex';
import { createSignedUrls } from './media';

export type PostAuthor = {
  id: string;
  username: string;
  display_name: string;
  avatar_url: string | null;
};

export type FeedPost = {
  id: string;
  caption: string;
  media_type: 'photo' | 'video';
  /** Convex file storage id of the photo/video. */
  media_key: string;
  /** Convex file storage id of the video poster image. */
  thumbnail_key: string | null;
  topic: string | null;
  created_at: string;
  author: PostAuthor | null;
  like_count: number;
  comment_count: number;
  liked?: boolean;
  saved?: boolean;
  media_url?: string;
  poster_url?: string;
};

export type PostRow = {
  id: string;
  caption: string;
  media_type: 'image' | 'video';
  media_storage_id: string;
  thumbnail_storage_id: string | null;
  topic: string | null;
  created_at: string;
  author: PostAuthor | null;
  like_count: number;
  comment_count: number;
  liked: boolean;
  saved: boolean;
};

function mapPost(row: PostRow): FeedPost {
  return {
    id: row.id,
    caption: row.caption,
    media_type: row.media_type === 'video' ? 'video' : 'photo',
    media_key: row.media_storage_id,
    thumbnail_key: row.thumbnail_storage_id ?? null,
    topic: row.topic,
    created_at: row.created_at,
    author: row.author,
    like_count: row.like_count,
    comment_count: row.comment_count,
    liked: row.liked,
    saved: row.saved,
  };
}

export function asUserId(value: string): Id<'users'> {
  return value as Id<'users'>;
}

export function asPostId(value: string): Id<'posts'> {
  return value as Id<'posts'>;
}

function requireClient(client: BackendClient | null): BackendClient {
  if (!client) throw new Error('Connect a Convex project in .env to load TachiReel.');
  return client;
}

export async function signPaths(
  client: BackendClient,
  paths: (string | null | undefined)[],
): Promise<Record<string, string>> {
  return createSignedUrls(client, 'post-media', paths);
}

export async function attachMedia(client: BackendClient, posts: FeedPost[]): Promise<FeedPost[]> {
  if (posts.length === 0) return posts;
  const urls = await signPaths(client, posts.flatMap((post) => [post.media_key, post.thumbnail_key]));
  return posts.map((post) => ({
    ...post,
    media_url: urls[post.media_key],
    poster_url: post.thumbnail_key ? urls[post.thumbnail_key] : undefined,
  }));
}

export type FollowRequest = {
  follower_id: string;
  display_name: string;
  username: string;
  avatar_url: string | null;
  created_at: string;
};

export type Follower = {
  follower_id: string;
  display_name: string;
  username: string;
  avatar_url: string | null;
  followed_at: string;
};

export type FollowListPerson = {
  user_id: string;
  display_name: string;
  username: string;
  avatar_url: string | null;
  bio: string | null;
  profile_visibility: 'public' | 'followers' | 'private';
  is_minor: boolean;
  followed_at: string;
  viewer_follow_state: FollowState;
  total_count: number;
};

export type FollowState = 'self' | 'following' | 'requested' | 'none';

export async function fetchFollowingIds(client: BackendClient, userId: string): Promise<string[]> {
  return (await client.query(api.follows.getFollowingIds, { userId: asUserId(userId) })) as string[];
}

export async function fetchFollowStates(
  client: BackendClient,
  _followerId: string,
  followedIds: string[],
): Promise<Record<string, FollowState>> {
  const ids = [...new Set(followedIds.filter(Boolean))];
  if (ids.length === 0) return {};
  return (await client.query(api.follows.states, {
    ids: ids.map(asUserId),
  })) as Record<string, FollowState>;
}

export async function fetchFollowState(client: BackendClient, userId: string): Promise<FollowState> {
  return (await client.query(api.follows.state, { userId: asUserId(userId) })) as FollowState;
}

export async function fetchFollowRequests(client: BackendClient): Promise<FollowRequest[]> {
  return (await client.query(api.follows.myRequests, {})) as FollowRequest[];
}

export async function respondToFollowRequest(
  client: BackendClient,
  followerId: string,
  accept: boolean,
): Promise<void> {
  await client.mutation(api.follows.respond, { followerId: asUserId(followerId), accept });
}

export async function fetchFeed(
  client: BackendClient | null,
  options: {
    userId: string;
    mode: 'For you' | 'Following';
    limit?: number;
    authorId?: string;
    /** `_creationTime` cursor for the next (older) page. */
    before?: number;
  },
): Promise<FeedPost[]> {
  const active = requireClient(client);
  const rows = (await active.query(api.posts.feed, {
    mode: options.mode,
    limit: options.limit ?? 30,
    ...(options.authorId ? { authorId: asUserId(options.authorId) } : {}),
    ...(options.before !== undefined ? { before: options.before } : {}),
  })) as PostRow[];
  return attachMedia(active, rows.map(mapPost));
}

/** Map raw feed rows and attach fresh signed media URLs. */
export async function mapFeedRows(
  client: BackendClient,
  rows: PostRow[],
): Promise<FeedPost[]> {
  return attachMedia(client, rows.map(mapPost));
}

export async function fetchLikedIds(
  client: BackendClient,
  _userId: string,
  postIds: string[],
): Promise<Set<string>> {
  if (postIds.length === 0) return new Set();
  const ids = (await client.query(api.posts.likedIds, {
    postIds: postIds.map(asPostId),
  })) as string[];
  return new Set(ids);
}

export async function fetchSavedIds(
  client: BackendClient,
  _userId: string,
  postIds?: string[],
): Promise<Set<string>> {
  const ids = (await client.query(api.posts.savedIds, {
    ...(postIds?.length ? { postIds: postIds.map(asPostId) } : {}),
  })) as string[];
  return new Set(ids);
}

export async function fetchSavedPosts(client: BackendClient | null, _userId: string): Promise<FeedPost[]> {
  const active = requireClient(client);
  const rows = (await active.query(api.posts.saved, {})) as PostRow[];
  return attachMedia(active, rows.map(mapPost));
}

export async function toggleSaved(
  client: BackendClient,
  _userId: string,
  postId: string,
  saved: boolean,
): Promise<void> {
  await client.mutation(api.posts.toggleSave, { postId: asPostId(postId), saved });
}

export async function toggleLike(
  client: BackendClient,
  _userId: string,
  postId: string,
  liked: boolean,
): Promise<{ liked: boolean; likeCount: number }> {
  return (await client.mutation(api.posts.toggleLike, {
    postId: asPostId(postId),
    liked,
  })) as { liked: boolean; likeCount: number };
}

export async function fetchSuggestedPeople(
  client: BackendClient | null,
  _userId: string,
  limit = 4,
): Promise<(PostAuthor & { bio: string | null })[]> {
  const active = requireClient(client);
  return (await active.query(api.follows.suggested, { limit })) as (PostAuthor & {
    bio: string | null;
  })[];
}

export async function followUser(
  client: BackendClient,
  followedId: string,
): Promise<'following' | 'requested'> {
  return (await client.mutation(api.follows.follow, {
    followedId: asUserId(followedId),
  })) as 'following' | 'requested';
}

export async function unfollowUser(client: BackendClient, followedId: string): Promise<void> {
  await client.mutation(api.follows.unfollow, { followedId: asUserId(followedId) });
}

export async function cancelFollowRequest(client: BackendClient, followedId: string): Promise<void> {
  await client.mutation(api.follows.cancelRequest, { followedId: asUserId(followedId) });
}

/** Follower/following/post counts for the signed-in creator. */
export async function fetchMyStats(client: BackendClient | null): Promise<{
  posts: number;
  followers: number;
  following: number;
  reelyx: number;
  likes: number;
  comments: number;
  views: number;
}> {
  const active = requireClient(client);
  return (await active.query(api.posts.myStats, {})) as {
    posts: number;
    followers: number;
    following: number;
    reelyx: number;
    likes: number;
    comments: number;
    views: number;
  };
}

/** Follower/following counts for any set of users. */
export async function fetchCreatorStats(
  client: BackendClient,
  userIds: string[],
): Promise<Record<string, { follower_count: number; following_count: number }>> {
  if (userIds.length === 0) return {};
  return (await client.query(api.follows.creatorStats, {
    ids: userIds.map(asUserId),
  })) as Record<string, { follower_count: number; following_count: number }>;
}

/** People the given user follows (the Home "circle" row). */
export async function fetchFollowingPeople(
  client: BackendClient,
  userId: string,
  limit = 12,
): Promise<PostAuthor[]> {
  const rows = (await client.query(api.follows.profileFollowing, {
    profileId: asUserId(userId),
    limit,
    offset: 0,
  })) as FollowListPerson[];
  return rows.map((row) => ({
    id: row.user_id,
    username: row.username,
    display_name: row.display_name,
    avatar_url: row.avatar_url,
  }));
}

export async function fetchFollowers(client: BackendClient): Promise<Follower[]> {
  return (await client.query(api.follows.myFollowers, { limit: 100, offset: 0 })) as Follower[];
}

export async function removeFollower(client: BackendClient, followerId: string): Promise<void> {
  await client.mutation(api.follows.removeFollower, { followerId: asUserId(followerId) });
}

const FOLLOW_LIST_PAGE = 30;

export async function fetchProfileFollowers(
  client: BackendClient,
  profileId: string,
  options?: { limit?: number; offset?: number },
): Promise<FollowListPerson[]> {
  return (await client.query(api.follows.profileFollowers, {
    profileId: asUserId(profileId),
    limit: options?.limit ?? FOLLOW_LIST_PAGE,
    offset: options?.offset ?? 0,
  })) as FollowListPerson[];
}

export async function fetchProfileFollowing(
  client: BackendClient,
  profileId: string,
  options?: { limit?: number; offset?: number },
): Promise<FollowListPerson[]> {
  return (await client.query(api.follows.profileFollowing, {
    profileId: asUserId(profileId),
    limit: options?.limit ?? FOLLOW_LIST_PAGE,
    offset: options?.offset ?? 0,
  })) as FollowListPerson[];
}

export async function isFollowing(
  client: BackendClient,
  followerId: string,
  followedId: string,
): Promise<boolean> {
  return (await client.query(api.follows.isFollowing, {
    followerId: asUserId(followerId),
    followedId: asUserId(followedId),
  })) as boolean;
}
