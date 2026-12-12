import { useSyncExternalStore } from 'react';

const subscribe = () => () => {};

/**
 * False during the first client render (matching the static HTML), true once
 * React has hydrated. Use it to keep client-only values (auth state, window
 * size, date, color scheme) out of the hydration pass.
 */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
}
