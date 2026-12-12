import { useEffect, useState } from 'react';
import { Keyboard, Platform } from 'react-native';

/**
 * True while a mobile keyboard covers part of the screen.
 *
 * Native: React Native keyboard events (both the did/will pairs, so iOS and
 * Android agree).
 * Mobile web: the visual viewport shrinks when the keyboard opens, so a large
 * shrink counts as open. Browsers that resize both viewports instead report no
 * shrink, so a focused text field on a narrow screen also counts. Desktop is
 * never treated as a keyboard, because a focused field there means a real
 * keyboard, not an overlay.
 */
export type MobileKeyboardState = {
  visible: boolean;
  /** Visible web viewport height while the keyboard is open (web only). */
  viewportHeight: number | null;
};

const MOBILE_MAX_WIDTH = 768;
const KEYBOARD_MIN_SHRINK = 120;
const BLUR_GRACE_MS = 160;

export function useMobileKeyboard(): MobileKeyboardState {
  const [state, setState] = useState<MobileKeyboardState>({
    visible: false,
    viewportHeight: null,
  });

  useEffect(() => {
    if (Platform.OS !== 'web') {
      const show = () => setState({ visible: true, viewportHeight: null });
      const hide = () => setState({ visible: false, viewportHeight: null });
      const subscriptions = [
        Keyboard.addListener('keyboardDidShow', show),
        Keyboard.addListener('keyboardDidHide', hide),
      ];
      if (Platform.OS === 'ios') {
        subscriptions.push(
          Keyboard.addListener('keyboardWillShow', show),
          Keyboard.addListener('keyboardWillHide', hide),
        );
      }
      return () => {
        for (const subscription of subscriptions) subscription.remove();
      };
    }

    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    const viewport = window.visualViewport;
    let textFieldFocused = false;
    let blurTimer: ReturnType<typeof setTimeout> | null = null;

    const sync = () => {
      const shrink = viewport ? window.innerHeight - viewport.height : 0;
      const narrow = window.innerWidth <= MOBILE_MAX_WIDTH;
      const shrunk = Boolean(viewport) && shrink > KEYBOARD_MIN_SHRINK;
      const visible = shrunk || (narrow && textFieldFocused);
      const viewportHeight = visible && viewport ? Math.round(viewport.height) : null;
      setState((current) => (
        current.visible === visible && current.viewportHeight === viewportHeight
          ? current
          : { visible, viewportHeight }
      ));
    };

    const onFocusIn = (event: FocusEvent) => {
      const element = event.target as HTMLElement | null;
      if (!element) return;
      const tag = element.tagName?.toLowerCase();
      if (tag !== 'input' && tag !== 'textarea' && !element.isContentEditable) return;
      if (blurTimer) {
        clearTimeout(blurTimer);
        blurTimer = null;
      }
      textFieldFocused = true;
      sync();
    };

    const onFocusOut = () => {
      if (blurTimer) clearTimeout(blurTimer);
      blurTimer = setTimeout(() => {
        textFieldFocused = false;
        blurTimer = null;
        sync();
      }, BLUR_GRACE_MS);
    };

    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', onFocusOut);
    viewport?.addEventListener('resize', sync);
    viewport?.addEventListener('scroll', sync);
    window.addEventListener('resize', sync);

    return () => {
      if (blurTimer) clearTimeout(blurTimer);
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('focusout', onFocusOut);
      viewport?.removeEventListener('resize', sync);
      viewport?.removeEventListener('scroll', sync);
      window.removeEventListener('resize', sync);
    };
  }, []);

  return state;
}
