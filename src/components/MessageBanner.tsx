import { useEffect, useRef, useState, useCallback } from 'react';
import { View, Text, Pressable, StyleSheet, Animated, BackHandler } from 'react-native';
import { useQuery } from '../lib/backend';
import { router } from 'expo-router';
import { api } from '../lib/backend';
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

export function MessageBanner() {
  const { userId } = useSession();
  const { colors, type: typography } = useTheme();
  const [visibleMessage, setVisibleMessage] = useState<IncomingMessage | null>(null);
  const [isAnimating, setIsAnimating] = useState(false);
  const [translateY] = useState(() => new Animated.Value(-100));
  const lastSeenConversations = useRef<Set<string>>(new Set());
  const autoDismissTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Subscribe to user's conversations to detect new messages
  const conversations = useQuery(
    api.messages.get_my_conversations,
    userId ? {} : 'skip',
  );

  // Track which conversations we've "seen" (user has open)
  const currentOpenConversationId = useRef<string | null>(null);

  const dismissBanner = useCallback(() => {
    // The auto-dismiss timeout captures this callback from the render where the
    // banner was still invisible, so use the timer ref as the real signal.
    if (isAnimating) return;
    if (!visibleMessage && !autoDismissTimer.current) return;
    
    if (autoDismissTimer.current) {
      clearTimeout(autoDismissTimer.current);
      autoDismissTimer.current = null;
    }

    setIsAnimating(true);
    
    Animated.timing(translateY, {
      toValue: -100,
      duration: 300,
      useNativeDriver: true,
    }).start(() => {
      setVisibleMessage(null);
      setIsAnimating(false);
    });
  }, [isAnimating, visibleMessage, translateY]);

  const showBanner = useCallback((message: IncomingMessage) => {
    if (isAnimating) return;
    if (visibleMessage) return; // Don't queue multiple banners
    
    // Clear any existing timer
    if (autoDismissTimer.current) {
      clearTimeout(autoDismissTimer.current);
    }

    setVisibleMessage(message);
    setIsAnimating(true);
    
    // Animate in
    Animated.timing(translateY, {
      toValue: 0,
      duration: 300,
      useNativeDriver: true,
    }).start(() => {
      setIsAnimating(false);
      // Auto-dismiss after 3.5 seconds
      autoDismissTimer.current = setTimeout(() => {
        dismissBanner();
      }, 3500);
    });
  }, [dismissBanner, isAnimating, visibleMessage, translateY]);

  // Detect new messages in conversations we're not currently viewing
  useEffect(() => {
    if (!conversations || !userId) return;

    const previousSeen = lastSeenConversations.current;
    const nextSeen = new Set<string>();
    conversations.forEach((conv: any) => {
      nextSeen.add(conv.conversation_id);
    });

    // Check for new messages in conversations we're NOT currently viewing
    conversations.forEach((conv: any) => {
      const isOpen = conv.conversation_id === currentOpenConversationId.current;
      const hasUnread = (conv.unread_count ?? 0) > 0;
      const lastSeen = previousSeen.has(conv.conversation_id);
      
      // If there are unread messages and this conversation isn't currently open,
      // and we haven't shown a banner for this conversation recently
      if (hasUnread && !isOpen && !lastSeen) {
        showBanner({
          conversation_id: conv.conversation_id,
          peer_display_name: conv.peer_display_name ?? 'Unknown',
          peer_username: conv.peer_username ?? '',
          peer_avatar_url: conv.peer_avatar_url ?? null,
          last_message: conv.last_message ?? 'New message',
          last_message_at: conv.last_message_at ?? new Date().toISOString(),
          unread_count: conv.unread_count ?? 1,
        });
      }
    });
    lastSeenConversations.current = nextSeen;
  }, [conversations, showBanner, userId]);

  const handlePress = useCallback(() => {
    if (!visibleMessage) return;
    const convId = visibleMessage.conversation_id;
    dismissBanner();
    router.push(chatHref(convId));
  }, [dismissBanner, visibleMessage]);

  // Handle hardware back button
  useEffect(() => {
    const backHandler = BackHandler.addEventListener('hardwareBackPress', () => {
      if (visibleMessage) {
        dismissBanner();
        return true;
      }
      return false;
    });
    return () => backHandler.remove();
  }, [visibleMessage, dismissBanner]);

  if (!userId || !visibleMessage) return null;

  return (
    <Animated.View
      style={[
        styles.banner,
        { backgroundColor: colors.surface, borderBottomColor: colors.line },
        { transform: [{ translateY }] },
      ]}
      pointerEvents={isAnimating ? 'none' : 'box-none'}
    >
      <Pressable onPress={handlePress} style={styles.bannerContent}>
        <View style={styles.leftSection}>
          <Avatar
            uri={visibleMessage.peer_avatar_url}
            name={visibleMessage.peer_display_name}
            size={44}
          />
        </View>
        <View style={styles.textSection}>
          <Text numberOfLines={1} style={[typography.smallMedium, { color: colors.ink }]}>
            {visibleMessage.peer_display_name}
          </Text>
          <Text numberOfLines={1} style={[typography.small, { color: colors.muted, fontSize: 11 }]}>
            @{visibleMessage.peer_username}
          </Text>
          <Text numberOfLines={1} style={[typography.small, { color: colors.inkSoft, fontSize: 12, marginTop: 2 }]}>
            {visibleMessage.last_message}
          </Text>
        </View>
        <View style={styles.rightSection}>
          <Text style={[typography.tiny, { color: colors.muted, fontSize: 10 }]}>
            {formatRelativeTime(visibleMessage.last_message_at)}
          </Text>
          {visibleMessage.unread_count > 1 && (
            <View style={styles.unreadBadge}>
              <Text style={[typography.tiny, { color: colors.accentContrast, fontSize: 9, fontWeight: '700' }]}>
                {visibleMessage.unread_count}
              </Text>
            </View>
          )}
          <Feather name="chevron-right" size={16} color={colors.muted} />
        </View>
      </Pressable>
      <Pressable onPress={dismissBanner} style={styles.dismissButton} accessibilityLabel="Dismiss">
        <Feather name="x" size={18} color={colors.muted} />
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  banner: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 9999,
    height: 72,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    borderBottomWidth: 1,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 8,
    elevation: 10,
  },
  bannerContent: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 8,
  },
  leftSection: {
    width: 44,
    height: 44,
  },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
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
  },
  unreadBadge: {
    backgroundColor: '#55644A',
    borderRadius: 10,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  dismissButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

export default MessageBanner;