import { createSignedUrls } from './media';
import type { NeonClient } from './neon';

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
  media_key: string;
  thumbnail_key: string | null;
  topic: string | null;
  created_at: string;
  author: PostAuthor | null;
  like_count: number;
  comment_count: number;
  media_url?: string;
  poster_url?: string;
};

type RawPost = {
  id: string;
  caption: string;
  media_type: 'photo' | 'video';
  media_key: string;
  thumbnail_key?: string | null;
  topic?: string | null;
  created_at: string;
  author: PostAuthor | null;
  likes: { count: number }[] | null;
  comments: { count: number }[] | null;
};

const SELECT = `
  id,
  caption,
  media_type,
  media_key,
  thumbnail_key,
  topic,
  created_at,
  author:profiles!posts_author_id_fkey(id, username, display_name, avatar_url),
  likes:post_likes(count),
  comments:comments(count)
`;

const LEGACY_SELECT = `
  id,
  caption,
  media_type,
  media_key,
  thumbnail_key,
  created_at,
  author:profiles!posts_author_id_fkey(id, username, display_name, avatar_url),
  likes:post_likes(count),
  comments:comments(count)
`;

function countOf(rows: { count: number }[] | null): number {
  return rows?.[0]?.count ?? 0;
}

function mapPost(row: RawPost): FeedPost {
  return {
    id: row.id,
    caption: row.caption,
    media_type: row.media_type,
    media_key: row.media_key,
    thumbnail_key: row.thumbnail_key ?? null,
    topic: row.topic ?? null,
    created_at: row.created_at,
    author: row.author,
    like_count: countOf(row.likes),
    comment_count: countOf(row.comments),
  };
}

export async function signPaths(client: NeonClient, paths: (string | null | undefined)[]): Promise<Record<string, string>> {
  return createSignedUrls('post-media', paths, 60 * 60);
}

export async function attachMedia(client: NeonClient, posts: FeedPost[]): Promise<FeedPost[]> {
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

export async function fetchFollowingIds(client: NeonClient, userId: string): Promise<string[]> {
  const { data, error } = await client
    .from('follows')
    .select('followed_id')
    .eq('follower_id', userId)
    .eq('status', 'accepted');
  if (error) throw error;
  return (data ?? []).map((row: { followed_id: string }) => row.followed_id);
}

export async function fetchFollowStates(
  client: NeonClient,
  followerId: string,
  followedIds: string[],
): Promise<Record<string, FollowState>> {
  const ids = [...new Set(followedIds.filter(Boolean))];
  if (ids.length === 0) return {};
  const { data, error } = await client
    .from('follows')
    .select('followed_id,status')
    .eq('follower_id', followerId)
    .in('followed_id', ids);
  if (error) throw error;
  const states: Record<string, FollowState> = {};
  for (const row of (data ?? []) as { followed_id: string; status: string }[]) {
    states[row.followed_id] = row.status === 'accepted' ? 'following' : 'requested';
  }
  return states;
}

export async function fetchFollowState(client: NeonClient, userId: string): Promise<FollowState> {
  const { data, error } = await client.rpc('get_follow_state', { p_user_id: userId });
  if (error) throw error;
  const value = typeof data === 'string' ? data : null;
  return value === 'self' || value === 'following' || value === 'requested' ? value : 'none';
}

export async function fetchFollowRequests(client: NeonClient): Promise<FollowRequest[]> {
  const { data, error } = await client.rpc('get_my_follow_requests');
  if (error) throw error;
  return (data ?? []) as FollowRequest[];
}

export async function respondToFollowRequest(
  client: NeonClient,
  followerId: string,
  accept: boolean,
): Promise<void> {
  const { error } = await client.rpc('respond_to_follow_request', {
    p_follower_id: followerId,
    p_accept: accept,
  });
  if (error) throw error;
}

export async function fetchFeed(
  client: NeonClient,
  options: { userId: string; mode: 'For you' | 'Following'; limit?: number; authorId?: string },
): Promise<FeedPost[]> {
  let followingIds: string[] = [];
  if (options.mode === 'Following') {
    followingIds = await fetchFollowingIds(client, options.userId);
    if (followingIds.length === 0) return [];
  }

  const run = async (select: string) => {
    let query = client
      .from('posts')
      .select(select)
      .order('created_at', { ascending: false })
      .limit(options.limit ?? 30);
    if (options.authorId) query = query.eq('author_id', options.authorId);
    else if (options.mode === 'Following') query = query.in('author_id', followingIds);
    return query.returns<RawPost[]>();
  };

  let result = await run(SELECT);
  if (result.error && /topic|thumbnail_key/i.test(result.error.message)) {
    result = await run(LEGACY_SELECT);
  }
  if (result.error) throw result.error;

  return attachMedia(client, (result.data ?? []).map(mapPost));
}

export async function fetchLikedIds(client: NeonClient, userId: string, postIds: string[]): Promise<Set<string>> {
  const { fetchLikedPostIds } = await import('./likes');
  return fetchLikedPostIds(client, userId, postIds);
}

export async function fetchSavedIds(client: NeonClient, userId: string, postIds?: string[]): Promise<Set<string>> {
  let query = client.from('saved_posts').select('post_id').eq('user_id', userId);
  if (postIds?.length) query = query.in('post_id', postIds);
  const { data, error } = await query;
  if (error) {
    // The saved_posts table is a newer schema addition; treat a missing table as "nothing saved".
    if (error.code === '42P01' || /saved_posts/i.test(error.message)) return new Set();
    throw error;
  }
  return new Set((data ?? []).map((row: { post_id: string }) => row.post_id));
}

export async function fetchSavedPosts(client: NeonClient, userId: string): Promise<FeedPost[]> {
  const ids = [...(await fetchSavedIds(client, userId))];
  if (ids.length === 0) return [];
  const run = async (select: string) =>
    client
      .from('posts')
      .select(select)
      .in('id', ids)
      .order('created_at', { ascending: false })
      .returns<RawPost[]>();

  let result = await run(SELECT);
  if (result.error && /topic|thumbnail_key/i.test(result.error.message)) result = await run(LEGACY_SELECT);
  if (result.error) throw result.error;
  return attachMedia(client, (result.data ?? []).map(mapPost));
}

export async function toggleSaved(
  client: NeonClient,
  userId: string,
  postId: string,
  saved: boolean,
): Promise<void> {
  const { error } = saved
    ? await client.from('saved_posts').insert({ user_id: userId, post_id: postId })
    : await client.from('saved_posts').delete().eq('user_id', userId).eq('post_id', postId);
  if (error) {
    if (error.code === '42P01' || /saved_posts/i.test(error.message)) {
      throw new Error('Saved posts are not enabled in this database yet. Apply the latest neon/schema.sql.');
    }
    throw error;
  }
}

export async function toggleLike(
  client: NeonClient,
  userId: string,
  postId: string,
  liked: boolean,
): Promise<{ liked: boolean; likeCount: number }> {
  const { setPostLike } = await import('./likes');
  return setPostLike(client, userId, postId, liked);
}

export async function fetchSuggestedPeople(client: NeonClient, userId: string, limit = 4) {
  const following = new Set(await fetchFollowingIds(client, userId));
  const { data, error } = await client
    .from('profiles')
    .select('id, username, display_name, avatar_url, bio')
    .eq('account_status', 'active')
    .eq('profile_visibility', 'public')
    .neq('id', userId)
    .limit(limit + following.size);
  if (error) throw error;
  return (data ?? [])
    .filter((person: { id: string }) => !following.has(person.id))
    .slice(0, limit) as (PostAuthor & { bio: string | null })[];
}

export async function followUser(client: NeonClient, followedId: string): Promise<'following' | 'requested'> {
  const { data, error } = await client.rpc('follow_user', { p_followed_id: followedId });
  if (error) throw error;
  return data === 'accepted' ? 'following' : 'requested';
}

export async function unfollowUser(client: NeonClient, followedId: string): Promise<void> {
  const { error } = await client.rpc('unfollow_user', { p_followed_id: followedId });
  if (error) throw error;
}

export async function cancelFollowRequest(client: NeonClient, followedId: string): Promise<void> {
  const { error } = await client.rpc('cancel_follow_request', { p_followed_id: followedId });
  if (error) throw error;
}

export async function fetchFollowers(client: NeonClient): Promise<Follower[]> {
  const { data, error } = await client.rpc('get_my_followers', { p_limit: 100, p_offset: 0 });
  if (error) throw error;
  return (data ?? []) as Follower[];
}

export async function removeFollower(client: NeonClient, followerId: string): Promise<void> {
  const { error } = await client.rpc('remove_follower', { p_follower_id: followerId });
  if (error) throw error;
}

const FOLLOW_LIST_PAGE = 30;

function normalizeFollowList(rows: unknown): FollowListPerson[] {
  return ((rows ?? []) as Record<string, unknown>[]).map((row) => ({
    user_id: String(row.user_id),
    display_name: String(row.display_name ?? ''),
    username: String(row.username ?? ''),
    avatar_url: (row.avatar_url as string | null) ?? null,
    bio: (row.bio as string | null) ?? null,
    profile_visibility: (row.profile_visibility as FollowListPerson['profile_visibility']) ?? 'public',
    is_minor: Boolean(row.is_minor),
    followed_at: String(row.followed_at ?? ''),
    viewer_follow_state: (row.viewer_follow_state as FollowState) ?? 'none',
    total_count: Number(row.total_count ?? 0),
  }));
}

export async function fetchProfileFollowers(
  client: NeonClient,
  profileId: string,
  options?: { limit?: number; offset?: number },
): Promise<FollowListPerson[]> {
  const { data, error } = await client.rpc('get_profile_followers', {
    p_profile_id: profileId,
    p_limit: options?.limit ?? FOLLOW_LIST_PAGE,
    p_offset: options?.offset ?? 0,
  });
  if (error) throw error;
  return normalizeFollowList(data);
}

export async function fetchProfileFollowing(
  client: NeonClient,
  profileId: string,
  options?: { limit?: number; offset?: number },
): Promise<FollowListPerson[]> {
  const { data, error } = await client.rpc('get_profile_following', {
    p_profile_id: profileId,
    p_limit: options?.limit ?? FOLLOW_LIST_PAGE,
    p_offset: options?.offset ?? 0,
  });
  if (error) throw error;
  return normalizeFollowList(data);
}

export async function isFollowing(client: NeonClient, followerId: string, followedId: string): Promise<boolean> {
  const { data, error } = await client
    .from('follows')
    .select('followed_id')
    .eq('follower_id', followerId)
    .eq('followed_id', followedId)
    .eq('status', 'accepted')
    .maybeSingle();
  if (error) throw error;
  return Boolean(data);
}
