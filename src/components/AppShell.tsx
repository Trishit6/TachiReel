import { createContext, useContext, useEffect, useState, type PropsWithChildren } from 'react';
import { Animated, AppState, Platform, Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { useQuery } from '../lib/backend';
import { usePathname, useRouter, useSegments, type Href } from 'expo-router';
import Feather from '@expo/vector-icons/Feather';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { TachiReelMark, TachiReelWordmark } from './Brand';
import {
  Avatar,
  Badge,
  FadeIn,
  IconButton,
  PressableScale,
  SearchField,
  Tooltip,
  useToast,
  type IconName,
} from './ui';
import { ProfileMenu } from './ProfileMenu';
import { FooterIcon, type FooterIconName } from './NavIcons';
import { useMobileKeyboard } from '../hooks/useMobileKeyboard';
import { ROUTES } from '../lib/routes';
import { getSearchSuggestions, type SearchSuggestion } from '../lib/search';
import { readPreference, readPreferenceSync, writePreference } from '../lib/storage';
import { useSession } from '../lib/session';
import { api, backend } from '../lib/backend';
import { sendHeartbeat, useUnreadMessageCount } from '../lib/messages';
import { surfaceTransition, useTheme } from '../theme/theme';

type NavItem = { label: string; icon: IconName; href: Href };

/**
 * Height of the measured mobile footer, or 0 when it is not shown. Screens use
 * it for their bottom padding so no content hides behind the bar and no empty
 * band is left under a short list.
 */
const ShellBottomInsetContext = createContext(0);

export function useShellBottomInset(): number {
  return useContext(ShellBottomInsetContext);
}

const NAV: NavItem[] = [
  { label: 'Home', icon: 'home', href: ROUTES.home },
  { label: 'Explore', icon: 'compass', href: ROUTES.discover },
  { label: 'Reelyx', icon: 'film', href: ROUTES.reelyx },
  { label: 'Create', icon: 'plus-circle', href: ROUTES.create },
  { label: 'Inbox', icon: 'message-circle', href: ROUTES.inbox },
  { label: 'Notifications', icon: 'bell', href: ROUTES.notifications },
  { label: 'Help & Support', icon: 'help-circle', href: ROUTES.support },
  { label: 'Creator Studio', icon: 'bar-chart-2', href: ROUTES.creatorStudio },
  { label: 'Profile', icon: 'user', href: ROUTES.profile },
  { label: 'Settings', icon: 'settings', href: ROUTES.settings },
];

// Footer tabs: Home, Inbox, Create (center action), Reelyx, Profile. Discover
// keeps its route (`/discover`) and stays in the sidebar and search; only the
// footer entry is gone.
const MOBILE_NAV: NavItem[] = [
  { label: 'Home', icon: 'home', href: ROUTES.home },
  { label: 'Inbox', icon: 'message-circle', href: ROUTES.inbox },
  { label: 'Create', icon: 'plus-square', href: ROUTES.create },
  { label: 'Reelyx', icon: 'film', href: ROUTES.reelyx },
  { label: 'Profile', icon: 'user', href: ROUTES.profile },
];

const SIDEBAR_KEY = 'tachireel.sidebar.collapsed';

/** Footer tabs use the supplied icon set; Create keeps its own plus button. */
const FOOTER_ICONS: Record<string, FooterIconName> = {
  Home: 'home',
  Inbox: 'inbox',
  Reelyx: 'reelyx',
  Profile: 'profile',
};

function useActiveRoute() {
  const pathname = usePathname();
  const segments = useSegments();
  return (href: Href): boolean => {
    if (href === '/(tabs)/home') return pathname === '/home' && (segments as string[]).includes('(tabs)');
    const path = String(href).replace('/(tabs)', '');
    return pathname === path || pathname.startsWith(`${path}/`);
  };
}

function useSidebarPreference(autoCollapsed: boolean) {
  const [preference, setPreference] = useState<boolean | null>(() => {
    const saved = readPreferenceSync(SIDEBAR_KEY);
    if (saved === 'true' || saved === 'false') return saved === 'true';
    return null;
  });

  useEffect(() => {
    let active = true;
    void readPreference(SIDEBAR_KEY).then((saved) => {
      if (!active || (saved !== 'true' && saved !== 'false')) return;
      setPreference(saved === 'true');
    }).catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  const collapsed = preference ?? autoCollapsed;
  const setCollapsed = (next: boolean) => {
    setPreference(next);
    void writePreference(SIDEBAR_KEY, String(next));
  };
  return { collapsed, setCollapsed };
}

export function AppShell({ children }: PropsWithChildren) {
  const { width } = useWindowDimensions();
  const { colors } = useTheme();
  const { userId } = useSession();
  const unreadMessages = useUnreadMessageCount(Boolean(userId) && Boolean(backend));
  const pathname = usePathname();
  const compact = width < 820;
  const { collapsed, setCollapsed } = useSidebarPreference(width < 1140);
  // Reelyx and an open chat thread own the full screen on a phone.
  const immersive = compact && (pathname.startsWith('/reelyx') || pathname.startsWith('/chat/'));
  const keyboard = useMobileKeyboard();
  const [footerHeight, setFooterHeight] = useState(0);
  const showFooter = compact && !immersive && !keyboard.visible;
  const footerInset = showFooter ? footerHeight : 0;
  // On mobile web the keyboard covers the bottom of the page; shrink the shell
  // to the visible viewport so the composer stays right above the keyboard.
  const keyboardViewportHeight = keyboard.visible && keyboard.viewportHeight
    ? keyboard.viewportHeight
    : null;

  // Presence heartbeat: server-timestamped activity while signed in and the
  // app is foregrounded. Nothing is written for guests.
  useEffect(() => {
    if (!userId || !backend) return;
    let stopped = false;
    const beat = () => {
      if (stopped) return;
      void sendHeartbeat(backend).catch(() => undefined);
    };
    beat();
    const interval = setInterval(beat, 45_000);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') beat();
    });
    return () => {
      stopped = true;
      clearInterval(interval);
      subscription.remove();
    };
  }, [userId]);

  return (
    <View
      style={keyboardViewportHeight && Platform.OS === 'web'
        ? {
            flexDirection: 'row',
            backgroundColor: colors.background,
            height: keyboardViewportHeight,
            flexGrow: 0,
            flexShrink: 0,
            flexBasis: keyboardViewportHeight,
          }
        : { flex: 1, flexDirection: 'row', backgroundColor: colors.background }}
    >
      {!compact ? <Sidebar collapsed={collapsed} unreadMessages={unreadMessages} onToggleCollapse={() => setCollapsed(!collapsed)} /> : null}
      <View style={{ flex: 1, minWidth: 0 }}>
        {!immersive ? <TopNav compact={compact} /> : null}
        <ShellBottomInsetContext.Provider value={footerInset}>
          <View style={{ flex: 1, minHeight: 0 }}>{children}</View>
          {showFooter ? <MobileNav unreadMessages={unreadMessages} onHeight={setFooterHeight} /> : null}
        </ShellBottomInsetContext.Provider>
      </View>
    </View>
  );
}

function Sidebar({ collapsed, onToggleCollapse, unreadMessages }: { collapsed: boolean; onToggleCollapse: () => void; unreadMessages: number }) {
  const { colors, radii, type, reduceMotion } = useTheme();
  const { profile, email, isDemo } = useSession();
  const isActive = useActiveRoute();
  const router = useRouter();
  const name = profile?.display_name ?? 'Your account';
  const handle = profile?.username ? `@${profile.username}` : email ?? '';
  const [widthValue] = useState(() => new Animated.Value(collapsed ? 84 : 252));

  useEffect(() => {
    Animated.timing(widthValue, {
      toValue: collapsed ? 84 : 252,
      duration: reduceMotion ? 0 : 220,
      useNativeDriver: false,
    }).start();
  }, [collapsed, reduceMotion, widthValue]);

  const toggle = (
    <PressableScale
      onPress={onToggleCollapse}
      accessibilityLabel={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
      style={{ width: 34, height: 34 }}
    >
      <View style={{ width: 34, height: 34, borderRadius: 11, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.backgroundAlt, borderWidth: 1, borderColor: colors.line }}>
        <Feather name={collapsed ? 'chevron-right' : 'chevron-left'} size={16} color={colors.inkSoft} />
      </View>
    </PressableScale>
  );

  return (
    <Animated.View
      style={{
        width: widthValue,
        backgroundColor: colors.nav,
        borderRightWidth: 1,
        borderRightColor: colors.line,
        paddingHorizontal: collapsed ? 12 : 18,
        paddingTop: 22,
        paddingBottom: 18,
        justifyContent: 'space-between',
        overflow: 'hidden',
      }}
    >
      <View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 11, minHeight: 42, paddingHorizontal: collapsed ? 0 : 2, marginBottom: 22 }}>
          <TachiReelMark size={38} />
          {!collapsed ? (
            <>
              <View style={{ flex: 1 }}>
                <TachiReelWordmark size={25} />
              </View>
              {toggle}
            </>
          ) : null}
        </View>

        {collapsed ? (
          <View style={{ alignItems: 'center', marginBottom: 18 }}>
            <Tooltip label="Expand sidebar" side="right">{toggle}</Tooltip>
          </View>
        ) : null}

        {isDemo && !collapsed ? (
          <View style={{ marginBottom: 14, paddingHorizontal: 4 }}>
            <Badge label="Preview mode" tone="butter" />
          </View>
        ) : null}

        <View style={{ gap: 5 }}>
          {NAV.map((item) => {
            const active = isActive(item.href);
            const isInbox = item.label === 'Inbox';
            const unreadCount = isInbox ? unreadMessages : 0;
            const row = (
              <PressableScale
                key={item.label}
                accessibilityLabel={item.label}
                accessibilityRole="tab"
                focusRingMode="keyboard"
                onPress={() => router.push(item.href)}
                style={{ alignSelf: 'stretch' }}
              >
                <View
                  style={{
                    height: 46,
                    borderRadius: radii.control,
                    paddingHorizontal: collapsed ? 0 : 13,
                    justifyContent: collapsed ? 'center' : 'flex-start',
                    alignItems: 'center',
                    flexDirection: 'row',
                    gap: 12,
                    backgroundColor: active ? colors.navActive : 'transparent',
                    borderWidth: 1,
                    borderColor: 'transparent',
                    ...surfaceTransition(),
                  }}
                >
                  <Feather name={item.icon} size={19} color={active ? colors.accent : colors.muted} />
                  {!collapsed ? (
                    <Text
                      numberOfLines={1}
                      style={[type.bodyMedium, { color: active ? colors.ink : colors.inkSoft, flex: 1, fontWeight: active ? '600' : '500' }]}
                    >
                      {item.label}
                    </Text>
                  ) : null}
                  {!collapsed && isInbox && unreadMessages > 0 ? (
                      <View style={{ minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 5, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' }}>
                        <Text style={{ color: colors.accentContrast, fontSize: 10, fontWeight: '700', lineHeight: 13 }}>
                          {unreadMessages > 99 ? '99+' : unreadMessages}
                        </Text>
                      </View>
                    ) : (!collapsed && active ? <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: colors.accent }} /> : null)}
                </View>
              </PressableScale>
            );
            return collapsed ? <Tooltip key={`tip-${item.label}`} label={item.label} side="right">{row}</Tooltip> : row;
          })}
        </View>

        {!collapsed ? (
          <Pressable
            onPress={() => router.push('/(tabs)/create')}
            accessibilityRole="button"
            accessibilityLabel="Create a post"
            style={({ pressed }) => ({
              marginTop: 20,
              borderRadius: radii.control,
              backgroundColor: pressed ? colors.accentSoft : colors.accentSoft,
              borderWidth: 1,
              borderColor: colors.line,
              padding: 13,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 10,
            })}
          >
            <View style={{ width: 30, height: 30, borderRadius: 10, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' }}>
              <Feather name="feather" size={15} color={colors.accentContrast} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[type.smallMedium, { color: colors.ink }]}>Share a moment</Text>
              <Text style={[type.small, { color: colors.muted, fontSize: 10 }]}>Photo, video or thought</Text>
            </View>
          </Pressable>
        ) : null}
      </View>

      <View style={{ gap: 10 }}>
        <ProfileMenu
          label="Account options"
          align="left"
          trigger={
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, padding: collapsed ? 3 : 7, borderRadius: radii.input, backgroundColor: colors.backgroundAlt, borderWidth: 1, borderColor: colors.line }}>
              <Avatar uri={profile?.avatar_url} name={name} size={collapsed ? 34 : 36} />
              {!collapsed ? (
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text numberOfLines={1} style={[type.smallMedium, { color: colors.ink }]}>{name}</Text>
                  <Text numberOfLines={1} style={[type.small, { color: colors.muted, fontSize: 10 }]}>{handle}</Text>
                </View>
              ) : null}
              {!collapsed ? <Feather name="chevron-up" size={13} color={colors.muted} /> : null}
            </View>
          }
        />
        {!collapsed ? (
          <Text style={[type.small, { color: colors.mutedLight, fontSize: 9, paddingHorizontal: 10 }]}>A softer corner of the internet.</Text>
        ) : null}
      </View>
    </Animated.View>
  );
}

const SEARCH_ICONS: Record<SearchSuggestion['group'], IconName> = {
  People: 'user',
  Posts: 'image',
  Hashtags: 'hash',
  Places: 'map-pin',
};

function TopNav({ compact }: { compact: boolean }) {
  const { colors, radii, type, resolved, toggleTheme } = useTheme();
  const { profile, userId, isDemo } = useSession();
  const notifications = useQuery(api.notifications.get_my_notifications, userId && !isDemo ? {} : 'skip');
  const unreadNotifications = notifications?.unread_count ?? 0;
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const showWordmark = !compact || width >= 420;
  const { show } = useToast();
  const [query, setQuery] = useState('');
  const [suggestions, setSuggestions] = useState<SearchSuggestion[]>([]);
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  const [highlight, setHighlight] = useState(-1);
  const name = profile?.display_name ?? 'Your account';

  useEffect(() => {
    let active = true;
    const value = query.trim();
    if (!value) return () => { active = false; };
    const timer = setTimeout(() => {
      if (!active) return;
      setSearching(true);
      void getSearchSuggestions(value)
        .then((results) => {
          if (!active) return;
          setSuggestions(results);
          setHighlight(-1);
        })
        .catch(() => {
          if (active) setSuggestions([]);
        })
        .finally(() => {
          if (active) setSearching(false);
        });
    }, 220);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [query]);

  const submitSearch = (value = query) => {
    const clean = value.trim();
    setSuggestionsOpen(false);
    setMobileSearchOpen(false);
    router.push(clean ? { pathname: '/(tabs)/discover', params: { q: clean } } : '/(tabs)/discover');
  };

  const openSuggestion = (item: SearchSuggestion) => {
    setSuggestionsOpen(false);
    setMobileSearchOpen(false);
    setQuery(item.label);
    if (item.group === 'People' && item.username) {
      router.push({ pathname: '/(tabs)/user/[username]', params: { username: item.username } });
    } else if (item.group === 'Posts' && item.postId) {
      router.push({ pathname: '/(tabs)/post/[postId]', params: { postId: item.postId } });
    } else {
      submitSearch(item.query ?? item.label);
    }
  };

  const onSearchKeys = (event: { nativeEvent?: { key?: string }; key?: string; preventDefault?: () => void }) => {
    if (event.nativeEvent?.key === 'Escape' || event.key === 'Escape') {
      setSuggestionsOpen(false);
      return;
    }
    const key = event.nativeEvent?.key ?? event.key;
    if (key === 'ArrowDown') {
      event.preventDefault?.();
      setSuggestionsOpen(true);
      setHighlight((current) => Math.min(current + 1, suggestions.length - 1));
    } else if (key === 'ArrowUp') {
      event.preventDefault?.();
      setHighlight((current) => Math.max(current - 1, 0));
    } else if (key === 'Enter') {
      if (suggestionsOpen && highlight >= 0 && suggestions[highlight]) openSuggestion(suggestions[highlight]);
      else submitSearch();
    }
  };

  const suggestionsView = suggestionsOpen && query.trim().length > 0 ? (
    <FadeIn style={{ position: 'absolute', top: compact ? 50 : 54, left: 0, right: 0, maxHeight: 360, zIndex: 45 }}>
      <View
        style={{
          backgroundColor: colors.surfaceRaised,
          borderWidth: 1,
          borderColor: colors.line,
          borderRadius: radii.card,
          padding: 6,
        }}
      >
      {searching && suggestions.length === 0 ? (
        <Text style={[type.small, { color: colors.muted, padding: 12 }]}>Looking for moments…</Text>
      ) : suggestions.length === 0 ? (
        <Text style={[type.small, { color: colors.muted, padding: 12 }]}>No matches yet. Press Enter to search everything.</Text>
      ) : (
        <ScrollView nestedScrollEnabled showsVerticalScrollIndicator={false}>
          {suggestions.map((item, index) => (
            <Pressable
              key={item.id}
              onPress={() => openSuggestion(item)}
              accessibilityRole="button"
              accessibilityLabel={`${item.group}: ${item.label}`}
              style={({ pressed, hovered }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                gap: 10,
                paddingVertical: 8,
                paddingHorizontal: 9,
                borderRadius: radii.control,
                backgroundColor: index === highlight || hovered || pressed ? colors.backgroundAlt : 'transparent',
              })}
            >
              {item.group === 'People' && item.image ? (
                <Avatar uri={item.image} name={item.label} size={30} />
              ) : (
                <View style={{ width: 30, height: 30, borderRadius: 10, backgroundColor: colors.accentSoft, alignItems: 'center', justifyContent: 'center' }}>
                  <Feather name={SEARCH_ICONS[item.group]} size={14} color={colors.accent} />
                </View>
              )}
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text numberOfLines={1} style={[type.smallMedium, { color: colors.ink }]}>{item.label}</Text>
                <Text numberOfLines={1} style={[type.tiny, { color: colors.muted, fontSize: 9 }]}>{item.group}{item.detail ? ` · ${item.detail}` : ''}</Text>
              </View>
              <Feather name="arrow-up-left" size={13} color={colors.mutedLight} />
            </Pressable>
          ))}
        </ScrollView>
      )}
      </View>
    </FadeIn>
  ) : null;

  const searchField = (
    <View style={{ position: 'relative', flex: 1, maxWidth: compact ? undefined : 460 }}>
      <SearchField
        value={query}
        onChangeText={(value) => {
          setQuery(value);
          setSuggestionsOpen(true);
          if (!value.trim()) {
            setSuggestions([]);
            setSearching(false);
            setHighlight(-1);
          }
        }}
        onSubmit={() => submitSearch()}
        onFocus={() => setSuggestionsOpen(true)}
        onBlur={() => {
          setTimeout(() => setSuggestionsOpen(false), 120);
        }}
        onKeyDown={onSearchKeys}
        placeholder="Search people, captions, places"
      />
      {suggestionsView}
    </View>
  );

  return (
    <View
      style={{
        paddingTop: compact ? insets.top : 0,
        backgroundColor: colors.nav,
        borderBottomWidth: 1,
        borderBottomColor: colors.line,
        zIndex: 30,
      }}
    >
      <View
        style={{
          minHeight: compact ? 62 : 76,
          paddingHorizontal: compact ? 16 : 24,
          paddingVertical: compact ? 6 : 0,
          flexDirection: 'row',
          alignItems: 'center',
          gap: compact ? 6 : 12,
        }}
      >
        {compact ? (
          <Pressable onPress={() => router.push('/(tabs)/home')} accessibilityLabel="TachiReel home" style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <TachiReelMark size={32} />
            {showWordmark ? <TachiReelWordmark size={21} /> : null}
          </Pressable>
        ) : searchField}

        <View style={{ flex: 1 }} />

        {compact ? (
          <IconButton
            icon={mobileSearchOpen ? 'x' : 'search'}
            label={mobileSearchOpen ? 'Close search' : 'Search'}
            variant="ghost"
            size={38}
            onPress={() => setMobileSearchOpen((current) => !current)}
          />
        ) : null}

        <IconButton
          icon={resolved === 'dark' ? 'sun' : 'moon'}
          label="Toggle theme"
          variant="ghost"
          size={38}
          onPress={() => {
            toggleTheme();
            show(`${resolved === 'dark' ? 'Light' : 'Dark'} appearance`, 'info');
          }}
        />
        <View style={{ position: 'relative' }}>
          <IconButton icon="bell" label="Notifications" variant="ghost" size={38} onPress={() => router.push(ROUTES.notifications)} />
          {unreadNotifications > 0 ? (
            <View
              pointerEvents="none"
              style={{
                position: 'absolute',
                top: -4,
                right: -4,
                minWidth: 17,
                height: 17,
                borderRadius: 9,
                paddingHorizontal: 4,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: colors.danger,
                borderWidth: 2,
                borderColor: colors.nav,
              }}
            >
              <Text style={{ color: colors.accentContrast, fontSize: 9, fontWeight: '700', lineHeight: 11 }}>{unreadNotifications > 99 ? '99+' : unreadNotifications}</Text>
            </View>
          ) : null}
        </View>
        <ProfileMenu
          label="Account menu"
          align="right"
          trigger={<Avatar uri={profile?.avatar_url} name={name} size={36} />}
        />
      </View>
      {compact && mobileSearchOpen ? (
        <View style={{ paddingHorizontal: 16, paddingBottom: 12 }}>{searchField}</View>
      ) : null}
    </View>
  );
}

function MobileNav({ onHeight, unreadMessages }: { onHeight: (height: number) => void; unreadMessages: number }) {
  const { type, reduceMotion } = useTheme();
  const router = useRouter();
  const isActive = useActiveRoute();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const itemWidth = Math.max(42, Math.floor((width - 16) / MOBILE_NAV.length));
  // Reelyx-reference bar: dark translucent surface, muted inactive, red active/create.
  const barBg = 'rgba(20, 18, 18, 0.94)';
  const barBorder = 'rgba(255,255,255,0.08)';
  const inactive = 'rgba(245,241,233,0.62)';
  const activeColor = '#F5F1E9';
  const reelRed = '#C8341D';

  return (
    <View
      onLayout={(event) => onHeight(event.nativeEvent.layout.height)}
      style={{
        flexDirection: 'row',
        alignItems: 'flex-end',
        justifyContent: 'space-around',
        paddingHorizontal: 8,
        paddingTop: 8,
        paddingBottom: Math.max(insets.bottom, 8),
        backgroundColor: barBg,
        borderTopWidth: 1,
        borderTopColor: barBorder,
      }}
    >
      {MOBILE_NAV.map((item) => {
        const isCreate = item.label === 'Create';
        const active = !isCreate && isActive(item.href);

        if (isCreate) {
          return (
            <Pressable
              key={item.label}
              onPress={() => router.push(item.href)}
              accessibilityLabel="Create"
              accessibilityRole="button"
              style={({ pressed }) => ({ alignItems: 'center', width: itemWidth, marginTop: -14, opacity: pressed ? 0.86 : 1 })}
            >
              <View
                style={{
                  width: Math.min(48, itemWidth - 4),
                  height: 40,
                  borderRadius: 14,
                  backgroundColor: reelRed,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Feather name="plus" size={24} color="#F5F1E9" />
              </View>
              <Text style={[type.tiny, { fontSize: 10, color: inactive, marginTop: 5 }]}>{item.label}</Text>
            </Pressable>
          );
        }

        return (
          <Pressable
            key={item.label}
            onPress={() => router.push(item.href)}
            accessibilityLabel={item.label}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            style={({ pressed }) => ({
              alignItems: 'center',
              width: itemWidth,
              minHeight: 52,
              justifyContent: 'flex-end',
              opacity: pressed ? 0.82 : 1,
              paddingBottom: 2,
            })}
          >
            <View>
              {FOOTER_ICONS[item.label] ? (
                <FooterIcon name={FOOTER_ICONS[item.label]} size={22} color={active ? activeColor : inactive} />
              ) : (
                <Feather name={item.icon} size={22} color={active ? activeColor : inactive} />
              )}
              {item.label === 'Inbox' && unreadMessages > 0 ? (
                <View
                  pointerEvents="none"
                  style={{
                    position: 'absolute',
                    top: -4,
                    right: -8,
                    minWidth: 18,
                    height: 18,
                    borderRadius: 9,
                    paddingHorizontal: 4,
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: reelRed,
                    borderWidth: 2,
                    borderColor: barBg,
                  }}
                >
                  <Text style={{ color: '#F5F1E9', fontSize: 9, fontWeight: '700', lineHeight: 11 }}>{unreadMessages > 99 ? '99+' : unreadMessages}</Text>
                </View>
              ) : null}
            </View>
            <Text numberOfLines={1} style={[type.tiny, { fontSize: width < 360 ? 8 : 9, color: active ? activeColor : inactive, marginTop: 4, fontFamily: active ? 'PlusJakartaSans_600SemiBold' : 'PlusJakartaSans_500Medium' }]}>{item.label}</Text>
            <View style={{ width: 22, height: 2, borderRadius: 2, marginTop: 5, backgroundColor: active ? reelRed : 'transparent', opacity: reduceMotion ? 1 : 1 }} />
          </Pressable>
        );
      })}
    </View>
  );
}
