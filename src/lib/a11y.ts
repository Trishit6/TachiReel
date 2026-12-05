/**
 * True when a web focus event came from keyboard navigation.
 *
 * Chromium (and other modern browsers) expose this as `:focus-visible`.
 * Native has no browser outline, so returning true is harmless there.
 */
export function isKeyboardFocus(event?: { currentTarget?: unknown; target?: unknown } | null): boolean {
  if (typeof document === 'undefined') return true;
  const element = (event?.currentTarget ?? event?.target ?? document.activeElement) as
    | { matches?: (selector: string) => boolean }
    | null;
  try {
    return typeof element?.matches === 'function' ? element.matches(':focus-visible') : true;
  } catch {
    return true;
  }
}
