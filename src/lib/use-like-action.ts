import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { setPostLike } from './likes';
import { getLikeState, seedLikeStates, setLikeState, subscribeLikeStore } from './like-store';
import { playLikeSound } from './like-sound';
import type { BackendClient } from './backend';

export function useLikeSnapshot(postId: string | undefined, fallback?: { liked?: boolean; likeCount?: number }) {
  const version = useSyncExternalStore(subscribeLikeStore, () => likeVersion.value, () => likeVersion.value);
  void version;
  const state = postId ? getLikeState(postId) : undefined;
  return {
    liked: state?.liked ?? fallback?.liked ?? false,
    likeCount: state?.likeCount ?? fallback?.likeCount ?? 0,
    pending: state?.pending ?? false,
  };
}

// Simple version counter so useSyncExternalStore triggers rerenders.
const likeVersion = { value: 0 };
const baseSubscribe = subscribeLikeStore;
export function subscribeLikes(listener: () => void) {
  return baseSubscribe(() => {
    likeVersion.value += 1;
    listener();
  });
}

/**
 * One global like action shared by every post card, feed, profile, search
 * result and Reelyx surface. The like store keeps all instances of the same
 * post in sync; optimistic state is rolled back if Convex rejects the write.
 */
export function useLikeAction(options: { client: BackendClient | null; userId: string | null | undefined }) {
  const { client, userId } = options;
  const version = useSyncExternalStore(subscribeLikes, () => likeVersion.value, () => likeVersion.value);
  void version;

  const toggle = useCallback(
    async (postId: string, fallback: { liked: boolean; likeCount: number }) => {
      const current =
        getLikeState(postId) ?? { liked: fallback.liked, likeCount: fallback.likeCount, pending: false };
      if (current.pending) return current;

      const wanted = !current.liked;
      if (wanted) playLikeSound();
      const optimistic = {
        liked: wanted,
        likeCount: Math.max(0, current.likeCount + (wanted ? 1 : -1)),
        pending: Boolean(client && userId),
      };
      setLikeState(postId, optimistic);

      if (!client || !userId) {
        const signedOut = { liked: wanted, likeCount: optimistic.likeCount, pending: false };
        setLikeState(postId, signedOut);
        return signedOut;
      }

      try {
        const result = await setPostLike(client, userId, postId, wanted);
        const finalState = { liked: result.liked, likeCount: result.likeCount, pending: false };
        setLikeState(postId, finalState);
        return finalState;
      } catch (error) {
        setLikeState(postId, { liked: current.liked, likeCount: current.likeCount, pending: false });
        throw error;
      }
    },
    [client, userId],
  );

  const seed = useCallback((items: { postId: string; liked?: boolean; likeCount: number }[]) => {
    seedLikeStates(items);
  }, []);

  const snapshot = useCallback((postId: string, fallback?: { liked?: boolean; likeCount?: number }) => {
    const state = getLikeState(postId);
    return {
      liked: state?.liked ?? fallback?.liked ?? false,
      likeCount: state?.likeCount ?? fallback?.likeCount ?? 0,
      pending: state?.pending ?? false,
    };
  }, []);

  return useMemo(() => ({ toggle, seed, snapshot }), [toggle, seed, snapshot]);
}
