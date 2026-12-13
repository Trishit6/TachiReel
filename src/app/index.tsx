import { publicPageMetadata } from '../lib/seo';
import { useEffect, useRef } from 'react';
import { Pressable, ScrollView, Text, View, useWindowDimensions, type ScrollViewInstance } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Link, router } from 'expo-router';
import Feather from '@expo/vector-icons/Feather';
import { TachiReelMark, TachiReelWordmark } from '../components/Brand';
import { HeroSection } from '../components/hero/HeroSection';
import { ClayButton, ClayCard } from '../components/ui';
import { useConvexAuth, useQuery } from '../lib/backend';
import { api } from '../lib/backend';
import { useSession } from '../lib/session';
import { useTheme } from '../theme/theme';
import { useHydrated } from '../hooks/useHydrated';
import { landingAuthView } from '../lib/hydration';

const FEATURES = [
  { icon: 'compass' as const, title: 'Discover inspiration', copy: 'A feed that feels like flipping through a beautifully edited magazine, not a shouting match.', tone: 'sage' as const },
  { icon: 'camera' as const, title: 'Share your moments', copy: 'Photos, short videos, and small thoughts. Keep the everyday things that matter to you.', tone: 'mint' as const },
  { icon: 'users' as const, title: 'Connect with people', copy: 'Follow the people who make your day softer. Conversations stay private and intentional.', tone: 'peach' as const },
];

const HIGHLIGHTS = [
  { icon: 'shield' as const, title: 'Private by design', copy: 'Teen accounts start private with sensitive content off and guardian consent built in.' },
  { icon: 'sun' as const, title: 'A calmer feed', copy: 'No endless noise. Just the people, places, and ideas you actually chose.' },
  { icon: 'message-circle' as const, title: 'Real conversations', copy: 'Direct messages, comments, and follows without the pressure of a public scoreboard.' },
  { icon: 'heart' as const, title: 'Kind by default', copy: 'Small interactions, soft edges, and a community designed to feel welcoming.' },
];

export default function IndexScreen() {
  const { colors, type, resolved, toggleTheme } = useTheme();
  const hydrated = useHydrated();
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const wide = hydrated ? width >= 960 : false;
  const showWordmark = hydrated ? width >= 370 : false;
  const scrollRef = useRef<ScrollViewInstance | null>(null);
  const sectionY = useRef<Record<string, number>>({});
  const { isAuthenticated, isLoading } = useConvexAuth();
  const me = useQuery(api.users.me, isAuthenticated ? {} : 'skip');
  const { signOut } = useSession();
  const signedIn = landingAuthView(hydrated, isLoading, isAuthenticated) === 'member';
  const authReady = hydrated && !isLoading;
  const shownTheme = hydrated ? resolved : 'light';

  useEffect(() => {
    if (isLoading || !isAuthenticated || !me) return;
    if (me.account_status === 'pending_guardian') router.replace('/guardian-pending');
    else if (me.account_status === 'active') router.replace('/(tabs)/home');
    else if (me.account_status === 'deactivated' || me.account_status === 'banned') {
      router.replace('/(tabs)/settings');
    }
  }, [isAuthenticated, isLoading, me]);

  const handleLogout = async () => {
    await signOut().catch(() => undefined);
  };

  const jump = (key: string) => {
    scrollRef.current?.scrollTo({ y: sectionY.current[key] ?? 0, animated: true });
  };

  // Pre-compute JSX elements that use .map() to avoid TypeScript parsing issues
  const navItems = [
    { key: 'discover', label: 'Discover' },
    { key: 'community', label: 'Community' },
    { key: 'safety', label: 'Safety' },
  ];

  const featureElements = FEATURES.map((feature) => (
    <ClayCard key={feature.title} style={{ flexGrow: 1, flexBasis: wide ? 280 : '100%', padding: 24, minHeight: 220 }} radius={28}>
      <View style={{ width: 58, height: 58, borderRadius: 20, backgroundColor: colors[`${feature.tone}Soft` as 'sageSoft'], alignItems: 'center', justifyContent: 'center', marginBottom: 18 }}>
        <View style={{ width: 42, height: 42, borderRadius: 15, backgroundColor: colors[feature.tone], alignItems: 'center', justifyContent: 'center' }}>
          <Feather name={feature.icon} size={20} color={colors.ink} />
        </View>
      </View>
      <Text style={[type.h3, { color: colors.ink }]}>{feature.title}</Text>
      <Text style={[type.small, { color: colors.muted, marginTop: 7 }]}>{feature.copy}</Text>
    </ClayCard>
  ));

  const highlightElements = HIGHLIGHTS.map((item) => (
    <ClayCard key={item.title} style={{ flexGrow: 1, flexBasis: wide ? '46%' : '100%', padding: 20 }} elevated="soft">
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <View style={{ width: 34, height: 34, borderRadius: 12, backgroundColor: colors.mintSoft, alignItems: 'center', justifyContent: 'center' }}>
          <Feather name={item.icon} size={15} color={colors.success} />
        </View>
        <Text style={[type.smallMedium, { color: colors.ink }]}>{item.title}</Text>
      </View>
      <Text style={[type.small, { color: colors.muted, marginTop: 8 }]}>{item.copy}</Text>
    </ClayCard>
  ));

  const footerProductLinks = [
    { label: 'Home feed', href: '/home' },
    { label: 'Reels', href: '/reelyx' },
    { label: 'Explore', href: '/discover' },
  ] as const;

  const footerSafetyLinks = [
    { label: 'Community guidelines', href: '/support/articles/community-guidelines' },
    { label: 'Teen safety', href: '/support/articles/teen-safety' },
    { label: 'Privacy', href: '/support/articles/privacy' },
  ] as const;

  const footerAccountLinksSignedIn = [
    { label: 'Your dashboard', href: '/(tabs)/home' },
    { label: 'Settings', href: '/(tabs)/settings' },
  ] as const;

  const footerAccountLinksSignedOut = [
    { label: 'Log in', href: '/auth' },
    { label: 'Get started', href: '/auth' },
    { label: 'Guardian review', href: '/guardian-consent' },
  ] as const;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }} edges={['bottom']}>
      <ScrollView ref={scrollRef} showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 0 }}>
        <View
          style={{
            width: '100%',
            maxWidth: 1240,
            alignSelf: 'center',
            paddingHorizontal: wide ? 40 : 20,
            paddingTop: insets.top + 8,
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingBottom: 12, minHeight: 44 }}>
            <Pressable
              accessibilityLabel="Back to top"
              onPress={() => scrollRef.current?.scrollTo({ y: 0, animated: true })}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}
            >
              <TachiReelMark size={36} />
              {showWordmark && <TachiReelWordmark size={24} />}
            </Pressable>

            {wide ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                {navItems.map((item) => (
                  <Pressable
                    key={item.key}
                    onPress={() => scrollRef.current?.scrollTo({ y: sectionY.current[item.key] ?? 0, animated: true })}
                    style={({ pressed }) => ({
                      paddingHorizontal: 13,
                      paddingVertical: 8,
                      borderRadius: 10,
                      backgroundColor: pressed ? colors.backgroundAlt : 'transparent',
                    })}
                  >
                    <Text style={[type.smallMedium, { color: colors.inkSoft }]}>{item.label}</Text>
                  </Pressable>
                ))}
              </View>
            ) : null}

            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={shownTheme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
                onPress={toggleTheme}
                hitSlop={6}
                style={({ pressed }) => ({
                  width: 40,
                  height: 40,
                  borderRadius: 12,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: pressed ? colors.backgroundAlt : 'transparent',
                })}
              >
                <Feather name={shownTheme === 'dark' ? 'sun' : 'moon'} size={18} color={colors.inkSoft} />
              </Pressable>

              {authReady && signedIn ? (
                <>
                  <Pressable
                    onPress={() => router.replace('/(tabs)/home')}
                    accessibilityRole="button"
                    accessibilityLabel="Open your dashboard"
                    style={{ paddingHorizontal: 14, paddingVertical: 9 }}
                  >
                    <Text style={[type.buttonSmall, { color: colors.inkSoft }]}>Open app</Text>
                  </Pressable>
                  <ClayButton label="Log out" variant="secondary" size="sm" icon="log-out" onPress={() => void handleLogout()} />
                </>
              ) : (
                <>
                  {wide ? (
                    <Pressable onPress={() => router.push('/auth')} style={{ paddingHorizontal: 14, paddingVertical: 9 }}>
                      <Text style={[type.buttonSmall, { color: colors.inkSoft }]}>Log in</Text>
                    </Pressable>
                  ) : null}
                  <ClayButton label={wide ? 'Get started' : 'Join'} size="sm" onPress={() => router.push('/auth')} />
                </>
              )}
            </View>
          </View>
        </View>

        <HeroSection wide={wide} isAuthenticated={signedIn} />

        <View
          onLayout={(event) => { sectionY.current.discover = event.nativeEvent.layout.y; }}
          style={{ width: '100%', maxWidth: 1240, alignSelf: 'center', paddingHorizontal: wide ? 40 : 20, paddingVertical: wide ? 48 : 28 }}
        >
          <Text style={[type.tiny, { color: colors.accent, marginBottom: 8 }]}>Made for the everyday</Text>
          <Text style={[wide ? type.h1 : type.h2, { color: colors.ink, maxWidth: 640 }]}>
            A social app with softer edges.
          </Text>
          <Text style={[type.body, { color: colors.muted, maxWidth: 540, marginTop: 8 }]}>
            Everything you need to share a little life, without the parts that make you want to put your phone down.
          </Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 18, marginTop: 24 }}>
            {featureElements}
          </View>
        </View>

        <View
          onLayout={(event) => { sectionY.current.community = event.nativeEvent.layout.y; }}
          style={{ backgroundColor: colors.backgroundAlt, borderTopWidth: 1, borderBottomWidth: 1, borderColor: colors.line }}
        >
          <View style={{ width: '100%', maxWidth: 1240, alignSelf: 'center', paddingHorizontal: wide ? 40 : 20, paddingVertical: wide ? 52 : 32 }}>
            <View style={{ flexDirection: wide ? 'row' : 'column', gap: wide ? 48 : 20, alignItems: wide ? 'center' : 'stretch' }}>
              <View style={{ flex: 1 }}>
                <Text style={[type.tiny, { color: colors.success, marginBottom: 8 }]}>A community, not an audience</Text>
                <Text style={[wide ? type.displaySm : type.h2, { color: colors.ink, maxWidth: 520 }]}>
                  Find your people. Keep your peace.
                </Text>
                <Text style={[type.body, { color: colors.muted, maxWidth: 500, marginTop: 12 }]}>
                  Follow thoughtfully, comment kindly, and message privately. TachiReel is built around small circles and real connection.
                </Text>
                <View style={{ flexDirection: 'row', gap: 10, marginTop: 24, flexWrap: 'wrap' }}>
                  {signedIn ? (
                    <ClayButton label="Open your dashboard" icon="home" onPress={() => router.replace('/(tabs)/home')} />
                  ) : (
                    <>
                      <ClayButton label="Join TachiReel" icon="heart" onPress={() => router.push('/auth')} />
                      <ClayButton label="Explore the app" variant="secondary" icon="compass" onPress={() => router.push('/auth')} />
                    </>
                  )}
                </View>
              </View>
              <View style={{ flex: 1, gap: 12 }}>
                {[
                  { icon: 'image' as const, title: 'Slow feeds', copy: 'A feed shaped by who you follow, not by who paid the most.' },
                  { icon: 'message-square' as const, title: 'Quiet messages', copy: 'Real conversations, kept between the people in them.' },
                  { icon: 'users' as const, title: 'Small circles', copy: 'Your circle, your pace. Follow the people who feel like home.' },
                ].map((item) => (
                  <ClayCard key={item.title} style={{ flexDirection: 'row', alignItems: 'center', gap: 14, padding: 16 }} elevated="soft">
                    <View style={{ width: 42, height: 42, borderRadius: 15, backgroundColor: colors.surfaceRaised, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.line }}>
                      <Feather name={item.icon} size={18} color={colors.accent} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={[type.smallMedium, { color: colors.ink }]}>{item.title}</Text>
                      <Text style={[type.small, { color: colors.muted, marginTop: 2 }]}>{item.copy}</Text>
                    </View>
                    <Feather name="check" size={16} color={colors.success} />
                  </ClayCard>
                ))}
              </View>
            </View>
          </View>
        </View>

        <View
          onLayout={(event) => { sectionY.current.safety = event.nativeEvent.layout.y; }}
          style={{ width: '100%', maxWidth: 1240, alignSelf: 'center', paddingHorizontal: wide ? 40 : 20, paddingVertical: wide ? 52 : 32 }}
        >
          <Text style={[type.tiny, { color: colors.peach, marginBottom: 8 }]}>Thoughtfully built</Text>
          <Text style={[wide ? type.h1 : type.h2, { color: colors.ink, maxWidth: 620 }]}>
            The good parts of social, with the sharp edges softened.
          </Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 14, marginTop: 24 }}>
            {highlightElements}
          </View>
        </View>

        <View style={{ width: '100%', maxWidth: 1240, alignSelf: 'center', paddingHorizontal: wide ? 40 : 20, paddingBottom: wide ? 56 : 32 }}>
          <ClayCard style={{ padding: wide ? 36 : 24, alignItems: 'center', backgroundColor: colors.accentSoft }} elevated="floating" radius={32}>
            <View style={{ flexDirection: 'row', gap: 8, marginBottom: 14 }}>
              {[colors.mint, colors.peach, colors.butter].map((color, i) => (
                <View key={i} style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: color }} />
              ))}
            </View>
            <Text style={[wide ? type.displaySm : type.h2, { color: colors.ink, textAlign: 'center', maxWidth: 620 }]}>
              Your little corner is waiting.
            </Text>
            <Text style={[type.body, { color: colors.inkSoft, textAlign: 'center', maxWidth: 460, marginTop: 10 }]}>
              Bring the moments that matter. Leave the noise behind.
            </Text>
            <View style={{ marginTop: 22 }}>
              {signedIn ? (
                <ClayButton label="Go to your dashboard" size="lg" iconRight="arrow-right" onPress={() => router.replace('/(tabs)/home')} />
              ) : (
                <ClayButton label="Get started — it's free" size="lg" iconRight="arrow-right" onPress={() => router.push('/auth')} />
              )}
            </View>
          </ClayCard>
        </View>

        <View style={{ borderTopWidth: 1, borderTopColor: colors.line, backgroundColor: colors.surface }}>
          <View style={{ width: '100%', maxWidth: 1240, alignSelf: 'center', paddingHorizontal: wide ? 40 : 20, paddingVertical: 32, flexDirection: wide ? 'row' : 'column', justifyContent: 'space-between', gap: 20 }}>
            <View style={{ maxWidth: 300 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 9, marginBottom: 8 }}>
                <TachiReelMark size={30} />
                <TachiReelWordmark size={20} />
              </View>
              <Text style={[type.small, { color: colors.muted }]}>Capture. Share. Explore. Your little corner of the internet.</Text>
            </View>
            <View style={{ flexDirection: 'row', gap: wide ? 56 : 36, flexWrap: 'wrap' }}>
              <View style={{ gap: 7 }}>
                <Text style={[type.tiny, { color: colors.mutedLight }]}>Product</Text>
                {footerProductLinks.map((item) => (
                  <Link key={item.label} href={item.href} asChild>
                    <Pressable accessibilityLabel={`Open ${item.label}`}>
                      <Text style={[type.small, { color: colors.muted }]}>{item.label}</Text>
                    </Pressable>
                  </Link>
                ))}
              </View>
              <View style={{ gap: 7 }}>
                <Text style={[type.tiny, { color: colors.mutedLight }]}>Safety</Text>
                {footerSafetyLinks.map((item) => (
                  <Link key={item.label} href={item.href} asChild>
                    <Pressable accessibilityLabel={`Open ${item.label}`}>
                      <Text style={[type.small, { color: colors.muted }]}>{item.label}</Text>
                    </Pressable>
                  </Link>
                ))}
              </View>
              <View style={{ gap: 7 }}>
                <Text style={[type.tiny, { color: colors.mutedLight }]}>Account</Text>
                {(signedIn
                  ? footerAccountLinksSignedIn
                  : footerAccountLinksSignedOut
                ).map((item) => (
                  <Link key={item.label} href={item.href} asChild>
                    <Pressable accessibilityLabel={`Open ${item.label}`}>
                      <Text style={[type.small, { color: colors.muted }]}>{item.label}</Text>
                    </Pressable>
                  </Link>
                ))}
              </View>
            </View>
          </View>
          <View style={{ width: '100%', maxWidth: 1240, alignSelf: 'center', paddingHorizontal: wide ? 40 : 20, paddingBottom: 24 }}>
            <View style={{ height: 1, backgroundColor: colors.line, marginBottom: 14 }} />
            <Text style={[type.small, { color: colors.mutedLight, fontSize: 10 }]}>© {hydrated ? `${new Date().getFullYear()} ` : ''}TachiReel. Made for softer days.</Text>
          </View>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

export function generateMetadata() {
  return publicPageMetadata({
    title: "Gentle photo & short-video sharing",
    description: "TachiReel is a gentle photo and short-video social app for sharing everyday moments with a small circle.",
    path: "/",
  });
}