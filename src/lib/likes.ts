import type { NeonClient } from './neon';

export type LikeState = { liked: boolean; likeCount: number };

type CountRow = { likes: { count: number }[] | null };

function countOf(rows: { count: number }[] | null): number {
  return rows?.[0]?.count ?? 0;
}

function isDuplicateLikeError(error: { code?: string; message?: string }): boolean {
  return error.code === '23505' || /duplicate key|already exists|unique/i.test(error.message ?? '');
}

async function readLikeCount(client: NeonClient, postId: string): Promise<number> {
  const { data, error } = await client
    .from('posts')
    .select('likes:post_likes(count)')
    .eq('id', postId)
    .maybeSingle<CountRow>();
  if (error) throw error;
  return countOf(data?.likes ?? null);
}

async function readLiked(client: NeonClient, userId: string, postId: string): Promise<boolean> {
  const { data, error } = await client
    .from('post_likes')
    .select('post_id')
    .eq('user_id', userId)
    .eq('post_id', postId)
    .maybeSingle();
  if (error) throw error;
  return Boolean(data);
}

/**
 * Idempotent like/unlike. Uses the DB primary key (post_id,user_id) as the
 * duplicate guard and returns the authoritative liked state + count.
 */
export async function setPostLike(
  client: NeonClient,
  userId: string,
  postId: string,
  liked: boolean,
): Promise<LikeState> {
  if (liked) {
    const { error } = await client.from('post_likes').insert({ post_id: postId, user_id: userId });
    if (error && !isDuplicateLikeError(error)) throw error;
  } else {
    const { error } = await client.from('post_likes').delete().eq('post_id', postId).eq('user_id', userId);
    if (error) throw error;
  }

  const [authoritativeLiked, likeCount] = await Promise.all([
    readLiked(client, userId, postId),
    readLikeCount(client, postId),
  ]);
  return { liked: authoritativeLiked, likeCount };
}

export async function fetchLikedPostIds(client: NeonClient, userId: string, postIds: string[]): Promise<Set<string>> {
  if (postIds.length === 0) return new Set();
  const { data, error } = await client
    .from('post_likes')
    .select('post_id')
    .eq('user_id', userId)
    .in('post_id', postIds);
  if (error) throw error;
  return new Set((data ?? []).map((row: { post_id: string }) => row.post_id));
}
