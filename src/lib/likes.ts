import { api, type BackendClient } from './backend';
import { asPostId } from './posts';

export type LikeState = { liked: boolean; likeCount: number };

/**
 * Idempotent like/unlike. The backend enforces one `post_likes` row per (post,user)
 * pair and returns the authoritative liked state and count after the write.
 */
export async function setPostLike(
  client: BackendClient,
  _userId: string,
  postId: string,
  liked: boolean,
): Promise<LikeState> {
  return (await client.mutation(api.posts.toggleLike, {
    postId: asPostId(postId),
    liked,
  })) as LikeState;
}

export async function fetchLikedPostIds(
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
