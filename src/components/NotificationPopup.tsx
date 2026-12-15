import { useEffect, useRef, useState } from 'react';
import { Animated, AppState, Platform, Pressable, Text, useWindowDimensions, View } from 'react-native';
import { useQuery } from '../lib/backend';
import { usePathname, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Feather from '@expo/vector-icons/Feather';
import { api, backend } from '../lib/backend';
import { isDemoMode } from '../lib/demo-data';
import { useSession } from '../lib/session';
import { ROUTES } from '../lib/routes';
import { useTheme } from '../theme/theme';
import { Avatar } from './ui';
import { useCallContext } from './Call';

/**
 * One small popup for new social activity, anywhere in the app.
 *
 * "Smart" here means: it never fires for notifications that were already there
 * when the app opened, it shows one at a time and queues the rest, it skips a
 * repeated actor/type pair in one session, and it stays quiet on the
 * notifications screen, during a call and while the app is in the background.
 */

type Row = {
  id: string;
  type: string;
  body: string | null;
  actor: {
    id: string;
    username: string | null;
    display_name: string | null;
    avatar_url: string | null;
  } | null;
  target_id: string | null;
  read: boolean;
  created_at: string;
};

const AUTO_DISMISS_MS = 5500;

function actionText(type: string): string | null {
  switch (type) {
    case 'like':
      return 'liked your moment.';
    case 'comment':
      return 'commented on your moment.';
    case 'follow':
      return 'followed you.';
    case 'follow_request':
      return 'requested to follow you.';
    case 'follow_accepted':
      return 'accepted your follow request.';
    case 'shared_reel':
      return 'shared a Reel with you.';
    case 'shared_post':
      return 'shared a post with you.';
    default:
      return null;
  }
}

function iconFor(type: string): keyof typeof Feather.glyphMap {
  switch (type) {
    case 'like':
      return 'heart';
    case 'comment':
      return 'message-circle';
    case 'follow_request':
      return 'user-plus';
    case 'follow_accepted':
      return 'user-check';
    case 'shared_reel':
    case 'shared_post':
      return 'send';
    default:
      return 'user-plus';
  }
}

export function NotificationPopup() {
  const { userId } = useSession();
  const { colors, type, radii, reduceMotion } = useTheme();
  const router = useRouter();
  const pathname = usePathname();
  const insets = useSafeAreaInsets();
  const call = useCallContext();
  const [queue, setQueue] = useState<Row[]>([]);
  const [seen] = useState(() => new Set<string>());
  const [shownPairs] = useState(() => new Set<string>());
  const seededRef = useRef(false);
  const [appActive, setAppActive] = useState(() => AppState.currentState === 'active');
  const { width } = useWindowDimensions();
  const maxPopupWidth = width < 360 ? width - 24 : width < 480 ? 400 : 440;
  const [offsetY] = useState(() => new Animated.Value(24));
  const [opacity] = useState(() => new Animated.Value(0));

  const result = useQuery(
    api.notifications.get_my_notifications,
    userId && !isDemoMode ? {} : 'skip',
  ) as { notifications: Row[]; unread_count: number } | undefined;

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      setAppActive(state === 'active');
    });
    return () => subscription.remove();
  }, []);

  // The first payload only seeds the seen list: old activity must not pop.
  // Later payloads queue the genuinely new, unread rows.
  useEffect(() => {
    if (!result) return;
    if (!seededRef.current) {
      for (const row of result.notifications) seen.add(row.id);
      seededRef.current = true;
      return;
    }
    const fresh = result.notifications
      .filter((row) => !row.read && !seen.has(row.id))
      .slice()
      .reverse();
    if (fresh.length === 0) return;
    const batch: Row[] = [];
    for (const row of fresh) {
      seen.add(row.id);
      if (!actionText(row.type)) continue;
      const pair = `${row.type}:${row.actor?.id ?? 'system'}`;
      if (shownPairs.has(pair)) continue;
      shownPairs.add(pair);
      batch.push(row);
    }
    if (batch.length > 0) {
      queueMicrotask(() => setQueue((current) => [...current, ...batch]));
    }
  }, [result, seen, shownPairs]);

  const current = queue[0] ?? null;
  const busy = Boolean(call.activeCall || call.incomingCall || call.outgoingCall);
  const suppressed = busy
    || !appActive
    || pathname.startsWith('/notifications')
    || pathname.startsWith('/auth');

  // Animate in and out, and auto-dismiss. Reduced motion shows the card at
  // once. A suppressed popup waits instead of burning its time on screen.
  useEffect(() => {
    if (!current || suppressed) return;
    if (reduceMotion) {
      offsetY.setValue(0);
      opacity.setValue(1);
    } else {
      offsetY.setValue(24);
      opacity.setValue(0);
      Animated.parallel([
        Animated.timing(offsetY, { toValue: 0, duration: 220, useNativeDriver: Platform.OS !== 'web' }),
        Animated.timing(opacity, { toValue: 1, duration: 180, useNativeDriver: Platform.OS !== 'web' }),
      ]).start();
    }
    const timer = setTimeout(() => {
      setQueue((rows) => rows.slice(1));
    }, AUTO_DISMISS_MS);
    return () => clearTimeout(timer);
  }, [current, offsetY, opacity, reduceMotion, suppressed]);

  const dismiss = () => setQueue((rows) => rows.slice(1));

  const open = () => {
    if (!current) return;
    const row = current;
    dismiss();
    if (backend && !isDemoMode) {
      void backend
        .mutation(api.notifications.mark_notifications_read, {
          notification_ids: [row.id as never],
        })
        .catch(() => undefined);
    }
    const username = row.actor?.username;
    if (row.type === 'follow_request') {
      router.push(ROUTES.followRequests);
    } else if (row.type.startsWith('follow') && username) {
      router.push({ pathname: '/(tabs)/user/[username]', params: { username } });
    } else if (row.type === 'shared_reel' && row.target_id) {
      router.push({ pathname: '/(tabs)/reelyx', params: { id: row.target_id } });
    } else if (row.type === 'shared_post' && row.target_id) {
      router.push({ pathname: '/(tabs)/post/[postId]', params: { postId: row.target_id } });
    } else {
      router.push(ROUTES.notifications);
    }
  };

  if (!current || suppressed) return null;

  const name = current.actor?.display_name ?? current.actor?.username ?? 'Someone';
  const handle = current.actor?.username ? `@${current.actor.username}` : null;
  const action = actionText(current.type) ?? 'sent you an update.';

  return (
    <Animated.View
      accessibilityLiveRegion="polite"
      style={{
        position: 'absolute',
        left: 12,
        right: 12,
        bottom: Math.max(insets.bottom, 8) + (insets.bottom > 0 ? 84 : 88),
        zIndex: 9998,
        alignItems: 'center',
        opacity,
        transform: [{ translateY: offsetY }],
        maxWidth: maxPopupWidth,
        width: 'calc(100% - 24)',
      }}
      pointerEvents="box-none"
    >
      <View
        style={{
          width: '100%',
          maxWidth: 420,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 11,
          paddingVertical: 10,
          paddingLeft: 12,
          paddingRight: 6,
          borderRadius: radii.card,
          borderWidth: 1,
          borderColor: colors.line,
          backgroundColor: colors.surfaceRaised,
          shadowColor: '#000',
          shadowOffset: { width: 0, height: 6 },
          shadowOpacity: 0.16,
          shadowRadius: 14,
          elevation: 12,
        }}
      >
        <Pressable
          onPress={open}
          accessibilityRole="button"
          accessibilityLabel={`${name} ${action} Open it.`}
          style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 11, minHeight: 44 }}
        >
          <View style={{ position: 'relative' }}>
            <Avatar uri={current.actor?.avatar_url ?? null} name={name} size={40} />
            <View
              style={{
                position: 'absolute',
                right: -3,
                bottom: -3,
                width: 19,
                height: 19,
                borderRadius: 7,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: colors.accentSoft,
                borderWidth: 2,
                borderColor: colors.surfaceRaised,
              }}
            >
              <Feather name={iconFor(current.type)} size={9} color={colors.accent} />
            </View>
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text numberOfLines={1} style={[type.smallMedium, { color: colors.ink }]}>
              {name}
            </Text>
            <Text numberOfLines={2} style={[type.small, { color: colors.inkSoft, fontSize: 11 }]}>
              {action}
              {handle ? <Text style={{ color: colors.muted }}>{`  ${handle}`}</Text> : null}
            </Text>
          </View>
        </Pressable>
        <Pressable
          onPress={dismiss}
          accessibilityRole="button"
          accessibilityLabel="Dismiss notification"
          style={{ width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center' }}
        >
          <Feather name="x" size={16} color={colors.muted} />
        </Pressable>
      </View>
    </Animated.View>
  );
}

export default NotificationPopup;
