import { useEffect, useMemo, useState } from 'react';
import { Animated, Easing, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Feather from '@expo/vector-icons/Feather';
import { brand } from '../../theme/brand';
import { useTheme } from '../../theme/theme';
import type { HeroFloat, HeroFloatKind, HeroFloatTone } from './heroScenes';

type FloatingSocialObjectsProps = {
  floats: HeroFloat[];
  stageWidth: number;
  stageHeight: number;
  pointer?: Animated.ValueXY;
  /** Shared ambient 0→1→0 loop. */
  ambient: Animated.Value;
  compact: boolean;
};

const TONE_ICONS: Record<HeroFloatKind, 'heart' | 'message-circle' | 'user-plus' | 'users' | 'image' | 'camera' | 'message-square' | 'play'> = {
  heart: 'heart',
  comment: 'message-circle',
  follow: 'user-plus',
  member: 'users',
  photo: 'image',
  camera: 'camera',
  chat: 'message-square',
  play: 'play',
};

const LIFT_PATHS: number[][] = [
  [0, -9, 0],
  [0, 6, 0],
  [0, -4, 5, 0],
];

export function FloatingSocialObjects({ floats, stageWidth, stageHeight, pointer, ambient, compact }: FloatingSocialObjectsProps) {
  // On narrow screens keep the two anchored callouts so the phone stays the
  // subject and nothing collides with the heading above.
  const visible = compact ? floats.slice(0, 2) : floats;

  return (
    <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
      {visible.map((item, index) => (
        <FloatChip
          key={`${item.kind}-${item.label}`}
          item={item}
          index={index}
          stageWidth={stageWidth}
          stageHeight={stageHeight}
          pointer={pointer}
          ambient={ambient}
          compact={compact}
        />
      ))}
    </View>
  );
}

function FloatChip({
  item,
  index,
  stageWidth,
  stageHeight,
  pointer,
  ambient,
  compact,
}: {
  item: HeroFloat;
  index: number;
  stageWidth: number;
  stageHeight: number;
  pointer?: Animated.ValueXY;
  ambient: Animated.Value;
  compact: boolean;
}) {
  const { colors, shadows } = useTheme();
  const [hover] = useState(() => new Animated.Value(0));

  useEffect(() => {
    Animated.timing(hover, {
      toValue: 0,
      duration: 220,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: Platform.OS !== 'web',
    }).start();
  }, [hover]);

  const animateHover = (toValue: number) => {
    Animated.timing(hover, {
      toValue,
      duration: 220,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: Platform.OS !== 'web',
    }).start();
  };

  const drift = useMemo(() => {
    const path = LIFT_PATHS[index % LIFT_PATHS.length];
    const inputRange = path.map((_, i) => i / (path.length - 1));
    return ambient.interpolate({ inputRange, outputRange: path });
  }, [ambient, index]);

  const parallaxX = pointer
    ? pointer.x.interpolate({ inputRange: [-1, 1], outputRange: [-item.depth * 8, item.depth * 8] })
    : 0;
  const parallaxY = pointer
    ? pointer.y.interpolate({ inputRange: [-1, 1], outputRange: [-item.depth * 6, item.depth * 6] })
    : 0;
  const tilt = pointer
    ? pointer.x.interpolate({ inputRange: [-1, 1], outputRange: [`${5 - index * 1.5}deg`, `${-5 + index * 1.5}deg`] })
    : `${-3 + index * 2.5}deg`;

  const tone = toneColor(item.tone, colors.accent, colors.secondaryAccent, colors.butter, colors.mint);
  const size = compact ? 10 : 11;

  return (
    <Animated.View
      style={{
        position: 'absolute',
        left: Math.round(stageWidth * item.x),
        top: Math.round(stageHeight * item.y),
        transform: [
          { perspective: 900 },
          { rotateY: tilt },
          { translateX: parallaxX },
          { translateY: pointer ? Animated.add(drift, parallaxY) : drift },
          { scale: hover.interpolate({ inputRange: [0, 1], outputRange: [1, 1.045] }) },
        ],
      }}
    >
      <Pressable
        onHoverIn={() => animateHover(1)}
        onHoverOut={() => animateHover(0)}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={styles.chipPress}
      >
        <View
          style={[
            styles.chip,
            shadows.md,
            {
              backgroundColor: colors.surface,
              borderColor: colors.glassBorder,
              maxWidth: compact ? 112 : 128,
              paddingVertical: compact ? 6 : 7,
              paddingHorizontal: compact ? 7 : 8,
              borderRadius: 14,
            },
          ]}
        >
          <LinearGradient
            pointerEvents="none"
            colors={['rgba(255,255,255,0.16)', 'rgba(255,255,255,0.02)']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={[StyleSheet.absoluteFill, { borderRadius: 14 }]}
          />
          {item.kind === 'photo' ? (
            <LinearGradient
              colors={[colors.butterSoft, colors.butter, colors.secondaryAccent]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={[styles.thumb, { borderColor: colors.line }]}
            >
              <Feather name="sun" size={size} color={colors.ink} />
            </LinearGradient>
          ) : (
            <View style={[styles.iconWrap, { backgroundColor: tone.soft }]}>
              <Feather name={TONE_ICONS[item.kind]} size={size} color={item.kind === 'heart' ? brand.reelRed : tone.strong} />
            </View>
          )}

          <View style={{ flexShrink: 1 }}>
            <Text numberOfLines={1} style={{ color: colors.ink, fontSize: compact ? 7.5 : 8.5, fontWeight: '700' }}>
              {item.label}
            </Text>
            {item.sub ? (
              <Text numberOfLines={1} style={{ color: colors.muted, fontSize: compact ? 6.5 : 7, marginTop: 1 }}>
                {item.sub}
              </Text>
            ) : null}
          </View>
        </View>
      </Pressable>
    </Animated.View>
  );
}

function toneColor(tone: HeroFloatTone, accent: string, secondary: string, butter: string, mint: string) {
  switch (tone) {
    case 'red':
      return { strong: brand.reelRed, soft: 'rgba(200,52,29,0.12)' };
    case 'peach':
      return { strong: secondary, soft: 'rgba(201,130,105,0.16)' };
    case 'butter':
      return { strong: butter, soft: 'rgba(198,166,107,0.18)' };
    case 'mint':
      return { strong: mint, soft: 'rgba(143,163,154,0.18)' };
    case 'sage':
    default:
      return { strong: accent, soft: 'rgba(137,149,121,0.16)' };
  }
}

const styles = StyleSheet.create({
  chipPress: {
    alignItems: 'flex-start',
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    overflow: 'hidden',
    shadowColor: '#1B1C19',
    shadowOpacity: 0.18,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 7 },
    elevation: 6,
  },
  iconWrap: {
    width: 25,
    height: 25,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  thumb: {
    width: 26,
    height: 26,
    borderRadius: 9,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
