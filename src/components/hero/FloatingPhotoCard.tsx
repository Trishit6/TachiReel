import { useEffect, useState } from 'react';
import { Animated, Easing, Platform, StyleSheet, View } from 'react-native';
import type { ImageSource } from 'expo-image';
import { MediaImage } from '../MediaImage';
import { HERO } from './heroTheme';

type FloatingPhotoCardProps = {
  source: ImageSource;
  label: string;
  width: number;
  height: number;
  top: number;
  left?: number;
  right?: number;
  rotate: string;
  /** Seconds of offset so the two cards never float in lockstep. */
  delay?: number;
  direction?: 1 | -1;
  motion: boolean;
  pointer?: Animated.ValueXY;
  depth?: number;
};

const DRIVER = Platform.OS !== 'web';

export function FloatingPhotoCard({
  source,
  label,
  width,
  height,
  top,
  left,
  right,
  rotate,
  delay = 0,
  direction = 1,
  motion,
  pointer,
  depth = 0.5,
}: FloatingPhotoCardProps) {
  const [float] = useState(() => new Animated.Value(0));

  useEffect(() => {
    if (!motion) {
      float.setValue(0);
      return;
    }

    const loop = Animated.loop(
      Animated.sequence([
        Animated.delay(delay),
        Animated.timing(float, {
          toValue: 1,
          duration: 4200,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: DRIVER,
        }),
        Animated.timing(float, {
          toValue: 0,
          duration: 4200,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: DRIVER,
        }),
        Animated.delay(700),
      ]),
    );

    loop.start();
    return () => loop.stop();
  }, [delay, float, motion]);

  const rotateZ = float.interpolate({
    inputRange: [0, 1],
    outputRange: [rotate, `${parseFloat(rotate) + 1.6 * direction}deg`],
  });
  const translateY = float.interpolate({ inputRange: [0, 1], outputRange: [0, -11 * direction] });
  const parallaxX = pointer
    ? pointer.x.interpolate({ inputRange: [-1, 1], outputRange: [-8 * depth, 8 * depth] })
    : 0;
  const parallaxY = pointer
    ? pointer.y.interpolate({ inputRange: [-1, 1], outputRange: [-6 * depth, 6 * depth] })
    : 0;

  return (
    <Animated.View
      pointerEvents="none"
      accessible
      accessibilityRole="image"
      accessibilityLabel={label}
      style={{
        position: 'absolute',
        left,
        right,
        top,
        transform: [
          { perspective: 900 },
          { translateX: parallaxX },
          { translateY: pointer ? Animated.add(translateY, parallaxY) : translateY },
          { rotateZ },
        ],
      }}
    >
      <View
        style={[
          styles.frame,
          {
            width,
            height,
            borderRadius: Math.max(10, Math.round(width * 0.13)),
          },
        ]}
      >
        <MediaImage
          source={source}
          contentFit="cover"
          transition={240}
          style={{ width: '100%', height: '100%' }}
        />
        <View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            {
              borderRadius: Math.max(10, Math.round(width * 0.13)),
              borderWidth: 1.5,
              borderColor: 'rgba(242,237,226,0.62)',
            },
          ]}
        />
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  frame: {
    overflow: 'hidden',
    backgroundColor: HERO.surface,
    shadowColor: HERO.shadow,
    shadowOpacity: 0.5,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: 14 },
    elevation: 12,
  },
});
