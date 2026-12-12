import type { ComponentProps } from 'react';
import { Animated, Platform, StyleSheet, Text, View, type ViewStyle } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Feather from '@expo/vector-icons/Feather';
import { MediaImage } from '../MediaImage';
import { brand } from '../../theme/brand';
import { HERO_IMAGES } from './heroTheme';
import type { ColorPalette } from '../../theme/colors';
import { useTheme } from '../../theme/theme';
import type { HeroSceneId } from './heroScenes';

type Smartphone3DProps = {
  width: number;
  scene: HeroSceneId;
  /** Shared ambient 0→1→0 loop used for the in-screen glow. */
  ambient?: Animated.Value;
  /** Shared pointer offset in the -1..1 range for parallax tilt. */
  pointer?: Animated.ValueXY;
  /** Slow 0→1→0 loop used for the automatic yaw on touch devices. */
  idle?: Animated.Value;
  /** Content fade used when switching scenes. */
  contentFade?: Animated.Value;
  /** Flat rendering for reduced-motion / no-3D fallback. */
  flat?: boolean;
};

const FRAME_DARK = '#14160F';
const FRAME_MID = '#2A2E26';
const FRAME_LIGHT = '#4B5047';
const SCREEN_BG = '#0F1210';
const CREAM = '#F2EDE2';
const CREAM_DIM = 'rgba(242,237,226,0.72)';

/** Web-only: keep child layers in the same 3D space as the frame. */
const preserve3d = Platform.OS === 'web' ? ({ transformStyle: 'preserve-3d' } as unknown as ViewStyle) : null;

export function Smartphone3D({ width, scene, ambient, pointer, idle, contentFade, flat = false }: Smartphone3DProps) {
  const { colors } = useTheme();
  const height = Math.round(width * 1.96);
  const frameRadius = Math.round(width * 0.158);
  const inset = Math.max(4, Math.round(width * 0.032));
  const screenRadius = frameRadius - inset;
  const s = width / 216;

  let tilt: NonNullable<ComponentProps<typeof Animated.View>['style']>;
  if (flat) {
    tilt = {
      transform: [{ perspective: 1400 }, { rotateX: '2deg' }, { rotateY: '-9deg' }, { rotateZ: '-1deg' }],
    };
  } else if (pointer) {
    const pointerYaw = pointer.x.interpolate({ inputRange: [-1, 1], outputRange: [-6, 6] });
    const idleYaw = idle ? idle.interpolate({ inputRange: [0, 1], outputRange: [-2.6, 2.6] }) : 0;
    const yaw = Animated.add(pointerYaw, idleYaw).interpolate({
      inputRange: [-9, 9],
      outputRange: ['-17deg', '1deg'],
    });
    const pitch = pointer.y.interpolate({ inputRange: [-1, 1], outputRange: ['-2deg', '7deg'] });
    const roll = pointer.x.interpolate({ inputRange: [-1, 1], outputRange: ['1.6deg', '-2.6deg'] });
    tilt = { transform: [{ perspective: 1400 }, { rotateX: pitch }, { rotateY: yaw }, { rotateZ: roll }] };
  } else {
    const yaw = idle ? idle.interpolate({ inputRange: [0, 1], outputRange: ['-11deg', '-4deg'] }) : '-9deg';
    tilt = { transform: [{ perspective: 1400 }, { rotateX: '2deg' }, { rotateY: yaw }, { rotateZ: '-0.8deg' }] };
  }

  return (
    <Animated.View
      style={[
        styles.device,
        preserve3d,
        {
          width,
          height,
          borderRadius: frameRadius,
          shadowRadius: Math.round(width * 0.17),
          shadowOffset: { width: 0, height: Math.round(width * 0.1) },
        },
        tilt,
      ]}
    >
      {/* Machined graphite chassis */}
      <View style={[styles.bezel, { borderRadius: frameRadius, padding: inset }]}>
        <LinearGradient
          pointerEvents="none"
          colors={[FRAME_LIGHT, FRAME_MID, FRAME_DARK]}
          locations={[0, 0.55, 1]}
          start={{ x: 0.05, y: 0 }}
          end={{ x: 0.95, y: 1 }}
          style={[StyleSheet.absoluteFill, { borderRadius: frameRadius }]}
        />

        {/* Top light catch + bottom occlusion for a rounded metal edge */}
        <LinearGradient
          pointerEvents="none"
          colors={['rgba(255,255,255,0.34)', 'rgba(255,255,255,0.02)', 'rgba(0,0,0,0)']}
          locations={[0, 0.16, 0.42]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={[StyleSheet.absoluteFill, { borderRadius: frameRadius }]}
        />
        <LinearGradient
          pointerEvents="none"
          colors={['rgba(0,0,0,0.5)', 'rgba(0,0,0,0)', 'rgba(255,255,255,0.1)']}
          locations={[0, 0.55, 1]}
          start={{ x: 1, y: 1 }}
          end={{ x: 0, y: 0 }}
          style={[StyleSheet.absoluteFill, { borderRadius: frameRadius }]}
        />
        <View
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, { borderRadius: frameRadius, borderWidth: 1, borderColor: 'rgba(255,255,255,0.2)' }]}
        />

        {/* Physical side buttons */}
        <SideButton side="right" top={height * 0.235} length={height * 0.085} thickness={width * 0.016} />
        <SideButton side="left" top={height * 0.2} length={height * 0.05} thickness={width * 0.014} />
        <SideButton side="left" top={height * 0.275} length={height * 0.062} thickness={width * 0.014} />

        <View style={[styles.screen, { borderRadius: screenRadius, backgroundColor: SCREEN_BG }]}>
          <Animated.View style={[StyleSheet.absoluteFill, contentFade ? { opacity: contentFade } : null, preserve3d]}>
            {scene === 'connections' ? (
              <SocialScreen s={s} colors={colors} />
            ) : scene === 'creative' ? (
              <CreativeScreen s={s} colors={colors} />
            ) : scene === 'community' ? (
              <CommunityScreen s={s} colors={colors} />
            ) : (
              <ReelyxScreen s={s} colors={colors} ambient={ambient} />
            )}
          </Animated.View>

          {/* Dynamic island */}
          <View
            pointerEvents="none"
            style={[
              styles.island,
              {
                width: Math.round(width * 0.3),
                height: Math.max(9, Math.round(width * 0.055)),
                top: Math.max(5, Math.round(width * 0.032)),
                borderRadius: 999,
              },
            ]}
          >
            <View style={[styles.islandLens, { backgroundColor: '#202B22' }]} />
            <View style={[styles.islandDot, { backgroundColor: '#2C3A2C' }]} />
          </View>

          {/* Glass: diagonal reflection + soft top sheen + rim light */}
          <LinearGradient
            pointerEvents="none"
            colors={['rgba(255,255,255,0.16)', 'rgba(255,255,255,0.035)', 'rgba(255,255,255,0)']}
            start={{ x: 0.05, y: 0 }}
            end={{ x: 0.75, y: 0.9 }}
            style={[styles.reflection, { borderRadius: screenRadius }]}
          />
          <LinearGradient
            pointerEvents="none"
            colors={['rgba(255,255,255,0.08)', 'rgba(255,255,255,0)']}
            start={{ x: 0.5, y: 0 }}
            end={{ x: 0.5, y: 0.24 }}
            style={[StyleSheet.absoluteFill, { borderRadius: screenRadius }]}
          />
          <View
            pointerEvents="none"
            style={[StyleSheet.absoluteFill, { borderRadius: screenRadius, borderWidth: 1, borderColor: 'rgba(255,255,255,0.09)' }]}
          />
        </View>
      </View>
    </Animated.View>
  );
}

function SideButton({ side, top, length, thickness }: { side: 'left' | 'right'; top: number; length: number; thickness: number }) {
  const edge = { [side]: -Math.max(1, thickness * 0.7) };
  const radii =
    side === 'left'
      ? { borderTopLeftRadius: 2, borderBottomLeftRadius: 2 }
      : { borderTopRightRadius: 2, borderBottomRightRadius: 2 };
  return (
    <View
      style={[
        styles.sideButton,
        {
          top,
          height: length,
          width: Math.max(2, thickness),
          ...radii,
        },
        edge,
      ]}
    >
      <LinearGradient
        colors={['rgba(255,255,255,0.42)', 'rgba(255,255,255,0.1)', 'rgba(0,0,0,0.45)']}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={StyleSheet.absoluteFill}
      />
    </View>
  );
}

type ScreenProps = {
  s: number;
  colors: ColorPalette;
  ambient?: Animated.Value;
};

function fs(s: number, size: number) {
  return Math.max(5, Number((size * s).toFixed(2)));
}

function ScreenTopBar({ s, colors, title, right = 'search', dark = false }: ScreenProps & { title: string; right?: 'search' | 'plus'; dark?: boolean }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
      <Text style={{ color: dark ? CREAM : colors.ink, fontSize: fs(s, 12), fontWeight: '800', letterSpacing: -0.3 }}>{title}</Text>
      <View style={{ flexDirection: 'row', gap: fs(s, 8) }}>
        <Feather name={right} size={fs(s, 11)} color={dark ? CREAM_DIM : colors.muted} />
        <Feather name="bell" size={fs(s, 11)} color={dark ? CREAM_DIM : colors.muted} />
      </View>
    </View>
  );
}

/* ------------------------------------------------------------------ */
/* Reelyx — the hero screen                                            */
/* ------------------------------------------------------------------ */

function ReelyxScreen({ s, colors, ambient }: ScreenProps) {
  const glowOpacity = ambient
    ? ambient.interpolate({ inputRange: [0, 1], outputRange: [0.22, 0.42] })
    : 0.3;
  const navHeight = Math.round(30 * s);

  return (
    <View style={styles.fill}>
      {/* Immersive vertical media */}
      <MediaImage
        source={HERO_IMAGES.sunset}
        contentFit="cover"
        transition={280}
        style={StyleSheet.absoluteFill}
        accessibilityLabel="Sunset over a mountain ridge"
      />
      {/* Warm cinematic grade keeps the photograph in the hero palette */}
      <LinearGradient
        pointerEvents="none"
        colors={['rgba(34,37,34,0.5)', 'rgba(34,37,34,0.04)', 'rgba(28,24,20,0.46)']}
        locations={[0, 0.42, 1]}
        style={StyleSheet.absoluteFill}
      />
      <LinearGradient
        pointerEvents="none"
        colors={['rgba(217,149,127,0.24)', 'rgba(0,0,0,0)']}
        start={{ x: 0, y: 0 }}
        end={{ x: 0.85, y: 0.7 }}
        style={StyleSheet.absoluteFill}
      />
      <Animated.View
        pointerEvents="none"
        style={{
          position: 'absolute',
          top: '20%',
          left: '46%',
          width: Math.round(64 * s),
          height: Math.round(64 * s),
          borderRadius: 999,
          backgroundColor: colors.secondaryAccent,
          opacity: glowOpacity,
        }}
      />
      {/* Top / bottom cinematic vignettes */}
      <LinearGradient
        pointerEvents="none"
        colors={['rgba(12,10,8,0.76)', 'rgba(12,10,8,0.18)', 'rgba(0,0,0,0)']}
        locations={[0, 0.55, 1]}
        style={{ position: 'absolute', top: 0, left: 0, right: 0, height: '34%' }}
      />
      <LinearGradient
        pointerEvents="none"
        colors={['rgba(0,0,0,0)', 'rgba(10,9,7,0.5)', 'rgba(10,9,7,0.9)']}
        locations={[0, 0.42, 1]}
        style={{ position: 'absolute', bottom: 0, left: 0, right: 0, height: '52%' }}
      />

      {/* Status bar */}
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: Math.round(17 * s), paddingTop: Math.round(9 * s) }}>
        <Text style={{ color: CREAM, fontSize: fs(s, 7), fontWeight: '700' }}>9:41</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: Math.round(3 * s) }}>
          <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 0.8 }}>
            {[3, 4.5, 6, 7.5].map((bar, index) => (
              <View key={index} style={{ width: 1.4, height: bar * s, borderRadius: 1, backgroundColor: CREAM }} />
            ))}
          </View>
          <Feather name="wifi" size={fs(s, 6)} color={CREAM} />
          <Feather name="battery" size={fs(s, 7)} color={CREAM} />
        </View>
      </View>

      {/* Top navigation */}
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: Math.round(14 * s), marginTop: Math.round(9 * s) }}>
        <Text style={{ color: CREAM, fontSize: fs(s, 13), fontWeight: '800', letterSpacing: -0.5 }}>Reelyx</Text>
        <View style={{ width: Math.round(3.5 * s), height: Math.round(3.5 * s), borderRadius: 999, backgroundColor: brand.reelRed, marginLeft: 2, marginTop: Math.round(5 * s) }} />
        <View style={{ flex: 1 }} />
        <GlassIcon s={s} icon="search" />
        <GlassIcon s={s} icon="bell" dot />
      </View>

      {/* Feed tabs */}
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: Math.round(16 * s), marginTop: Math.round(9 * s) }}>
        <Text style={{ color: 'rgba(242,237,226,0.55)', fontSize: fs(s, 7.5), fontWeight: '600' }}>Following</Text>
        <View style={{ alignItems: 'center' }}>
          <Text style={{ color: CREAM, fontSize: fs(s, 8), fontWeight: '800' }}>For You</Text>
          <View style={{ width: '100%', height: Math.max(1.5, Math.round(2 * s)), borderRadius: 2, backgroundColor: brand.reelRed, marginTop: Math.round(3 * s) }} />
        </View>
        <Text style={{ color: 'rgba(242,237,226,0.55)', fontSize: fs(s, 7.5), fontWeight: '600' }}>Trending</Text>
      </View>

      {/* Playback progress */}
      <View style={{ position: 'absolute', top: Math.round(73 * s), left: Math.round(14 * s), right: Math.round(14 * s), height: Math.max(1.5, Math.round(2 * s)), borderRadius: 2, backgroundColor: 'rgba(242,237,226,0.22)', flexDirection: 'row' }}>
        <View style={{ width: '38%', backgroundColor: brand.reelRed, borderRadius: 2 }} />
      </View>

      {/* Sound / clip badge */}
      <View
        style={{
          position: 'absolute',
          left: Math.round(14 * s),
          top: Math.round(83 * s),
          flexDirection: 'row',
          alignItems: 'center',
          gap: Math.round(4 * s),
          paddingHorizontal: Math.round(6 * s),
          paddingVertical: Math.round(3 * s),
          borderRadius: 999,
          backgroundColor: 'rgba(16,14,11,0.38)',
          borderWidth: 1,
          borderColor: 'rgba(242,237,226,0.16)',
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 1 }}>
          {[3, 6, 4.5].map((bar, index) => (
            <View
              key={index}
              style={{
                width: 1.2,
                height: Math.round(bar * s),
                borderRadius: 1,
                backgroundColor: CREAM,
                opacity: 0.85,
              }}
            />
          ))}
        </View>
        <Text style={{ color: CREAM_DIM, fontSize: fs(s, 5.5), fontWeight: '600' }}>0:14</Text>
      </View>

      {/* Creator + caption, clear of the action rail */}
      <View style={{ position: 'absolute', left: Math.round(14 * s), right: Math.round(46 * s), bottom: navHeight + Math.round(13 * s) }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: Math.round(5 * s), marginBottom: Math.round(4 * s) }}>
          <MediaImage
            source={HERO_IMAGES.avatar}
            contentFit="cover"
            transition={200}
            style={{
              width: Math.round(15 * s),
              height: Math.round(15 * s),
              borderRadius: 999,
              borderWidth: 1,
              borderColor: 'rgba(242,237,226,0.7)',
            }}
            accessibilityLabel="Mira profile photo"
          />
          <Text style={{ color: CREAM, fontSize: fs(s, 9), fontWeight: '800' }}>@mira</Text>
          <View style={{ borderWidth: 1, borderColor: 'rgba(242,237,226,0.55)', borderRadius: 4, paddingHorizontal: Math.round(4 * s), paddingVertical: Math.round(1.5 * s) }}>
            <Text style={{ color: CREAM, fontSize: fs(s, 5.5), fontWeight: '700' }}>Follow</Text>
          </View>
        </View>
        <Text style={{ color: CREAM, fontSize: fs(s, 7.5) }} numberOfLines={2}>
          Golden hour on the ridge. No filter, just the walk home.
        </Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: Math.round(4 * s), marginTop: Math.round(5 * s) }}>
          <Feather name="music" size={fs(s, 6)} color={CREAM_DIM} />
          <Text style={{ color: CREAM_DIM, fontSize: fs(s, 5.5), flex: 1 }} numberOfLines={1}>
            original audio · mira
          </Text>
        </View>
      </View>

      {/* Action rail */}
      <View
        style={{
          position: 'absolute',
          right: Math.round(8 * s),
          bottom: navHeight + Math.round(14 * s),
          alignItems: 'center',
          gap: Math.round(10 * s),
        }}
      >
        <View style={{ alignItems: 'center' }}>
          <MediaImage
            source={HERO_IMAGES.avatar}
            contentFit="cover"
            transition={200}
            style={{
              width: Math.round(22 * s),
              height: Math.round(22 * s),
              borderRadius: 999,
              borderWidth: 1.5,
              borderColor: CREAM,
            }}
            accessibilityLabel="Mira profile photo"
          />
          <View
            style={{
              width: Math.round(10 * s),
              height: Math.round(10 * s),
              borderRadius: 999,
              backgroundColor: brand.reelRed,
              marginTop: -Math.round(5 * s),
              alignItems: 'center',
              justifyContent: 'center',
              borderWidth: 1,
              borderColor: 'rgba(20,18,15,0.55)',
            }}
          >
            <Feather name="plus" size={fs(s, 5)} color={CREAM} />
          </View>
        </View>
        <RailAction s={s} icon="heart" label="123K" color={brand.reelRed} />
        <RailAction s={s} icon="message-circle" label="318" color={CREAM} />
        <RailAction s={s} icon="send" label="Share" color={CREAM} />
        <RailAction s={s} icon="bookmark" label="Save" color={CREAM} />
        <View
          style={{
            width: Math.round(15 * s),
            height: Math.round(15 * s),
            borderRadius: 999,
            backgroundColor: '#2E2A24',
            borderWidth: 1,
            borderColor: 'rgba(242,237,226,0.28)',
            alignItems: 'center',
            justifyContent: 'center',
            marginTop: Math.round(2 * s),
          }}
        >
          <Feather name="music" size={fs(s, 6)} color={CREAM} />
        </View>
      </View>

      <PhoneTabBar s={s} active="reelyx" dark height={navHeight} />
    </View>
  );
}

function GlassIcon({ s, icon, dot = false }: { s: number; icon: 'search' | 'bell'; dot?: boolean }) {
  return (
    <View style={{ marginLeft: Math.round(7 * s) }}>
      <View
        style={{
          width: Math.round(19 * s),
          height: Math.round(19 * s),
          borderRadius: 999,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: 'rgba(16,14,11,0.32)',
          borderWidth: 1,
          borderColor: 'rgba(242,237,226,0.18)',
        }}
      >
        <Feather name={icon} size={fs(s, 8)} color={CREAM} />
      </View>
      {dot ? (
        <View
          style={{
            position: 'absolute',
            top: Math.round(1 * s),
            right: Math.round(1 * s),
            width: Math.round(4 * s),
            height: Math.round(4 * s),
            borderRadius: 999,
            backgroundColor: brand.reelRed,
            borderWidth: 1,
            borderColor: 'rgba(20,18,15,0.8)',
          }}
        />
      ) : null}
    </View>
  );
}

function RailAction({ s, icon, label, color }: { s: number; icon: 'heart' | 'message-circle' | 'send' | 'bookmark'; label: string; color: string }) {
  return (
    <View style={{ alignItems: 'center' }}>
      <Feather name={icon} size={fs(s, 13)} color={color} />
      <Text style={{ color: CREAM_DIM, fontSize: fs(s, 5.5), marginTop: Math.round(1.5 * s), fontWeight: '600' }}>{label}</Text>
    </View>
  );
}

type TabKey = 'home' | 'discover' | 'create' | 'reelyx' | 'profile';

function PhoneTabBar({ s, active, dark, height }: { s: number; active: TabKey; dark?: boolean; height: number }) {
  const items: { key: TabKey; icon: 'home' | 'compass' | 'plus' | 'film' | 'user'; label: string }[] = [
    { key: 'home', icon: 'home', label: 'Home' },
    { key: 'discover', icon: 'compass', label: 'Discover' },
    { key: 'create', icon: 'plus', label: 'Create' },
    { key: 'reelyx', icon: 'film', label: 'Reelyx' },
    { key: 'profile', icon: 'user', label: 'Profile' },
  ];
  const inactive = dark ? 'rgba(242,237,226,0.5)' : 'rgba(41,43,40,0.45)';
  const activeColor = dark ? CREAM : brand.inkBlack;

  return (
    <View
      style={{
        position: 'absolute',
        left: 0,
        right: 0,
        bottom: 0,
        height,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-around',
        paddingHorizontal: Math.round(8 * s),
        backgroundColor: dark ? 'rgba(14,12,10,0.72)' : 'rgba(255,255,255,0.82)',
        borderTopWidth: 1,
        borderTopColor: dark ? 'rgba(242,237,226,0.12)' : 'rgba(41,43,40,0.08)',
      }}
    >
      {items.map((item) => {
        const isActive = item.key === active;
        if (item.key === 'create') {
          return (
            <View key={item.key} style={{ alignItems: 'center', width: Math.round(32 * s) }}>
              <View
                style={{
                  width: Math.round(17 * s),
                  height: Math.round(17 * s),
                  borderRadius: Math.round(5 * s),
                  backgroundColor: brand.reelRed,
                  alignItems: 'center',
                  justifyContent: 'center',
                  borderWidth: 1,
                  borderColor: 'rgba(242,237,226,0.4)',
                }}
              >
                <Feather name="plus" size={fs(s, 8)} color={CREAM} />
              </View>
            </View>
          );
        }
        return (
          <View key={item.key} style={{ alignItems: 'center', width: Math.round(32 * s), gap: Math.round(1.5 * s) }}>
            <Feather name={item.icon} size={fs(s, 9)} color={isActive ? activeColor : inactive} />
            <Text style={{ color: isActive ? activeColor : inactive, fontSize: fs(s, 4.8), fontWeight: isActive ? '700' : '500' }}>
              {item.label}
            </Text>
          </View>
        );
      })}
    </View>
  );
}

/* ------------------------------------------------------------------ */
/* Light scenes                                                        */
/* ------------------------------------------------------------------ */

function SocialScreen({ s, colors }: ScreenProps) {
  return (
    <LinearGradient
      colors={[colors.surface, colors.backgroundAlt]}
      style={[styles.fill, { paddingTop: Math.round(216 * s * 0.135), paddingHorizontal: Math.round(13 * s) }]}
    >
      <ScreenTopBar s={s} colors={colors} title="Home" />

      <View
        style={{
          marginTop: Math.round(11 * s),
          borderRadius: Math.round(13 * s),
          backgroundColor: colors.surfaceRaised,
          borderWidth: 1,
          borderColor: colors.line,
          padding: Math.round(9 * s),
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: Math.round(6 * s) }}>
          <View style={{ width: Math.round(22 * s), height: Math.round(22 * s), borderRadius: 999, backgroundColor: colors.accent }} />
          <View style={{ flex: 1 }}>
            <Text style={{ color: colors.ink, fontSize: fs(s, 8), fontWeight: '700' }}>June Park</Text>
            <Text style={{ color: colors.muted, fontSize: fs(s, 6.5) }}>2h · your circle</Text>
          </View>
          <View style={{ backgroundColor: colors.accentSoft, borderRadius: 999, paddingHorizontal: 6, paddingVertical: 2 }}>
            <Text style={{ color: colors.accent, fontSize: fs(s, 6), fontWeight: '700' }}>Following</Text>
          </View>
        </View>

        <Text style={{ color: colors.inkSoft, fontSize: fs(s, 7), marginTop: Math.round(6 * s) }} numberOfLines={2}>
          Found a quiet corner of the park today. Saving it for slow mornings.
        </Text>

        <LinearGradient
          colors={[colors.mint, colors.sageSoft, colors.butterSoft]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={{ height: Math.round(88 * s), borderRadius: Math.round(9 * s), marginTop: Math.round(7 * s), alignItems: 'center', justifyContent: 'center' }}
        >
          <Feather name="image" size={fs(s, 16)} color={colors.accent} />
        </LinearGradient>

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: Math.round(10 * s), marginTop: Math.round(7 * s) }}>
          <Feather name="heart" size={fs(s, 10)} color={brand.reelRed} />
          <Text style={{ color: colors.muted, fontSize: fs(s, 6.5) }}>248</Text>
          <Feather name="message-circle" size={fs(s, 10)} color={colors.muted} />
          <Text style={{ color: colors.muted, fontSize: fs(s, 6.5) }}>36</Text>
          <View style={{ flex: 1 }} />
          <Feather name="bookmark" size={fs(s, 10)} color={colors.muted} />
        </View>
      </View>

      <View
        style={{
          marginTop: Math.round(8 * s),
          flexDirection: 'row',
          alignItems: 'center',
          gap: Math.round(6 * s),
          borderRadius: Math.round(11 * s),
          borderWidth: 1,
          borderColor: colors.line,
          backgroundColor: colors.surface,
          padding: Math.round(7 * s),
        }}
      >
        <View style={{ flexDirection: 'row' }}>
          {[colors.accent, colors.secondaryAccent, colors.butter].map((color, i) => (
            <View
              key={color}
              style={{
                width: Math.round(15 * s),
                height: Math.round(15 * s),
                borderRadius: 999,
                backgroundColor: color,
                marginLeft: i === 0 ? 0 : -Math.round(5 * s),
                borderWidth: 1,
                borderColor: colors.surface,
              }}
            />
          ))}
        </View>
        <Text style={{ flex: 1, color: colors.inkSoft, fontSize: fs(s, 6.5) }}>3 people you follow shared something new.</Text>
        <Feather name="arrow-right" size={fs(s, 8)} color={colors.accent} />
      </View>

      <View style={{ flex: 1 }} />
      <PhoneTabBar s={s} active="home" height={Math.round(30 * s)} />
    </LinearGradient>
  );
}

function CreativeScreen({ s, colors }: ScreenProps) {
  const tiles: { icon: 'sun' | 'coffee' | 'feather' | 'camera'; colors: [string, string] }[] = [
    { icon: 'sun', colors: [colors.butterSoft, colors.butter] },
    { icon: 'coffee', colors: [colors.peachSoft, colors.secondaryAccent] },
    { icon: 'feather', colors: [colors.sageSoft, colors.accent] },
    { icon: 'camera', colors: [colors.mintSoft, colors.mint] },
  ];

  return (
    <LinearGradient
      colors={[colors.surface, colors.backgroundAlt]}
      style={[styles.fill, { paddingTop: Math.round(216 * s * 0.135), paddingHorizontal: Math.round(13 * s) }]}
    >
      <ScreenTopBar s={s} colors={colors} title="Create" right="plus" />

      <Text style={{ color: colors.muted, fontSize: fs(s, 6.5), marginTop: Math.round(5 * s) }}>Your drafts and recent shots</Text>

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: Math.round(7 * s), marginTop: Math.round(9 * s) }}>
        {tiles.map((tile) => (
          <LinearGradient
            key={tile.icon}
            colors={tile.colors}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={{
              width: '47%',
              height: Math.round(74 * s),
              borderRadius: Math.round(10 * s),
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Feather name={tile.icon} size={fs(s, 16)} color={colors.ink} />
          </LinearGradient>
        ))}
      </View>

      <View style={{ flexDirection: 'row', alignItems: 'center', gap: Math.round(7 * s), marginTop: Math.round(10 * s) }}>
        <View
          style={{
            width: Math.round(30 * s),
            height: Math.round(30 * s),
            borderRadius: 999,
            backgroundColor: brand.reelRed,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Feather name="camera" size={fs(s, 12)} color="#FFFFFF" />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={{ color: colors.ink, fontSize: fs(s, 8), fontWeight: '700' }}>New post</Text>
          <Text style={{ color: colors.muted, fontSize: fs(s, 6.5) }}>Draft saved · just now</Text>
        </View>
        <View style={{ borderWidth: 1, borderColor: colors.line, borderRadius: 999, paddingHorizontal: 7, paddingVertical: 3 }}>
          <Text style={{ color: colors.inkSoft, fontSize: fs(s, 6) }}>Preview</Text>
        </View>
      </View>

      <View style={{ flex: 1 }} />
      <PhoneTabBar s={s} active="create" height={Math.round(30 * s)} />
    </LinearGradient>
  );
}

function CommunityScreen({ s, colors }: ScreenProps) {
  return (
    <LinearGradient
      colors={[colors.surface, colors.backgroundAlt]}
      style={[styles.fill, { paddingTop: Math.round(216 * s * 0.135), paddingHorizontal: Math.round(13 * s) }]}
    >
      <ScreenTopBar s={s} colors={colors} title="Circle" />

      <View style={{ flexDirection: 'row', alignItems: 'center', gap: Math.round(6 * s), marginTop: Math.round(9 * s) }}>
        <View style={{ flexDirection: 'row' }}>
          {[colors.accent, colors.secondaryAccent, colors.butter, colors.mint].map((color, i) => (
            <View
              key={color}
              style={{
                width: Math.round(17 * s),
                height: Math.round(17 * s),
                borderRadius: 999,
                backgroundColor: color,
                marginLeft: i === 0 ? 0 : -Math.round(5 * s),
                borderWidth: 1,
                borderColor: colors.surface,
              }}
            />
          ))}
        </View>
        <Text style={{ color: colors.muted, fontSize: fs(s, 6.5) }}>12 people · quiet hours on</Text>
      </View>

      <View style={{ flex: 1, justifyContent: 'center', gap: Math.round(7 * s), marginTop: Math.round(8 * s) }}>
        <View style={{ maxWidth: '82%', backgroundColor: colors.surfaceRaised, borderWidth: 1, borderColor: colors.line, borderRadius: Math.round(10 * s), borderBottomLeftRadius: 3, padding: Math.round(7 * s) }}>
          <Text style={{ color: colors.inkSoft, fontSize: fs(s, 7) }}>Anyone up for a sunset walk?</Text>
          <Text style={{ color: colors.mutedLight, fontSize: fs(s, 5.5), marginTop: 2 }}>June · 5:42 PM</Text>
        </View>

        <View style={{ alignSelf: 'flex-end', maxWidth: '82%', backgroundColor: colors.accent, borderRadius: Math.round(10 * s), borderBottomRightRadius: 3, padding: Math.round(7 * s) }}>
          <Text style={{ color: colors.accentContrast, fontSize: fs(s, 7) }}>Meet at the ridge at 6?</Text>
          <Text style={{ color: 'rgba(32,34,31,0.6)', fontSize: fs(s, 5.5), marginTop: 2 }}>You · 5:44 PM</Text>
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3, alignSelf: 'flex-start', paddingLeft: 2 }}>
          {[0, 1, 2].map((i) => (
            <View key={i} style={{ width: 3, height: 3, borderRadius: 2, backgroundColor: colors.mutedLight }} />
          ))}
        </View>
      </View>

      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: Math.round(6 * s),
          borderWidth: 1,
          borderColor: colors.line,
          backgroundColor: colors.surfaceRaised,
          borderRadius: 999,
          paddingHorizontal: Math.round(8 * s),
          paddingVertical: Math.round(6 * s),
          marginBottom: Math.round(38 * s),
        }}
      >
        <Feather name="message-circle" size={fs(s, 9)} color={colors.muted} />
        <Text style={{ flex: 1, color: colors.mutedLight, fontSize: fs(s, 6.5) }}>Message your circle…</Text>
        <Feather name="send" size={fs(s, 8)} color={colors.accent} />
      </View>

      <PhoneTabBar s={s} active="profile" height={Math.round(30 * s)} />
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  device: {
    shadowColor: '#080906',
    shadowOpacity: 0.46,
    elevation: 24,
  },
  bezel: {
    flex: 1,
    overflow: 'hidden',
  },
  screen: {
    flex: 1,
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(0,0,0,0.85)',
  },
  fill: {
    flex: 1,
  },
  island: {
    position: 'absolute',
    alignSelf: 'center',
    backgroundColor: '#090A08',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 4,
    paddingRight: 5,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.1)',
  },
  islandLens: {
    width: 5,
    height: 5,
    borderRadius: 999,
  },
  islandDot: {
    width: 3,
    height: 3,
    borderRadius: 2,
  },
  sideButton: {
    position: 'absolute',
    overflow: 'hidden',
    backgroundColor: '#2C3028',
  },
  reflection: {
    position: 'absolute',
    left: '-30%',
    top: '-14%',
    width: '95%',
    height: '74%',
    transform: [{ rotate: '-19deg' }],
  },
});
