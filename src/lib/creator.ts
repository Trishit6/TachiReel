import type { NeonClient } from './neon';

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
};

function n(v: unknown): number { return typeof v === 'number' && Number.isFinite(v) ? v : 0; }

export async function fetchCreatorStats(client: NeonClient, userId: string): Promise<CreatorStats> {
  const unavailable: string[] = [];
  const [followers, following, posts, reelyx, likes, comments] = await Promise.all([
    client.from('follows').select('follower_id', { count: 'exact', head: true }).eq('followed_id', userId).eq('status', 'accepted'),
    client.from('follows').select('followed_id', { count: 'exact', head: true }).eq('follower_id', userId).eq('status', 'accepted'),
    client.from('posts').select('id', { count: 'exact', head: true }).eq('author_id', userId).neq('media_type', 'video'),
    client.from('posts').select('id', { count: 'exact', head: true }).eq('author_id', userId).eq('media_type', 'video'),
    client.from('post_likes').select('post_id', { count: 'exact', head: true }).in('post_id',
      (await client.from('posts').select('id').eq('author_id', userId)).data?.map((r: {id:string})=>r.id) ?? ['00000000-0000-0000-0000-000000000000']
    ),
    client.from('comments').select('id', { count: 'exact', head: true }).in('post_id',
      (await client.from('posts').select('id').eq('author_id', userId)).data?.map((r: {id:string})=>r.id) ?? ['00000000-0000-0000-0000-000000000000']
    ),
  ]);

  let views: number | null = null;
  const viewRes = await client.from('post_views').select('post_id', { count: 'exact', head: true }).limit(1);
  if (viewRes.error) {
    if (viewRes.error.code === '42P01') unavailable.push('Post views tracking is not available on this database yet.');
    else unavailable.push('Post views could not be loaded.');
  } else {
    // Per-creator totals need a dedicated aggregate/RPC; don't show misleading global totals.
    unavailable.push('Per-creator view totals are unavailable until a creator analytics RPC/migration is added.');
    views = null;
  }

  return {
    followers: followers.error ? null : n(followers.count),
    following: following.error ? null : n(following.count),
    posts: posts.error ? null : n(posts.count),
    reelyx: reelyx.error ? null : n(reelyx.count),
    likes: likes.error ? null : n(likes.count),
    comments: comments.error ? null : n(comments.count),
    views,
    unavailable,
  };
}

export async function fetchMyCreatorPosts(client: NeonClient, userId: string): Promise<CreatorPost[]> {
  const select = 'id,caption,media_type,visibility,publish_status,created_at,scheduled_for,published_at,likes:post_likes(count),comments:comments(count)';
  let res = await client.from('posts').select(select).eq('author_id', userId).order('created_at', { ascending: false }).limit(100);
  let rows: Record<string, unknown>[] = ((res.data ?? []) as Record<string, unknown>[]);
  if (res.error && /publish_status|scheduled_for|published_at/i.test(res.error.message)) {
    const legacy = await client.from('posts').select('id,caption,media_type,visibility,created_at,likes:post_likes(count),comments:comments(count)').eq('author_id', userId).order('created_at', { ascending: false }).limit(100);
    if (legacy.error) throw legacy.error;
    rows = ((legacy.data ?? []) as Record<string, unknown>[]);
  } else if (res.error) {
    throw res.error;
  }
  return rows.map((row) => ({
    id: String(row.id),
    caption: String(row.caption ?? ''),
    media_type: row.media_type === 'video' ? 'video' : 'photo',
    visibility: (row.visibility as CreatorPost['visibility']) ?? 'private',
    publish_status: (row.publish_status as CreatorPost['publish_status']) ?? 'published',
    created_at: String(row.created_at ?? ''),
    scheduled_for: (row.scheduled_for as string | null) ?? null,
    published_at: (row.published_at as string | null) ?? null,
    like_count: Array.isArray(row.likes) ? n((row.likes[0] as {count?:number}|undefined)?.count) : 0,
    comment_count: Array.isArray(row.comments) ? n((row.comments[0] as {count?:number}|undefined)?.count) : 0,
    view_count: null,
  }));
}

export async function updateMyPost(client: NeonClient, postId: string, patch: { caption?: string; description?: string; visibility?: 'public'|'followers'|'private'; scheduled_for?: string | null; publish_status?: 'draft'|'scheduled'|'published'|'failed' }) {
  const { error } = await client.from('posts').update(patch).eq('id', postId);
  if (error) throw error;
}

export async function deleteMyPost(client: NeonClient, postId: string) {
  const { error } = await client.from('posts').delete().eq('id', postId);
  if (error) throw error;
}
