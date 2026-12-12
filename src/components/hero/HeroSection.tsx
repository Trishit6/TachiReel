import { useState } from 'react';
import { router } from 'expo-router';
import { Platform, Pressable, Text, View, useWindowDimensions, type ViewStyle } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import { LinearGradient } from 'expo-linear-gradient';
import { SemanticHeading } from '../SemanticHeading';
import { useTheme } from '../../theme/theme';
import { HeroScene } from './HeroScene';
import { HERO } from './heroTheme';
import { useHydrated } from '../../hooks/useHydrated';

type HeroSectionProps = {
  wide: boolean;
  isAuthenticated?: boolean;
};

/**
 * Landing-page hero. Copy sits in a tightly grouped left column; the 3D
 * composition and its caption sit on the right. On narrow screens the copy
 * comes first and the scene stacks underneath.
 *
 * The section is full-bleed dark so the composition reads as one editorial
 * canvas, while the navbar and the rest of the page keep their existing theme.
 */
export function HeroSection({ wide, isAuthenticated = false }: HeroSectionProps) {
  const { type } = useTheme();
  const hydrated = useHydrated();
  const { height } = useWindowDimensions();
  const shortViewport = hydrated && height > 0 && height < 820;

  return (
    <LinearGradient
      colors={[HERO.bg, '#1F221E', '#20231F']}
      start={{ x: 0.1, y: 0 }}
      end={{ x: 0.9, y: 1 }}
      style={{ width: '100%' }}
    >
      <View
        style={{
          width: '100%',
          maxWidth: 1240,
          alignSelf: 'center',
          paddingHorizontal: wide ? 40 : 20,
          paddingTop: wide ? (shortViewport ? 20 : 28) : 24,
          paddingBottom: wide ? (shortViewport ? 24 : 36) : 30,
        }}
      >
        <View
          style={{
            flexDirection: wide ? 'row' : 'column',
            alignItems: wide ? 'center' : 'stretch',
            gap: wide ? 40 : 26,
          }}
        >
          <View style={{ flex: wide ? 1 : undefined, maxWidth: wide ? 560 : '100%', minWidth: 0 }}>
            <View
              style={{
                alignSelf: 'flex-start',
                flexDirection: 'row',
                alignItems: 'center',
                gap: 7,
                backgroundColor: HERO.sageSoft,
                borderWidth: 1,
                borderColor: 'rgba(168,185,155,0.32)',
                borderRadius: 999,
                paddingHorizontal: 12,
                paddingVertical: 6,
                marginBottom: 16,
              }}
            >
              <Feather name="star" size={11} color={HERO.sage} />
              <Text style={[type.tiny, { color: HERO.sage, fontSize: 9.5, letterSpacing: 0.5 }]}>
                Your little corner of the internet
              </Text>
            </View>

            <SemanticHeading
              style={[
                type.display,
                {
                  color: HERO.cream,
                  fontSize: wide ? 54 : 34,
                  letterSpacing: wide ? -1.7 : -1,
                },
              ]}
            >
              Welcome to TachiReel
            </SemanticHeading>

            <Text
              style={[
                type.h2,
                {
                  color: HERO.sage,
                  fontSize: wide ? 25 : 20,
                  marginTop: 8,
                  letterSpacing: -0.4,
                },
              ]}
            >
              Capture. Share. Explore.
            </Text>

            <Text
              style={{
                color: HERO.creamSoft,
                fontSize: 16,
                marginTop: 13,
                maxWidth: 470,
              }}
            >
              A gentle social space for the photos, people, and small moments that make your world feel like yours.
            </Text>

            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 24, flexWrap: 'wrap' }}>
              {isAuthenticated ? (
                <HeroCta
                  label="Go to your dashboard"
                  variant="primary"
                  icon="arrow-right"
                  onPress={() => router.replace('/(tabs)/home')}
                />
              ) : (
                <>
                  <HeroCta
                    label="Create your corner"
                    variant="primary"
                    icon="arrow-right"
                    onPress={() => router.push('/auth')}
                  />
                  <HeroCta
                    label="I already have an account"
                    variant="secondary"
                    onPress={() => router.push('/auth')}
                  />
                </>
              )}
            </View>

            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 18, marginTop: 22, flexWrap: 'wrap' }}>
              {[
                { icon: 'lock' as const, label: 'Private by default' },
                { icon: 'smile' as const, label: 'No pressure' },
                { icon: 'zap' as const, label: 'Fast and focused' },
              ].map((item) => (
                <View key={item.label} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Feather name={item.icon} size={12} color={HERO.sageStrong} />
                  <Text style={[type.small, { color: HERO.creamFaint, fontSize: 12 }]}>{item.label}</Text>
                </View>
              ))}
            </View>
          </View>

          <View
            style={{
              flex: wide ? 1 : undefined,
              width: wide ? '100%' : undefined,
              alignItems: 'center',
              justifyContent: 'center',
              minWidth: 0,
            }}
          >
            <HeroScene compact={!wide} />
          </View>
        </View>
      </View>
    </LinearGradient>
  );
}

function HeroCta({
  label,
  variant,
  icon,
  onPress,
}: {
  label: string;
  variant: 'primary' | 'secondary';
  icon?: 'arrow-right';
  onPress: () => void;
}) {
  const [hovered, setHovered] = useState(false);
  const primary = variant === 'primary';
  const transition =
    Platform.OS === 'web'
      ? ({
          transitionProperty: 'background-color, transform, box-shadow',
          transitionDuration: '180ms',
          transitionTimingFunction: 'cubic-bezier(0.22, 1, 0.36, 1)',
        } as unknown as ViewStyle)
      : undefined;

  return (
    <Pressable
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={{
        minHeight: 50,
        paddingHorizontal: 22,
        borderRadius: 14,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 10,
        backgroundColor: primary
          ? hovered
            ? '#B7C6AA'
            : HERO.sage
          : hovered
            ? 'rgba(242,237,226,0.09)'
            : 'rgba(242,237,226,0.035)',
        borderWidth: primary ? 0 : 1,
        borderColor: HERO.lineStrong,
        transform: [{ translateY: hovered ? -1 : 0 }],
        ...(primary
          ? {
              shadowColor: HERO.sage,
              shadowOpacity: hovered ? 0.34 : 0.24,
              shadowRadius: 18,
              shadowOffset: { width: 0, height: 10 },
              elevation: 8,
            }
          : null),
        ...transition,
      }}
    >
      <Text style={{ fontSize: 15, fontWeight: '700', color: primary ? HERO.ink : HERO.cream, letterSpacing: 0.1 }}>
        {label}
      </Text>
      {icon ? <Feather name={icon} size={16} color={primary ? HERO.ink : HERO.cream} /> : null}
    </Pressable>
  );
}
