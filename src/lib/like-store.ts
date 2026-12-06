export type LikeSnapshot = { liked: boolean; likeCount: number; pending?: boolean };

type Listener = () => void;

const states = new Map<string, LikeSnapshot>();
const listeners = new Set<Listener>();

function emit() {
  for (const listener of listeners) listener();
}

export function getLikeState(postId: string): LikeSnapshot | undefined {
  return states.get(postId);
}

export function getLikeStates(): Map<string, LikeSnapshot> {
  return states;
}

export function subscribeLikeStore(listener: Listener): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function seedLikeStates(items: { postId: string; liked?: boolean; likeCount: number }[]) {
  let changed = false;
  for (const item of items) {
    const prev = states.get(item.postId);
    // Don't overwrite an in-flight optimistic/pending state.
    if (prev?.pending) continue;
    const next: LikeSnapshot = { liked: item.liked ?? prev?.liked ?? false, likeCount: item.likeCount };
    if (!prev || prev.liked !== next.liked || prev.likeCount !== next.likeCount || prev.pending) {
      states.set(item.postId, next);
      changed = true;
    }
  }
  if (changed) emit();
}

export function setLikeState(postId: string, next: LikeSnapshot) {
  states.set(postId, next);
  emit();
}

export function clearLikeStates() {
  states.clear();
  emit();
}
