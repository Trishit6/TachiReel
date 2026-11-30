import { useEffect, useState, type ReactNode } from 'react';
import { Animated, Easing, Platform, StyleSheet, Text, View, type ViewStyle } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import { HERO } from './heroTheme';
import type { HeroFloatKind, HeroFloatTone, HeroSceneConfig } from './heroScenes';

type FloatingSocialObjectsProps = {
  scene: HeroSceneConfig;
  compact: boolean;
  stageWidth: number;
  stageHeight: number;
  pointer?: Animated.ValueXY;
  ambient: Animated.Value;
  motion: boolean;
};

const DRIVER = Platform.OS !== 'web';

type NoteIcon = 'heart' | 'message-circle' | 'user-plus' | 'users' | 'image' | 'camera' | 'message-square' | 'play';

const FLOAT_ICONS: Record<HeroFloatKind, NoteIcon> = {
  heart: 'heart',
  comment: 'message-circle',
  follow: 'user-plus',
  member: 'users',
  photo: 'image',
  camera: 'camera',
  chat: 'message-square',
  play: 'play',
};

const webGlass =
  Platform.OS === 'web'
    ? ({ backdropFilter: 'blur(14px)', WebkitBackdropFilter: 'blur(14px)' } as unknown as ViewStyle)
    : null;

export function FloatingSocialObjects({
  scene,
  compact,
  stageWidth,
  stageHeight,
  pointer,
  ambient,
  motion,
}: FloatingSocialObjectsProps) {
  const isReelyx = scene.id === 'reelyx';
  const generic = compact ? scene.floats.slice(0, 2) : scene.floats.slice(0, 3);

  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {isReelyx ? (
        <>
          <FloatLayer
            left={0}
            top={compact ? 12 : 22}
            delay={0}
            depth={1.1}
            pointer={pointer}
            ambient={ambient}
            motion={motion}
          >
            <GlassNote
              compact={compact}
              icon="heart"
              iconColor={HERO.reelRed}
              iconBackground="rgba(200,52,29,0.16)"
              label="123K liked this"
            />
          </FloatLayer>

          <FloatLayer
            right={0}
            top={compact ? 40 : 58}
            delay={700}
            depth={0.8}
            pointer={pointer}
            ambient={ambient}
            motion={motion}
          >
            <GlassNote
              compact={compact}
              icon="message-circle"
              iconColor={HERO.sage}
              iconBackground="rgba(168,185,155,0.16)"
              label="so peaceful"
              sub="just now"
            />
          </FloatLayer>

          <FloatLayer
            left={0}
            top={Math.round(stageHeight * 0.65)}
            delay={1400}
            depth={0.6}
            pointer={pointer}
            ambient={ambient}
            motion={motion}
          >
            <GlassNote
              compact={compact}
              icon="play"
              iconColor={HERO.ink}
              iconBackground={HERO.sage}
              label="Now playing"
              sub="golden hour"
              equalizer
            />
          </FloatLayer>

          <FloatLayer
            right={compact ? 2 : 6}
            top={Math.round(stageHeight * 0.58)}
            delay={1900}
            depth={0.95}
            pointer={pointer}
            ambient={ambient}
            motion={motion}
          >
            <View
              style={[
                styles.share,
                {
                  width: compact ? 38 : 44,
                  height: compact ? 38 : 44,
                  borderRadius: 14,
                },
              ]}
            >
              <Feather name="share-2" size={compact ? 14 : 17} color="#FFFFFF" />
            </View>
          </FloatLayer>
        </>
      ) : (
        generic.map((item, index) => {
          const chipWidth = compact ? 112 : 132;
          const left = Math.max(0, Math.min(stageWidth - chipWidth, Math.round(item.x * stageWidth)));
          const tone = toneColor(item.tone);
          return (
            <FloatLayer
              key={`${item.kind}-${item.label}`}
              left={left}
              top={Math.round(item.y * stageHeight)}
              delay={index * 550}
              depth={item.depth}
              pointer={pointer}
              ambient={ambient}
              motion={motion}
            >
              <GlassNote
                compact={compact}
                icon={FLOAT_ICONS[item.kind]}
                iconColor={tone.strong}
                iconBackground={tone.soft}
                label={item.label}
                sub={item.sub}
              />
            </FloatLayer>
          );
        })
      )}
    </View>
  );
}

function toneColor(tone: HeroFloatTone): { strong: string; soft: string } {
  switch (tone) {
    case 'red':
      return { strong: HERO.reelRed, soft: 'rgba(200,52,29,0.16)' };
    case 'peach':
      return { strong: HERO.peach, soft: 'rgba(217,149,127,0.16)' };
    case 'butter':
      return { strong: HERO.peach, soft: 'rgba(217,149,127,0.14)' };
    case 'mint':
      return { strong: HERO.sageStrong, soft: 'rgba(143,163,154,0.16)' };
    case 'sage':
    default:
      return { strong: HERO.sage, soft: 'rgba(168,185,155,0.16)' };
  }
}

function FloatLayer({
  children,
  left,
  right,
  top,
  delay,
  depth,
  pointer,
  ambient,
  motion,
}: {
  children: ReactNode;
  left?: number;
  right?: number;
  top: number;
  delay: number;
  depth: number;
  pointer?: Animated.ValueXY;
  ambient: Animated.Value;
  motion: boolean;
}) {
  const [drift] = useState(() => new Animated.Value(0));
  const [shown] = useState(() => new Animated.Value(0));

  useEffect(() => {
    if (!motion) {
      shown.setValue(1);
      drift.setValue(0);
      return;
    }

    const enter = Animated.timing(shown, {
      toValue: 1,
      duration: 520,
      delay,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: DRIVER,
    });
    const loop = Animated.loop(
      Animated.sequence([
        Animated.delay(delay),
        Animated.timing(drift, {
          toValue: 1,
          duration: 3600,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: DRIVER,
        }),
        Animated.timing(drift, {
          toValue: 0,
          duration: 3600,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: DRIVER,
        }),
        Animated.delay(600),
      ]),
    );

    enter.start();
    loop.start();
    return () => {
      enter.stop();
      loop.stop();
    };
  }, [delay, drift, motion, shown]);

  const driftY = drift.interpolate({ inputRange: [0, 1], outputRange: [0, -7] });
  const riseY = shown.interpolate({ inputRange: [0, 1], outputRange: [8, 0] });
  const scale = ambient.interpolate({ inputRange: [0, 1], outputRange: [1, 1.02] });
  const parallaxX = pointer
    ? pointer.x.interpolate({ inputRange: [-1, 1], outputRange: [-6 * depth, 6 * depth] })
    : 0;
  const parallaxY = pointer
    ? pointer.y.interpolate({ inputRange: [-1, 1], outputRange: [-4 * depth, 4 * depth] })
    : 0;

  return (
    <Animated.View
      style={{
        position: 'absolute',
        left,
        right,
        top,
        opacity: shown,
        transform: [
          { translateX: parallaxX },
          { translateY: Animated.add(Animated.add(driftY, riseY), parallaxY) },
          { scale },
        ],
      }}
    >
      {children}
    </Animated.View>
  );
}

function GlassNote({
  compact,
  icon,
  iconColor,
  iconBackground,
  label,
  sub,
  equalizer = false,
}: {
  compact: boolean;
  icon: NoteIcon;
  iconColor: string;
  iconBackground: string;
  label: string;
  sub?: string;
  equalizer?: boolean;
}) {
  return (
    <View
      style={[
        styles.note,
        webGlass,
        {
          maxWidth: compact ? 118 : 142,
          borderRadius: 14,
          paddingVertical: compact ? 6 : 7,
          paddingHorizontal: compact ? 7 : 8,
          gap: compact ? 5 : 6,
        },
      ]}
    >
      <View
        style={{
          width: compact ? 22 : 26,
          height: compact ? 22 : 26,
          borderRadius: 8,
          backgroundColor: iconBackground,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Feather name={icon} size={compact ? 10 : 11} color={iconColor} />
      </View>
      <View style={{ flexShrink: 1 }}>
        <Text numberOfLines={1} style={{ color: HERO.cream, fontSize: compact ? 8 : 9.5, fontWeight: '700' }}>
          {label}
        </Text>
        {sub ? (
          <Text numberOfLines={1} style={{ color: HERO.creamFaint, fontSize: compact ? 6.5 : 7.5, marginTop: 1 }}>
            {sub}
          </Text>
        ) : null}
      </View>
      {equalizer ? (
        <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 1.5, marginLeft: 3, paddingBottom: 2 }}>
          {[4, 8, 5].map((bar, index) => (
            <View
              key={index}
              style={{ width: 2, height: compact ? bar * 0.7 : bar, borderRadius: 2, backgroundColor: HERO.sage }}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}


const styles = StyleSheet.create({
  note: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: HERO.surfaceGlass,
    borderWidth: 1,
    borderColor: HERO.lineStrong,
    shadowColor: HERO.shadow,
    shadowOpacity: 0.45,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 10 },
    elevation: 10,
  },
  share: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: HERO.sage,
    shadowColor: HERO.shadow,
    shadowOpacity: 0.45,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 10 },
    elevation: 10,
  },
});
