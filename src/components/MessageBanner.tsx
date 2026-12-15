import { useEffect, useRef, useState, useCallback } from 'react';
import {
  View,
  Text,
  Pressable,
  StyleSheet,
  Animated,
  BackHandler,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router, usePathname } from 'expo-router';
import { api, useQuery } from '../lib/backend';
import { chatHref } from '../lib/routes';
import { useSession } from '../lib/session';
import { useTheme } from '../theme/theme';
import { Avatar } from './ui';
import { Feather } from '@expo/vector-icons';
import { formatRelativeTime } from '../lib/format';

interface IncomingMessage {
  conversation_id: string;
  peer_display_name: string;
  peer_username: string;
  peer_avatar_url: string | null;
  last_message: string;
  last_message_at: string;
  unread_count: number;
}

const HIDDEN_OFFSET = -260;
const AUTO_DISMISS_MS = 3500;
const MAX_BANNER_WIDTH = 480;

export function MessageBanner() {
  const { userId } = useSession();
  const { colors, type: typography } = useTheme();
  const insets = useSafeAreaInsets();
  const pathname = usePathname();
  const { width } = useWindowDimensions();
  const [visibleMessage, setVisibleMessage] = useState<IncomingMessage | null>(null);
  const [isAnimating, setIsAnimating] = useState(false);
  const [translateY] = useState(() => new Animated.Value(HIDDEN_OFFSET));

  const visibleRef = useRef<IncomingMessage | null>(null);
  const autoDismissTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // First snapshot of the conversation list is recorded, never announced. Only
  // messages that arrive after the app opened (and after we have a baseline)
  // are allowed to raise a banner.
  const mountedAtRef = useRef(0);
  const seenAtRef = useRef<Map<string, number> | null>(null);

  const openConversationId = (() => {
    if (!pathname) return null;
    const match = pathname.match(/\/chat\/([^/?#]+)/);
    return match ? decodeURIComponent(match[1]) : null;
  })();
  const openConversationRef = useRef<string | null>(openConversationId);

  useEffect(() => {
    openConversationRef.current = openConversationId;
  }, [openConversationId]);

  // Subscribe to user's conversations to detect new messages.
  const conversations = useQuery(
    api.messages.get_my_conversations,
    userId ? {} : 'skip',
  );

  const clearAutoDismiss = useCallback(() => {
    if (autoDismissTimer.current) {
      clearTimeout(autoDismissTimer.current);
      autoDismissTimer.current = null;
    }
  }, []);

  const dismissBanner = useCallback(
    (animated = true) => {
      if (!visibleRef.current) return;
      clearAutoDismiss();
      // Mark it hidden immediately so a slide-in finishing at the same time
      // cannot re-arm auto-dismiss or swallow the next incoming message.
      visibleRef.current = null;

      if (!animated) {
        translateY.setValue(HIDDEN_OFFSET);
        setVisibleMessage(null);
        setIsAnimating(false);
        return;
      }

      setIsAnimating(true);
      Animated.timing(translateY, {
        toValue: HIDDEN_OFFSET,
        duration: 260,
        useNativeDriver: true,
      }).start(() => {
        setVisibleMessage(null);
        setIsAnimating(false);
      });
    },
    [clearAutoDismiss, translateY],
  );

  const showBanner = useCallback(
    (message: IncomingMessage) => {
      // One banner at a time: a newer message simply waits for the current one.
      if (visibleRef.current || isAnimating) return;

      clearAutoDismiss();
      visibleRef.current = message;
      setIsAnimating(true);
      setVisibleMessage(message);

      Animated.timing(translateY, {
        toValue: 0,
        duration: 300,
        useNativeDriver: true,
      }).start(() => {
        // A manual dismiss may have started the hide animation before the
        // slide-in finished; in that case do not schedule another dismissal.
        if (!visibleRef.current) return;
        setIsAnimating(false);
        autoDismissTimer.current = setTimeout(() => {
          autoDismissTimer.current = null;
          dismissBanner();
        }, AUTO_DISMISS_MS);
      });
    },
    [clearAutoDismiss, dismissBanner, isAnimating, translateY],
  );

  // New-account (or account switch) resets the baseline.
  useEffect(() => {
    mountedAtRef.current = Date.now();
    seenAtRef.current = null;
    clearAutoDismiss();
    translateY.setValue(HIDDEN_OFFSET);
    visibleRef.current = null;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setVisibleMessage(null);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setIsAnimating(false);
  }, [userId, clearAutoDismiss, translateY]);

  // Detect genuinely new incoming messages. Old history (even with unread
  // counts restored from the database) never raises a banner.
  useEffect(() => {
    if (!userId || !Array.isArray(conversations)) return;

    const mountedAt = mountedAtRef.current;
    const previous = seenAtRef.current;
    const next = new Map<string, number>();

    for (const conv of conversations as any[]) {
      const parsed = conv?.last_message_at ? Date.parse(conv.last_message_at) : NaN;
      const stamp = Number.isFinite(parsed) ? parsed : 0;
      if (conv?.conversation_id) next.set(String(conv.conversation_id), stamp);
    }

    // First snapshot after mount/login: remember it and stay quiet.
    if (!previous) {
      seenAtRef.current = next;
      return;
    }
    seenAtRef.current = next;

    let candidate: { message: IncomingMessage; stamp: number } | null = null;

    for (const conv of conversations as any[]) {
      if (!conv?.conversation_id) continue;
      const id = String(conv.conversation_id);
      const stamp = next.get(id) ?? 0;
      const previousStamp = previous.get(id) ?? 0;

      const isNew = stamp > 0 && stamp > previousStamp && stamp >= mountedAt;
      const isMine =
        Boolean(conv.last_message_sender_id) && conv.last_message_sender_id === userId;
      const isOpen = openConversationRef.current === id;
      const hasUnread = (conv.unread_count ?? 0) > 0;

      if (!isNew || isMine || isOpen || !hasUnread) continue;

      if (!candidate || stamp > candidate.stamp) {
        candidate = {
          stamp,
          message: {
            conversation_id: id,
            peer_display_name: conv.peer_display_name ?? 'Unknown',
            peer_username: conv.peer_username ?? '',
            peer_avatar_url: conv.peer_avatar_url ?? null,
            last_message: conv.last_message ?? 'New message',
            last_message_at: conv.last_message_at ?? new Date(stamp).toISOString(),
            unread_count: conv.unread_count ?? 1,
          },
        };
      }
    }

    if (candidate) showBanner(candidate.message);
  }, [conversations, showBanner, userId]);

  // Opening the conversation makes its banner pointless.
  useEffect(() => {
    const current = visibleRef.current;
    if (current && openConversationId === current.conversation_id) {
      dismissBanner(false);
    }
  }, [openConversationId, dismissBanner]);

  // Clear the pending timeout when the component unmounts.
  useEffect(() => clearAutoDismiss, [clearAutoDismiss]);

  const handlePress = useCallback(() => {
    const current = visibleRef.current;
    if (!current) return;
    const convId = current.conversation_id;
    dismissBanner();
    router.push(chatHref(convId));
  }, [dismissBanner]);

  // Handle hardware back button.
  useEffect(() => {
    const backHandler = BackHandler.addEventListener('hardwareBackPress', () => {
      if (visibleRef.current) {
        dismissBanner();
        return true;
      }
      return false;
    });
    return () => backHandler.remove();
  }, [dismissBanner]);

  if (!userId || !visibleMessage) return null;

  const bannerWidth = Math.min(Math.max(width - 24, 240), MAX_BANNER_WIDTH);

  return (
    <Animated.View
      style={[
        styles.banner,
        {
          top: insets.top + 8,
          left: (width - bannerWidth) / 2,
          width: bannerWidth,
          backgroundColor: colors.surface,
          borderColor: colors.line,
          transform: [{ translateY }],
        },
      ]}
      pointerEvents={isAnimating ? 'none' : 'box-none'}
    >
      <Pressable onPress={handlePress} style={styles.bannerContent} accessibilityRole="button">
        <View style={styles.leftSection}>
          <Avatar
            uri={visibleMessage.peer_avatar_url}
            name={visibleMessage.peer_display_name}
            size={40}
          />
        </View>
        <View style={styles.textSection}>
          <Text numberOfLines={1} style={[typography.smallMedium, { color: colors.ink }]}>
            {visibleMessage.peer_display_name}
          </Text>
          {visibleMessage.peer_username ? (
            <Text numberOfLines={1} style={[typography.tiny, { color: colors.muted }]}>
              @{visibleMessage.peer_username}
            </Text>
          ) : null}
          <Text
            numberOfLines={1}
            style={[typography.small, { color: colors.inkSoft, marginTop: 2 }]}
          >
            {visibleMessage.last_message}
          </Text>
        </View>
        <View style={styles.rightSection}>
          <Text style={[typography.tiny, { color: colors.muted }]}>
            {formatRelativeTime(visibleMessage.last_message_at)}
          </Text>
          {visibleMessage.unread_count > 1 ? (
            <View style={[styles.unreadBadge, { backgroundColor: colors.accent }]}>
              <Text
                style={[
                  typography.tiny,
                  { color: colors.accentContrast, fontWeight: '700' },
                ]}
              >
                {visibleMessage.unread_count > 99 ? '99+' : visibleMessage.unread_count}
              </Text>
            </View>
          ) : null}
        </View>
        <Pressable
          onPress={() => dismissBanner()}
          style={styles.dismissButton}
          accessibilityLabel="Dismiss message"
          hitSlop={8}
        >
          <Feather name="x" size={16} color={colors.muted} />
        </Pressable>
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  banner: {
    position: 'absolute',
    zIndex: 9999,
    elevation: 14,
    minHeight: 68,
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 14,
    borderWidth: 1,
    paddingLeft: 12,
    paddingRight: 6,
    paddingVertical: 8,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.16,
    shadowRadius: 14,
  },
  bannerContent: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  leftSection: {
    width: 40,
    height: 40,
  },
  textSection: {
    flex: 1,
    minWidth: 0,
    justifyContent: 'center',
  },
  rightSection: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 0,
  },
  unreadBadge: {
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dismissButton: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
});

export default MessageBanner;
