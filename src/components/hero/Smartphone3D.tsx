import { Animated, StyleSheet, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Feather from '@expo/vector-icons/Feather';
import { brand } from '../../theme/brand';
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
  /** Content fade used when switching scenes. */
  contentFade?: Animated.Value;
  /** Flat rendering for reduced-motion / no-3D fallback. */
  flat?: boolean;
};

const FRAME_COLOR = '#1B1D19';
const FRAME_EDGE = 'rgba(255,255,255,0.26)';
const SCREEN_BG = '#0F1210';

export function Smartphone3D({ width, scene, ambient, pointer, contentFade, flat = false }: Smartphone3DProps) {
  const { colors } = useTheme();
  const height = Math.round(width * 1.98);
  const frameRadius = Math.round(width * 0.165);
  const inset = Math.max(5, Math.round(width * 0.026));
  const screenRadius = frameRadius - inset;
  const s = width / 216;

  const tilt = flat || !pointer
    ? { transform: [{ perspective: 1200 }, { rotateX: '4deg' }, { rotateY: '-11deg' }] }
    : {
        transform: [
          { perspective: 1200 },
          {
            rotateY: pointer.x.interpolate({ inputRange: [-1, 1], outputRange: ['-16deg', '-6deg'] }),
          },
          {
            rotateX: pointer.y.interpolate({ inputRange: [-1, 1], outputRange: ['9deg', '0deg'] }),
          },
        ],
      };

  return (
    <Animated.View
      style={[
        styles.frame,
        {
          width,
          height,
          borderRadius: frameRadius,
          backgroundColor: FRAME_COLOR,
          borderColor: FRAME_EDGE,
          padding: inset,
          shadowRadius: Math.round(width * 0.14),
          shadowOffset: { width: 0, height: Math.round(width * 0.09) },
        },
        tilt,
      ]}
    >
      {/* Metallic edge highlight */}
      <LinearGradient
        pointerEvents="none"
        colors={['rgba(255,255,255,0.22)', 'rgba(255,255,255,0.02)', 'rgba(0,0,0,0.32)']}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={[StyleSheet.absoluteFill, { borderRadius: frameRadius }]}
      />

      {/* Physical side buttons */}
      <View style={[styles.sideButton, { right: -2, top: height * 0.24, height: height * 0.07 }]} />
      <View style={[styles.sideButton, { left: -2, top: height * 0.2, height: height * 0.05 }]} />
      <View style={[styles.sideButton, { left: -2, top: height * 0.28, height: height * 0.05 }]} />

      <View style={[styles.screen, { borderRadius: screenRadius, backgroundColor: SCREEN_BG }]}>
        <Animated.View style={[StyleSheet.absoluteFill, contentFade ? { opacity: contentFade } : {}]}>
          {scene === 'reelyx' ? (
            <ReelyxScreen s={s} colors={colors} ambient={ambient} />
          ) : scene === 'connections' ? (
            <SocialScreen s={s} colors={colors} />
          ) : scene === 'creative' ? (
            <CreativeScreen s={s} colors={colors} />
          ) : (
            <CommunityScreen s={s} colors={colors} />
          )}
        </Animated.View>

        {/* Dynamic island */}
        <View
          pointerEvents="none"
          style={[
            styles.island,
            {
              width: Math.round(width * 0.3),
              height: Math.max(10, Math.round(width * 0.058)),
              top: Math.max(6, Math.round(width * 0.035)),
              borderRadius: 999,
            },
          ]}
        >
          <View style={[styles.islandDot, { backgroundColor: '#2C3A2C' }]} />
        </View>

        {/* Glass reflection */}
        <LinearGradient
          pointerEvents="none"
          colors={['rgba(255,255,255,0.17)', 'rgba(255,255,255,0.04)', 'rgba(255,255,255,0)']}
          start={{ x: 0.1, y: 0 }}
          end={{ x: 0.7, y: 1 }}
          style={[styles.reflection, { borderRadius: screenRadius }]}
        />
      </View>
    </Animated.View>
  );
}

type ScreenProps = {
  s: number;
  colors: ColorPalette;
  ambient?: Animated.Value;
};

function fs(s: number, size: number) {
  return Math.max(6, Math.round(size * s));
}

function ScreenTopBar({ s, colors, title, right = 'search', dark = false }: ScreenProps & { title: string; right?: 'search' | 'plus'; dark?: boolean }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
      <Text style={{ color: dark ? '#F5F1E9' : colors.ink, fontSize: fs(s, 12), fontWeight: '800', letterSpacing: -0.3 }}>{title}</Text>
      <View style={{ flexDirection: 'row', gap: fs(s, 8) }}>
        <Feather name={right} size={fs(s, 11)} color={dark ? 'rgba(245,241,233,0.8)' : colors.muted} />
        <Feather name="bell" size={fs(s, 11)} color={dark ? 'rgba(245,241,233,0.8)' : colors.muted} />
      </View>
    </View>
  );
}

function ReelyxScreen({ s, colors, ambient }: ScreenProps) {
  const top = Math.round(216 * s * 0.135);
  const glowOpacity = ambient
    ? ambient.interpolate({ inputRange: [0, 1], outputRange: [0.18, 0.44] })
    : 0.28;

  return (
    <View style={styles.fill}>
      <LinearGradient
        colors={['#3E4C3C', '#242C24', '#6B4636', '#251D19']}
        locations={[0, 0.42, 0.78, 1]}
        start={{ x: 0.15, y: 0 }}
        end={{ x: 0.9, y: 1 }}
        style={StyleSheet.absoluteFill}
      />

      {/* Animated video glow */}
      <Animated.View
        pointerEvents="none"
        style={{
          position: 'absolute',
          top: '26%',
          left: '14%',
          width: '72%',
          aspectRatio: 1,
          borderRadius: 999,
          backgroundColor: colors.secondaryAccent,
          opacity: glowOpacity,
        }}
      />

      {/* Reel progress */}
      <View style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 2, backgroundColor: 'rgba(245,241,233,0.22)' }}>
        <View style={{ width: '42%', height: 2, backgroundColor: brand.reelRed }} />
      </View>

      <View style={{ flex: 1, paddingTop: top, paddingHorizontal: Math.round(13 * s) }}>
        <ScreenTopBar s={s} colors={colors} title="Reelyx" dark />

        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <View
            style={{
              width: Math.round(52 * s),
              height: Math.round(52 * s),
              borderRadius: 999,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: 'rgba(245,241,233,0.16)',
              borderWidth: 1,
              borderColor: 'rgba(245,241,233,0.3)',
            }}
          >
            <Feather name="play" size={fs(s, 20)} color="#F5F1E9" style={{ marginLeft: 2 }} />
          </View>
          <Text style={{ color: 'rgba(245,241,233,0.72)', fontSize: fs(s, 8), marginTop: Math.round(8 * s), letterSpacing: 0.6 }}>
            FOR YOU · 0:14
          </Text>
        </View>

        <View style={{ paddingRight: Math.round(34 * s), paddingBottom: Math.round(16 * s) }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: Math.round(6 * s), marginBottom: Math.round(5 * s) }}>
            <View style={{ width: Math.round(20 * s), height: Math.round(20 * s), borderRadius: 999, backgroundColor: colors.accent }} />
            <Text style={{ color: '#F5F1E9', fontSize: fs(s, 9), fontWeight: '700' }}>@mira</Text>
            <View style={{ borderWidth: 1, borderColor: 'rgba(245,241,233,0.5)', borderRadius: 4, paddingHorizontal: 4, paddingVertical: 1 }}>
              <Text style={{ color: 'rgba(245,241,233,0.85)', fontSize: fs(s, 6) }}>Follow</Text>
            </View>
          </View>
          <Text style={{ color: '#F5F1E9', fontSize: fs(s, 8), lineHeight: fs(s, 12) }} numberOfLines={2}>
            Golden hour on the ridge. No filter, just the walk home.
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: Math.round(5 * s) }}>
            <Feather name="music" size={fs(s, 7)} color="rgba(245,241,233,0.8)" />
            <Text style={{ color: 'rgba(245,241,233,0.75)', fontSize: fs(s, 6.5) }} numberOfLines={1}>
              original audio · mira
            </Text>
          </View>
        </View>
      </View>

      {/* Action rail */}
      <View
        style={{
          position: 'absolute',
          right: Math.round(7 * s),
          bottom: Math.round(54 * s),
          alignItems: 'center',
          gap: Math.round(11 * s),
        }}
      >
        <RailAction s={s} icon="heart" label="12.4k" color={brand.reelRed} />
        <RailAction s={s} icon="message-circle" label="318" color="#F5F1E9" />
        <RailAction s={s} icon="send" label="Share" color="#F5F1E9" />
        <RailAction s={s} icon="bookmark" label="Save" color="#F5F1E9" />
      </View>
    </View>
  );
}

function RailAction({ s, icon, label, color }: { s: number; icon: 'heart' | 'message-circle' | 'send' | 'bookmark'; label: string; color: string }) {
  return (
    <View style={{ alignItems: 'center' }}>
      <Feather name={icon} size={fs(s, 13)} color={color} />
      <Text style={{ color: 'rgba(245,241,233,0.82)', fontSize: fs(s, 6), marginTop: 2 }}>{label}</Text>
    </View>
  );
}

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

        <Text style={{ color: colors.inkSoft, fontSize: fs(s, 7), lineHeight: fs(s, 10), marginTop: Math.round(6 * s) }} numberOfLines={2}>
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
      <MiniTabBar s={s} colors={colors} active="home" />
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
      <MiniTabBar s={s} colors={colors} active="create" />
    </LinearGradient>
  );
}

function MiniTabBar({ s, colors, active }: { s: number; colors: ColorPalette; active: 'home' | 'create' }) {
  const items: { icon: 'home' | 'search' | 'plus' | 'heart' | 'user'; key: 'home' | 'search' | 'create' | 'activity' | 'profile' }[] = [
    { icon: 'home', key: 'home' },
    { icon: 'search', key: 'search' },
    { icon: 'plus', key: 'create' },
    { icon: 'heart', key: 'activity' },
    { icon: 'user', key: 'profile' },
  ];

  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-around',
        borderTopWidth: 1,
        borderTopColor: colors.line,
        paddingTop: Math.round(7 * s),
        paddingBottom: Math.round(5 * s),
        marginHorizontal: -Math.round(13 * s),
        paddingHorizontal: Math.round(13 * s),
      }}
    >
      {items.map((item) => {
        const isActive = item.key === active;
        if (item.key === 'create') {
          return (
            <View
              key={item.key}
              style={{
                width: Math.round(21 * s),
                height: Math.round(21 * s),
                borderRadius: 7,
                backgroundColor: brand.reelRed,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Feather name="plus" size={fs(s, 10)} color="#FFFFFF" />
            </View>
          );
        }
        return <Feather key={item.key} name={item.icon} size={fs(s, 11)} color={isActive ? colors.accent : colors.mutedLight} />;
      })}
    </View>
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
          <Text style={{ color: colors.inkSoft, fontSize: fs(s, 7), lineHeight: fs(s, 10) }}>Anyone up for a sunset walk?</Text>
          <Text style={{ color: colors.mutedLight, fontSize: fs(s, 5.5), marginTop: 2 }}>June · 5:42 PM</Text>
        </View>

        <View style={{ alignSelf: 'flex-end', maxWidth: '82%', backgroundColor: colors.accent, borderRadius: Math.round(10 * s), borderBottomRightRadius: 3, padding: Math.round(7 * s) }}>
          <Text style={{ color: colors.accentContrast, fontSize: fs(s, 7), lineHeight: fs(s, 10) }}>Meet at the ridge at 6?</Text>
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
          marginBottom: Math.round(8 * s),
        }}
      >
        <Feather name="message-circle" size={fs(s, 9)} color={colors.muted} />
        <Text style={{ flex: 1, color: colors.mutedLight, fontSize: fs(s, 6.5) }}>Message your circle…</Text>
        <Feather name="send" size={fs(s, 8)} color={colors.accent} />
      </View>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  frame: {
    borderWidth: 1,
    shadowColor: '#000000',
    shadowOpacity: 0.32,
    shadowRadius: 30,
    elevation: 18,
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
    alignItems: 'flex-end',
    justifyContent: 'center',
    paddingRight: 4,
  },
  islandDot: {
    width: 3,
    height: 3,
    borderRadius: 2,
  },
  sideButton: {
    position: 'absolute',
    width: 2,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.24)',
  },
  reflection: {
    position: 'absolute',
    left: '-25%',
    top: '-12%',
    width: '90%',
    height: '72%',
    transform: [{ rotate: '-18deg' }],
  },
});
