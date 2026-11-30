import { useMemo, useState } from 'react';
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';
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

export function FloatingSocialObjects({ floats, stageWidth, stageHeight, pointer, ambient, compact }: FloatingSocialObjectsProps) {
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
  const [hovered, setHovered] = useState(false);

  const drift = useMemo(() => {
    const paths: number[][] = [
      [0, -9, 0],
      [0, 5, 0],
      [0, -4, 4, 0],
    ];
    const path = paths[index % paths.length];
    const inputRange = path.map((_, i) => i / (path.length - 1));
    return ambient.interpolate({ inputRange, outputRange: path });
  }, [ambient, index]);

  const parallaxX = pointer
    ? pointer.x.interpolate({ inputRange: [-1, 1], outputRange: [-item.depth * 7, item.depth * 7] })
    : 0;
  const parallaxY = pointer
    ? pointer.y.interpolate({ inputRange: [-1, 1], outputRange: [-item.depth * 5, item.depth * 5] })
    : 0;

  const tone = toneColor(item.tone, colors.accent, colors.secondaryAccent, colors.butter, colors.mint);
  const size = compact ? 10 : 11;

  return (
    <Animated.View
      style={{
        position: 'absolute',
        left: Math.round(stageWidth * item.x),
        top: Math.round(stageHeight * item.y),
        transform: [
          { translateX: parallaxX },
          {
            translateY: pointer ? Animated.add(drift, parallaxY) : drift,
          },
          { scale: hovered ? 1.05 : 1 },
        ],
      }}
    >
      <Pressable
        onHoverIn={() => setHovered(true)}
        onHoverOut={() => setHovered(false)}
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
              borderColor: colors.line,
              maxWidth: compact ? 118 : 132,
              paddingVertical: compact ? 7 : 8,
              paddingHorizontal: compact ? 8 : 9,
              borderRadius: 14,
              opacity: 0.97,
            },
          ]}
        >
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
            <Text numberOfLines={1} style={{ color: colors.ink, fontSize: compact ? 8 : 9, fontWeight: '700' }}>
              {item.label}
            </Text>
            {item.sub ? (
              <Text numberOfLines={1} style={{ color: colors.muted, fontSize: compact ? 7 : 7.5, marginTop: 1 }}>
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
    gap: 7,
    borderWidth: 1,
    shadowColor: '#1B1C19',
    shadowOpacity: 0.16,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
    elevation: 5,
  },
  iconWrap: {
    width: 27,
    height: 27,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  thumb: {
    width: 29,
    height: 29,
    borderRadius: 9,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
