import { useEffect, useState } from 'react';
import { Animated, Platform, Pressable, Text } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useTheme } from '../theme/theme';

export const REELYX_LIKE_RED = '#C8341D';

type Tone = 'media' | 'surface';

export type GlobalLikeButtonProps = {
  liked: boolean;
  count: number;
  onPress: () => void;
  pending?: boolean;
  tone?: Tone;
  size?: 'compact' | 'default';
  accessibilityLabel?: string;
  /** Keeps layout stable in existing rows/rails; touch target stays accessible. */
  showCount?: boolean;
};

export function GlobalLikeButton({
  liked,
  count,
  onPress,
  pending = false,
  tone = 'surface',
  size = 'default',
  accessibilityLabel,
  showCount = true,
}: GlobalLikeButtonProps) {
  const { colors, motion, reduceMotion } = useTheme();
  const [scale] = useState(() => new Animated.Value(1));
  const [countAnim] = useState(() => new Animated.Value(count));
  const [displayCount, setDisplayCount] = useState(count);

  useEffect(() => {
    if (reduceMotion) {
      scale.setValue(1);
      return;
    }
    Animated.sequence([
      Animated.timing(scale, { toValue: 1.18, duration: motion.duration.instant, easing: motion.easing, useNativeDriver: Platform.OS !== 'web' }),
      Animated.timing(scale, { toValue: 1, duration: motion.duration.standard, easing: motion.easing, useNativeDriver: Platform.OS !== 'web' }),
    ]).start();
  }, [liked, motion, reduceMotion, scale]);

  useEffect(() => {
    const id = countAnim.addListener(({ value }) => setDisplayCount(Math.round(value)));
    if (reduceMotion) {
      countAnim.setValue(count);
    } else {
      Animated.timing(countAnim, {
        toValue: count,
        duration: motion.duration.standard,
        easing: motion.easing,
        useNativeDriver: false,
      }).start();
    }
    return () => {
      countAnim.stopAnimation();
      countAnim.removeListener(id);
    };
  }, [count, countAnim, motion, reduceMotion]);

  const iconSize = size === 'compact' ? 24 : 28;
  const iconColor = liked ? REELYX_LIKE_RED : tone === 'media' ? '#FFFFFF' : colors.inkSoft;
  const countColor = liked
    ? (tone === 'media' ? '#FFFFFF' : colors.inkSoft)
    : tone === 'media'
      ? 'rgba(255,255,255,0.92)'
      : colors.muted;
  const label = accessibilityLabel ?? (liked ? 'Unlike' : 'Like');

  return (
    <Pressable
      onPress={pending ? undefined : onPress}
      disabled={pending}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: liked, disabled: pending }}
      hitSlop={6}
      style={({ pressed }) => ({
        minWidth: 44,
        minHeight: 44,
        alignItems: 'center',
        justifyContent: 'center',
        gap: 4,
        paddingHorizontal: 4,
        paddingVertical: 2,
        backgroundColor: 'transparent',
        opacity: pending ? 0.72 : pressed ? 0.72 : 1,
      })}
    >
      <Animated.View style={{ transform: [{ scale }] }}>
        <Ionicons name={liked ? 'heart' : 'heart-outline'} size={iconSize} color={iconColor} />
      </Animated.View>
      {showCount ? (
        <Text
          style={{
            fontFamily: 'PlusJakartaSans_600SemiBold',
            fontSize: 10,
            color: countColor,
            letterSpacing: -0.1,
            textAlign: 'center',
            ...(tone === 'media'
              ? { textShadowColor: 'rgba(0,0,0,0.28)', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 3 }
              : null),
          }}
        >
          {formatCount(displayCount)}
        </Text>
      ) : null}
    </Pressable>
  );
}

function formatCount(value: number): string {
  if (value < 1000) return String(value);
  if (value < 10000) return `${(value / 1000).toFixed(1).replace(/\.0$/, '')}k`;
  if (value < 1000000) return `${Math.round(value / 1000)}k`;
  return `${(value / 1000000).toFixed(1).replace(/\.0$/, '')}m`;
}
