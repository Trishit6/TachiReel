import { useCallback, useEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import {
  Animated,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { useRouter, type Href } from 'expo-router';
import Feather from '@expo/vector-icons/Feather';
import { Avatar, Divider } from './ui';
import { api, backend } from '../lib/backend';
import { useSession } from '../lib/session';
import { ROUTES } from '../lib/routes';
import { useTheme } from '../theme/theme';

type Anchor = { x: number; y: number; width: number; height: number };

const MENU_WIDTH = 300;
const MENU_HEIGHT = 382;
const MARGIN = 8;

export function ProfileMenu({
  trigger,
  align = 'left',
  label = 'Open profile menu',
}: {
  trigger: ReactNode;
  align?: 'left' | 'right';
  label?: string;
}) {
  const { colors, radii, type, shadows, reduceMotion } = useTheme();
  const { width, height } = useWindowDimensions();
  const { profile, email, isDemo, signOut } = useSession();
  const router = useRouter();
  const triggerRef = useRef<ComponentRef<typeof View>>(null);
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<Anchor>({ x: MARGIN, y: height - 70, width: 220, height: 48 });
  const [pendingRequests, setPendingRequests] = useState(0);
  const [animation] = useState(() => new Animated.Value(0));

  const name = profile?.display_name ?? 'Your account';
  const handle = profile?.username ? `@${profile.username}` : email ?? '';
  const accountType = isDemo
    ? 'Preview mode'
    : profile?.account_status === 'active'
      ? 'Member'
      : (profile?.account_status ?? 'Member').replace(/_/g, ' ');

  const measure = useCallback(() => {
    triggerRef.current?.measureInWindow((x, y, measuredWidth, measuredHeight) => {
      if ([x, y, measuredWidth, measuredHeight].every(Number.isFinite)) {
        setAnchor({ x, y, width: measuredWidth, height: measuredHeight });
      }
    });
  }, []);

  const openMenu = useCallback(() => {
    measure();
    setOpen(true);
  }, [measure]);

  const closeMenu = useCallback(() => {
    if (reduceMotion) {
      setOpen(false);
      return;
    }
    Animated.timing(animation, {
      toValue: 0,
      duration: 120,
      useNativeDriver: Platform.OS !== 'web',
    }).start(() => setOpen(false));
  }, [animation, reduceMotion]);

  useEffect(() => {
    if (!open) return;
    if (reduceMotion) {
      animation.setValue(1);
      return;
    }
    animation.setValue(0);
    Animated.timing(animation, {
      toValue: 1,
      duration: 160,
      useNativeDriver: Platform.OS !== 'web',
    }).start();
  }, [animation, open, reduceMotion]);

  useEffect(() => {
    if (!open) return;
    measure();
    const onResize = () => measure();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeMenu();
    };
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      window.addEventListener('resize', onResize);
      window.addEventListener('keydown', onKeyDown);
    }
    return () => {
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        window.removeEventListener('resize', onResize);
        window.removeEventListener('keydown', onKeyDown);
      }
    };
  }, [closeMenu, measure, open]);

  useEffect(() => {
    if (isDemo || !backend) return;
    let active = true;
    void (async () => {
      try {
        const rows = (await backend.query(api.follows.myRequests, {})) as unknown[];
        if (active && Array.isArray(rows)) setPendingRequests(rows.length);
      } catch {
        if (active) setPendingRequests(0);
      }
    })();
    return () => {
      active = false;
    };
  }, [isDemo, open]);

  const below = height - (anchor.y + anchor.height) - MARGIN;
  const above = anchor.y - MARGIN;
  const placeAbove = below < MENU_HEIGHT && above > below;
  const top = placeAbove
    ? Math.max(MARGIN, anchor.y - MENU_HEIGHT - 8)
    : Math.max(MARGIN, Math.min(anchor.y + anchor.height + 8, height - MENU_HEIGHT - MARGIN));
  const left = align === 'right'
    ? Math.max(MARGIN, Math.min(anchor.x + anchor.width - MENU_WIDTH, width - MENU_WIDTH - MARGIN))
    : Math.max(MARGIN, Math.min(anchor.x, width - MENU_WIDTH - MARGIN));

  const go = (href: Href) => {
    closeMenu();
    router.push(href);
  };

  const menuItems: { key: string; label: string; icon: keyof typeof Feather.glyphMap; onPress: () => void; badge?: number; danger?: boolean }[] = [
    { key: 'profile', label: 'View profile', icon: 'user', onPress: () => go(ROUTES.profile) },
    { key: 'edit', label: 'Edit profile', icon: 'edit-2', onPress: () => go(ROUTES.editProfile) },
    { key: 'settings', label: 'Settings', icon: 'settings', onPress: () => go(ROUTES.settings) },
    { key: 'requests', label: 'Follow requests', icon: 'user-check', onPress: () => go(ROUTES.followRequests), badge: pendingRequests },
    { key: 'support', label: 'Help & support', icon: 'help-circle', onPress: () => go(ROUTES.support) },
  ];

  return (
    <>
      <View ref={triggerRef} collapsable={false} style={{ position: 'relative' }}>
        <Pressable
          onPress={() => (open ? closeMenu() : openMenu())}
          accessibilityLabel={label}
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
        >
          {trigger}
        </Pressable>
        {pendingRequests > 0 ? (
          <View
            pointerEvents="none"
            style={{ position: 'absolute', top: -5, right: -5, minWidth: 17, height: 17, borderRadius: 9, paddingHorizontal: 4, backgroundColor: colors.accent, borderWidth: 2, borderColor: colors.nav, alignItems: 'center', justifyContent: 'center' }}
          >
            <Text style={[type.tiny, { color: colors.accentContrast, fontSize: 8 }]}>{pendingRequests > 9 ? '9+' : pendingRequests}</Text>
          </View>
        ) : null}
      </View>

      <Modal visible={open} transparent animationType="none" onRequestClose={closeMenu} statusBarTranslucent>
        <View style={{ flex: 1 }}>
          <Pressable
            style={{ position: 'absolute', inset: 0 }}
            onPress={closeMenu}
            accessibilityLabel="Close profile menu"
          />
          <Animated.View
            // Keep the popover above every sidebar/content layer while the
            // transparent modal itself prevents clipping by overflow:hidden.
            style={[
              shadows.lifted,
              {
                position: 'absolute',
                top,
                left,
                width: Math.min(MENU_WIDTH, width - MARGIN * 2),
                maxHeight: height - MARGIN * 2,
                opacity: animation,
                transform: [{
                  translateY: animation.interpolate({
                    inputRange: [0, 1],
                    outputRange: [placeAbove ? 8 : -8, 0],
                  }),
                }],
              },
            ]}
          >
            <Pressable
              onPress={() => undefined}
              accessibilityRole="menu"
              accessibilityLabel="Profile menu"
              style={{
                backgroundColor: colors.surfaceRaised,
                borderRadius: radii.card,
                borderWidth: 1,
                borderColor: colors.line,
                overflow: 'hidden',
              }}
            >
              <View style={{ padding: 14, gap: 10 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 11 }}>
                  <Avatar uri={profile?.avatar_url} name={name} size={46} ring />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text numberOfLines={1} style={[type.smallMedium, { color: colors.ink, fontSize: 13 }]}>{name}</Text>
                    <Text numberOfLines={1} style={[type.small, { color: colors.muted, fontSize: 10.5 }]}>{handle}</Text>
                    {email && handle !== email ? (
                      <Text numberOfLines={1} style={[type.tiny, { color: colors.mutedLight, fontSize: 9 }]}>{email}</Text>
                    ) : null}
                  </View>
                </View>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: isDemo ? colors.butter : colors.success }} />
                  <Text style={[type.tiny, { color: colors.muted, fontSize: 9, textTransform: 'capitalize' }]}>{accountType}</Text>
                </View>
              </View>
              <Divider />
              <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ padding: 7 }}>
                {menuItems.map((item) => (
                  <Pressable
                    key={item.key}
                    onPress={item.onPress}
                    accessibilityRole="menuitem"
                    accessibilityLabel={item.label}
                    style={({ pressed, hovered }) => ({
                      minHeight: 42,
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 10,
                      paddingHorizontal: 10,
                      borderRadius: radii.control,
                      backgroundColor: pressed || hovered ? colors.backgroundAlt : 'transparent',
                    })}
                  >
                    <Feather name={item.icon} size={15} color={colors.inkSoft} />
                    <Text style={[type.smallMedium, { color: colors.inkSoft, flex: 1 }]}>{item.label}</Text>
                    {item.badge ? (
                      <View style={{ minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 5, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' }}>
                        <Text style={[type.tiny, { color: colors.accentContrast, fontSize: 9 }]}>{item.badge}</Text>
                      </View>
                    ) : null}
                  </Pressable>
                ))}
                <Divider style={{ marginVertical: 6 }} />
                <Pressable
                  onPress={() => {
                    closeMenu();
                    void signOut().catch(() => undefined);
                  }}
                  accessibilityRole="menuitem"
                  accessibilityLabel="Log out"
                  style={({ pressed, hovered }) => ({
                    minHeight: 42,
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 10,
                    paddingHorizontal: 10,
                    borderRadius: radii.control,
                    backgroundColor: pressed || hovered ? colors.dangerSoft : 'transparent',
                  })}
                >
                  <Feather name="log-out" size={15} color={colors.danger} />
                  <Text style={[type.smallMedium, { color: colors.danger }]}>Log out</Text>
                </Pressable>
              </ScrollView>
            </Pressable>
          </Animated.View>
        </View>
      </Modal>
    </>
  );
}
