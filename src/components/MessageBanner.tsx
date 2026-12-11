import { useEffect, useRef, useState, useCallback } from 'react';
import { View, Text, Pressable, StyleSheet, Platform, Image, Animated, BackHandler } from 'react-native';
import { useQuery } from 'convex/react';
import { api } from '../lib/convex';
import { useSession } from '../lib/session';
import { useTheme } from '../theme/theme';
import { Feather } from '@expo/vector-icons';
import { formatRelativeTime } from '../lib/format';

interface IncomingMessage {
  conversation_id: string;
  peer_id: string;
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

  // Detect new messages in conversations we're not currently viewing
  useEffect(() => {
    if (!conversations || !userId) return;

    const openConversationIds = new Set<string>();
    conversations.forEach((conv: { conversation_id: string }) => {
      openConversationIds.add(conv.conversation_id);
    });

    // Update last seen set
    lastSeenConversations.current = openConversationIds;

    // Check for new messages in conversations we're NOT currently viewing
    conversations.forEach((conv: { 
      conversation_id: string; 
      unread_count?: number; 
      peer_id?: string; 
      peer_display_name?: string; 
      peer_username?: string; 
      peer_avatar_url?: string | null; 
      last_message?: string; 
      last_message_at?: string;
    }) => {
      const isOpen = conv.conversation_id === currentOpenConversationId.current;
      const hasUnread = (conv.unread_count ?? 0) > 0;
      const lastSeen = lastSeenConversations.current.has(conv.conversation_id);
      
      // If there are unread messages and this conversation isn't currently open,
      // and we haven't shown a banner for this conversation recently
      if (hasUnread && !isOpen && !lastSeen) {
        showBanner({
          conversation_id: conv.conversation_id,
          peer_id: conv.peer_id ?? '',
          peer_display_name: conv.peer_display_name ?? 'Unknown',
          peer_username: conv.peer_username ?? '',
          peer_avatar_url: conv.peer_avatar_url ?? null,
          last_message: conv.last_message ?? 'New message',
          last_message_at: conv.last_message_at ?? new Date().toISOString(),
          unread_count: conv.unread_count ?? 1,
        });
        // Mark as shown so we don't spam banners
        lastSeenConversations.current.add(conv.conversation_id);
      }
    });
  }, [conversations, userId]);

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
  }, [isAnimating, visibleMessage, translateY]);

  const dismissBanner = useCallback(() => {
    if (isAnimating || !visibleMessage) return;
    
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

  const handlePress = useCallback(() => {
    if (!visibleMessage) return;
    const convId = visibleMessage.conversation_id;
    dismissBanner();
    // Navigate to the conversation
    // We'll use a custom event to communicate with the Inbox screen
    if (Platform.OS === 'web') {
      window.location.href = `/inbox?conversation=${convId}`;
    } else {
      // For native, we'd use router.push
      // The Inbox screen will listen for this event
      window.dispatchEvent(new CustomEvent('openConversation', { detail: { conversationId: convId } }));
    }
  }, [visibleMessage]);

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
          <Image
            source={{ uri: visibleMessage.peer_avatar_url || '' }}
            style={styles.avatar}
            defaultSource={{}}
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