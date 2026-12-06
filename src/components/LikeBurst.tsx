import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Animated,
  Easing,
  Platform,
  Pressable,
  View,
  type AccessibilityRole,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useTheme } from '../theme/theme';

export const LIKE_HEART_RED = '#C8341D';

type Spark = { dx: number; dy: number; size: number; rotation: number };
type Burst = { id: number; x: number; y: number; value: Animated.Value; sparks: Spark[] };

const DOUBLE_TAP_MS = 280;
const SINGLE_TAP_DELAY_MS = 260;

function makeSparks(): Spark[] {
  return Array.from({ length: 5 }, (_, index) => {
    const angle = (-Math.PI / 2) + (index - 2) * 0.55;
    const distance = 46 + (index % 3) * 12;
    return {
      dx: Math.cos(angle) * distance,
      dy: Math.sin(angle) * distance,
      size: 10 + (index % 2) * 4,
      rotation: (index - 2) * 18,
    };
  });
}

/**
 * Tappable surface with Instagram-style double-tap-to-like feedback.
 *
 * A single tap is delayed briefly so it can be recognised as part of a double
 * tap. The heart burst plays even when the post is already liked, while
 * `onLike` is only invoked for a like (never an accidental unlike).
 */
export function LikeTapArea({
  liked,
  onLike,
  onPress,
  children,
  style,
  accessibilityLabel,
  accessibilityRole = 'button',
  disabled = false,
  heartColor = LIKE_HEART_RED,
}: {
  liked: boolean;
  onLike: () => void;
  onPress?: () => void;
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
  accessibilityRole?: AccessibilityRole;
  disabled?: boolean;
  heartColor?: string;
}) {
  const { reduceMotion } = useTheme();
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [bursts, setBursts] = useState<Burst[]>([]);
  const lastTapRef = useRef(0);
  const singleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => () => {
    mountedRef.current = false;
    if (singleTimerRef.current) clearTimeout(singleTimerRef.current);
  }, []);

  const spawn = (x: number, y: number) => {
    if (reduceMotion) return;
    const burst: Burst = {
      id: Date.now() + Math.random(),
      x,
      y,
      value: new Animated.Value(0),
      sparks: makeSparks(),
    };
    setBursts((previous) => [...previous.slice(-4), burst]);
    Animated.timing(burst.value, {
      toValue: 1,
      duration: 720,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: Platform.OS !== 'web',
    }).start(() => {
      if (!mountedRef.current) return;
      setBursts((previous) => previous.filter((item) => item.id !== burst.id));
    });
  };

  const handlePress = (event: { nativeEvent: { locationX?: number; locationY?: number } }) => {
    const now = Date.now();
    const fallbackX = size.width ? size.width / 2 : 0;
    const fallbackY = size.height ? size.height / 2 : 0;
    const x = typeof event.nativeEvent?.locationX === 'number' ? event.nativeEvent.locationX : fallbackX;
    const y = typeof event.nativeEvent?.locationY === 'number' ? event.nativeEvent.locationY : fallbackY;
    if (now - lastTapRef.current < DOUBLE_TAP_MS) {
      lastTapRef.current = 0;
      if (singleTimerRef.current) {
        clearTimeout(singleTimerRef.current);
        singleTimerRef.current = null;
      }
      spawn(x, y);
      if (!liked) onLike();
      return;
    }
    lastTapRef.current = now;
    if (!onPress) return;
    if (singleTimerRef.current) clearTimeout(singleTimerRef.current);
    singleTimerRef.current = setTimeout(() => {
      singleTimerRef.current = null;
      onPress();
    }, SINGLE_TAP_DELAY_MS);
  };

  return (
    <Pressable
      onPress={handlePress}
      disabled={disabled}
      accessibilityRole={accessibilityRole}
      accessibilityLabel={accessibilityLabel}
      style={style}
      onLayout={(event) => setSize({ width: event.nativeEvent.layout.width, height: event.nativeEvent.layout.height })}
    >
      {children}
      <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, overflow: 'hidden' }}>
        {bursts.map((burst) => (
          <BurstView key={burst.id} burst={burst} heartColor={heartColor} />
        ))}
      </View>
    </Pressable>
  );
}

function BurstView({ burst, heartColor }: { burst: Burst; heartColor: string }) {
  const mainScale = burst.value.interpolate({
    inputRange: [0, 0.18, 0.36, 0.62, 1],
    outputRange: [0.25, 1.22, 0.96, 1.04, 1.16],
  });
  const mainOpacity = burst.value.interpolate({
    inputRange: [0, 0.1, 0.72, 1],
    outputRange: [0, 1, 1, 0],
  });
  const lift = burst.value.interpolate({ inputRange: [0, 1], outputRange: [8, -74] });
  const ringScale = burst.value.interpolate({ inputRange: [0, 0.55], outputRange: [0.35, 2.1], extrapolate: 'clamp' });
  const ringOpacity = burst.value.interpolate({ inputRange: [0, 0.12, 0.55], outputRange: [0, 0.42, 0], extrapolate: 'clamp' });

  return (
    <>
      <Animated.View
        style={{
          position: 'absolute',
          left: burst.x - 30,
          top: burst.y - 30,
          width: 60,
          height: 60,
          borderRadius: 30,
          borderWidth: 2,
          borderColor: heartColor,
          opacity: ringOpacity,
          transform: [{ scale: ringScale }],
        }}
      />
      {burst.sparks.map((spark, index) => {
        const dx = burst.value.interpolate({ inputRange: [0, 1], outputRange: [0, spark.dx] });
        const dy = burst.value.interpolate({ inputRange: [0, 1], outputRange: [0, spark.dy] });
        const opacity = burst.value.interpolate({ inputRange: [0, 0.12, 0.7, 1], outputRange: [0, 0.95, 0.7, 0] });
        const scale = burst.value.interpolate({ inputRange: [0, 0.3, 1], outputRange: [0.4, 1, 0.35] });
        return (
          <Animated.View
            key={index}
            style={{
              position: 'absolute',
              left: burst.x - spark.size / 2,
              top: burst.y - spark.size / 2,
              opacity,
              transform: [{ translateX: dx }, { translateY: dy }, { rotate: `${spark.rotation}deg` }, { scale }],
            }}
          >
            <Ionicons name="heart" size={spark.size} color={heartColor} />
          </Animated.View>
        );
      })}
      <Animated.View
        style={{
          position: 'absolute',
          left: burst.x - 34,
          top: burst.y - 34,
          opacity: mainOpacity,
          transform: [{ translateY: lift }, { scale: mainScale }],
        }}
      >
        <Ionicons name="heart" size={68} color={heartColor} />
      </Animated.View>
    </>
  );
}

