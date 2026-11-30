import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Animated,
  AppState,
  Easing,
  Platform,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type ViewInstance,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useTheme } from '../../theme/theme';
import { FloatingPhotoCard } from './FloatingPhotoCard';
import { FloatingSocialObjects } from './FloatingSocialObjects';
import { HERO, HERO_IMAGES } from './heroTheme';
import { HERO_SCENES } from './heroScenes';
import { SceneSelector } from './SceneSelector';
import { Smartphone3D } from './Smartphone3D';

const DRIVER = Platform.OS !== 'web';

export function HeroScene({ compact = false }: { compact?: boolean }) {
  const { width } = useWindowDimensions();
  const { reduceMotion } = useTheme();
  const [sceneIndex, setSceneIndex] = useState(0);
  const [inView, setInView] = useState(true);
  const [pageVisible, setPageVisible] = useState(true);
  const sceneIndexRef = useRef(0);
  const stageRef = useRef<ViewInstance | null>(null);

  const motion = !reduceMotion;
  const supports3D =
    Platform.OS !== 'web' ||
    (typeof CSS !== 'undefined' &&
      typeof CSS.supports === 'function' &&
      CSS.supports('transform', 'perspective(1px) rotateY(1deg)'));
  const flat = !motion || !supports3D;
  const webPointer = Platform.OS === 'web' && motion;

  // Stage geometry. Everything else is positioned from these numbers so the
  // phone, pedestal, cards and callouts stay in proportion at every width.
  const stageWidth = compact
    ? Math.max(272, Math.min(width - 64, 340))
    : Math.min(470, Math.max(400, width * 0.36));
  const phoneWidth = Math.round(
    compact ? Math.min(172, stageWidth * 0.5) : Math.min(196, stageWidth * 0.44),
  );
  const phoneHeight = Math.round(phoneWidth * 1.96);
  const topPad = compact ? 12 : 20;
  const pedestalHeight = Math.round(phoneWidth * 0.48);
  const stageHeight = topPad + phoneHeight + pedestalHeight + (compact ? 12 : 16);
  const phoneTop = topPad;
  const pedestalWidth = Math.min(stageWidth * 0.94, Math.round(phoneWidth * 2.18));
  const pedestalTop = phoneTop + phoneHeight + (compact ? 2 : 4);
  const cardWidth = Math.round(stageWidth * (compact ? 0.21 : 0.215));
  const cardHeight = Math.round(cardWidth * 1.32);

  const scene = HERO_SCENES[sceneIndex];

  const [entrance] = useState(() => new Animated.Value(0));
  const [contentFade] = useState(() => new Animated.Value(1));
  const [phoneFloat] = useState(() => new Animated.Value(0));
  const [orbit] = useState(() => new Animated.Value(0));
  const [ambient] = useState(() => new Animated.Value(0));
  const [sway] = useState(() => new Animated.Value(0));
  const [pointer] = useState(() => new Animated.ValueXY({ x: 0, y: 0 }));

  // One soft entrance for the whole composition.
  useEffect(() => {
    if (!motion) {
      entrance.setValue(1);
      return;
    }
    entrance.setValue(0);
    Animated.timing(entrance, {
      toValue: 1,
      duration: 820,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: DRIVER,
    }).start();
  }, [entrance, motion]);

  // Continuous ambient loops, paused off-screen, in a hidden tab, and under
  // reduced motion. All values return to rest so nothing drifts while paused.
  useEffect(() => {
    if (!motion || !inView || !pageVisible) {
      phoneFloat.stopAnimation();
      orbit.stopAnimation();
      ambient.stopAnimation();
      sway.stopAnimation();
      phoneFloat.setValue(0);
      orbit.setValue(0);
      ambient.setValue(0);
      sway.setValue(0);
      return;
    }

    const breathe = (value: Animated.Value, duration: number) =>
      Animated.loop(
        Animated.sequence([
          Animated.timing(value, {
            toValue: 1,
            duration,
            easing: Easing.inOut(Easing.sin),
            useNativeDriver: DRIVER,
          }),
          Animated.timing(value, {
            toValue: 0,
            duration,
            easing: Easing.inOut(Easing.sin),
            useNativeDriver: DRIVER,
          }),
        ]),
      );

    const floatAnim = breathe(phoneFloat, 3700);
    const ambientAnim = breathe(ambient, 4600);
    const swayAnim = breathe(sway, 6400);
    const orbitAnim = Animated.loop(
      Animated.timing(orbit, {
        toValue: 1,
        duration: 30000,
        easing: Easing.linear,
        useNativeDriver: DRIVER,
      }),
    );

    floatAnim.start();
    ambientAnim.start();
    swayAnim.start();
    orbitAnim.start();

    return () => {
      floatAnim.stop();
      ambientAnim.stop();
      swayAnim.stop();
      orbitAnim.stop();
    };
  }, [ambient, inView, motion, orbit, pageVisible, phoneFloat, sway]);

  const selectScene = useCallback(
    (next: number) => {
      const total = HERO_SCENES.length;
      const target = ((next % total) + total) % total;
      if (target === sceneIndexRef.current) return;

      if (!motion) {
        sceneIndexRef.current = target;
        setSceneIndex(target);
        return;
      }

      contentFade.stopAnimation();
      Animated.timing(contentFade, { toValue: 0, duration: 140, useNativeDriver: DRIVER }).start(() => {
        sceneIndexRef.current = target;
        setSceneIndex(target);
        Animated.timing(contentFade, {
          toValue: 1,
          duration: 360,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: DRIVER,
        }).start();
      });
    },
    [contentFade, motion],
  );

  // Pause the ambient loops while the tab/app is in the background.
  useEffect(() => {
    if (Platform.OS === 'web') {
      if (typeof document === 'undefined') return;
      const update = () => setPageVisible(document.visibilityState !== 'hidden');
      update();
      document.addEventListener('visibilitychange', update);
      return () => document.removeEventListener('visibilitychange', update);
    }
    const subscription = AppState.addEventListener('change', (state) => setPageVisible(state === 'active'));
    return () => subscription.remove();
  }, []);

  // Stop animation work once the hero scrolls away.
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const node = stageRef.current as unknown as HTMLElement | null;
    if (!node || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => setInView(entries.some((entry) => entry.isIntersecting)),
      { threshold: 0.04 },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  // Subtle mouse-only parallax. Touch input keeps the composition still.
  useEffect(() => {
    if (!webPointer) return;
    const node = stageRef.current as unknown as HTMLElement | null;
    if (!node || typeof node.addEventListener !== 'function') return;

    const moveTo = (x: number, y: number) => {
      Animated.spring(pointer, {
        toValue: { x, y },
        stiffness: 90,
        damping: 18,
        mass: 0.9,
        useNativeDriver: DRIVER,
      }).start();
    };

    const handleMove = (event: PointerEvent) => {
      if (event.pointerType === 'touch') return;
      const rect = node.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const x = Math.max(-1, Math.min(1, ((event.clientX - rect.left) / rect.width) * 2 - 1));
      const y = Math.max(-1, Math.min(1, ((event.clientY - rect.top) / rect.height) * 2 - 1));
      moveTo(x, y);
    };

    const handleLeave = () => moveTo(0, 0);

    node.addEventListener('pointermove', handleMove);
    node.addEventListener('pointerleave', handleLeave);
    return () => {
      node.removeEventListener('pointermove', handleMove);
      node.removeEventListener('pointerleave', handleLeave);
    };
  }, [pointer, webPointer]);

  const phoneLift = phoneFloat.interpolate({
    inputRange: [0, 1],
    outputRange: [0, compact ? -6 : -9],
  });
  const orbitDeg = orbit.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] });
  const reverseOrbitDeg = orbit.interpolate({ inputRange: [0, 1], outputRange: ['360deg', '0deg'] });
  const glowOpacity = ambient.interpolate({ inputRange: [0, 1], outputRange: [0.2, 0.36] });
  const pedestalGlow = ambient.interpolate({ inputRange: [0, 1], outputRange: [0.24, 0.4] });

  const ringWidth = Math.round(stageWidth * 0.98);
  const ringHeight = Math.round(stageHeight * 0.46);
  const ringTop = phoneTop + phoneHeight / 2 - ringHeight / 2;

  return (
    <View style={{ width: stageWidth, alignSelf: 'center', alignItems: 'center' }}>
      <Animated.View
        style={{
          width: stageWidth,
          opacity: entrance,
          transform: [
            { translateY: entrance.interpolate({ inputRange: [0, 1], outputRange: [18, 0] }) },
            { scale: entrance.interpolate({ inputRange: [0, 1], outputRange: [0.97, 1] }) },
          ],
        }}
      >
        <View
          ref={stageRef as never}
          style={[
            styles.stage,
            { width: stageWidth, height: stageHeight },
            Platform.OS === 'web' ? ({ perspective: 1500 } as never) : null,
          ]}
        >
          {/* Ambient lighting */}
          <Animated.View
            pointerEvents="none"
            style={{
              position: 'absolute',
              left: stageWidth * 0.08,
              top: stageHeight * 0.08,
              width: stageWidth * 0.8,
              height: stageWidth * 0.8,
              borderRadius: 999,
              backgroundColor: HERO.sageSoft,
              opacity: glowOpacity,
            }}
          />
          <View
            pointerEvents="none"
            style={{
              position: 'absolute',
              right: stageWidth * 0.02,
              bottom: stageHeight * 0.1,
              width: stageWidth * 0.38,
              height: stageWidth * 0.38,
              borderRadius: 999,
              backgroundColor: HERO.peachSoft,
              opacity: 0.5,
            }}
          />

          {/* Orbital paths */}
          {!flat ? (
            <>
              <Animated.View
                pointerEvents="none"
                style={{
                  position: 'absolute',
                  left: (stageWidth - ringWidth) / 2,
                  top: ringTop,
                  width: ringWidth,
                  height: ringHeight,
                  borderRadius: 999,
                  borderWidth: 1,
                  borderColor: 'rgba(242,237,226,0.1)',
                  borderTopColor: 'rgba(217,149,127,0.55)',
                  borderRightColor: 'transparent',
                  transform: [{ perspective: 900 }, { rotateX: '72deg' }, { rotateZ: orbitDeg }],
                }}
              >
                <View
                  style={{
                    position: 'absolute',
                    top: -3,
                    left: '50%',
                    width: 6,
                    height: 6,
                    marginLeft: -3,
                    borderRadius: 999,
                    backgroundColor: HERO.peach,
                    shadowColor: HERO.peach,
                    shadowOpacity: 0.9,
                    shadowRadius: 8,
                    shadowOffset: { width: 0, height: 0 },
                  }}
                />
              </Animated.View>
              <Animated.View
                pointerEvents="none"
                style={{
                  position: 'absolute',
                  left: (stageWidth - ringWidth * 1.14) / 2,
                  top: ringTop - ringHeight * 0.1,
                  width: ringWidth * 1.14,
                  height: ringHeight * 1.18,
                  borderRadius: 999,
                  borderWidth: 1,
                  borderColor: 'rgba(242,237,226,0.08)',
                  borderBottomColor: 'rgba(168,185,155,0.42)',
                  borderLeftColor: 'transparent',
                  opacity: 0.8,
                  transform: [{ perspective: 900 }, { rotateX: '68deg' }, { rotateZ: reverseOrbitDeg }],
                }}
              >
                <View
                  style={{
                    position: 'absolute',
                    bottom: -2,
                    left: '50%',
                    width: 4,
                    height: 4,
                    marginLeft: -2,
                    borderRadius: 999,
                    backgroundColor: HERO.sage,
                  }}
                />
              </Animated.View>
            </>
          ) : null}

          {/* Floating photographic cards */}
          <FloatingPhotoCard
            source={HERO_IMAGES.lake}
            label="Mountain lake photograph"
            width={cardWidth}
            height={cardHeight}
            left={0}
            top={Math.round(stageHeight * (compact ? 0.29 : 0.27))}
            rotate="-8deg"
            direction={1}
            delay={0}
            depth={0.55}
            motion={motion}
            pointer={webPointer ? pointer : undefined}
          />
          <FloatingPhotoCard
            source={HERO_IMAGES.dog}
            label="Golden retriever photograph"
            width={cardWidth}
            height={cardHeight}
            right={0}
            top={Math.round(stageHeight * (compact ? 0.4 : 0.42))}
            rotate="7deg"
            direction={-1}
            delay={900}
            depth={0.85}
            motion={motion}
            pointer={webPointer ? pointer : undefined}
          />

          {/* Layered pedestal */}
          <Animated.View
            pointerEvents="none"
            style={{
              position: 'absolute',
              left: (stageWidth - pedestalWidth) / 2,
              top: pedestalTop,
              width: pedestalWidth,
              height: pedestalHeight,
              opacity: 1,
              alignItems: 'center',
            }}
          >
            <Animated.View
              style={{
                position: 'absolute',
                top: -6,
                width: pedestalWidth * 0.98,
                height: pedestalHeight * 0.55,
                borderRadius: 999,
                backgroundColor: HERO.sageSoft,
                opacity: pedestalGlow,
              }}
            />
            <View
              style={{
                position: 'absolute',
                bottom: 0,
                width: pedestalWidth,
                height: pedestalHeight * 0.46,
                borderRadius: 999,
                backgroundColor: HERO.bgDeep,
                borderWidth: 1,
                borderColor: 'rgba(242,237,226,0.16)',
                overflow: 'hidden',
              }}
            >
              <LinearGradient
                colors={['rgba(242,237,226,0.18)', 'rgba(28,24,20,0.7)']}
                start={{ x: 0.2, y: 0 }}
                end={{ x: 0.8, y: 1 }}
                style={StyleSheet.absoluteFill}
              />
            </View>
            <View
              style={{
                position: 'absolute',
                bottom: pedestalHeight * 0.3,
                width: pedestalWidth * 0.78,
                height: pedestalHeight * 0.34,
                borderRadius: 999,
                backgroundColor: HERO.surface,
                borderWidth: 1,
                borderColor: 'rgba(168,185,155,0.34)',
                overflow: 'hidden',
              }}
            >
              <LinearGradient
                colors={['rgba(168,185,155,0.24)', 'rgba(28,24,20,0.42)']}
                start={{ x: 0.2, y: 0 }}
                end={{ x: 0.8, y: 1 }}
                style={StyleSheet.absoluteFill}
              />
            </View>
            <View
              style={{
                position: 'absolute',
                bottom: pedestalHeight * 0.54,
                width: pedestalWidth * 0.9,
                height: 1.5,
                borderRadius: 999,
                backgroundColor: 'rgba(242,237,226,0.5)',
              }}
            />
            <View
              style={{
                position: 'absolute',
                top: -4,
                width: phoneWidth * 0.92,
                height: 16,
                borderRadius: 999,
                backgroundColor: HERO.shadow,
                opacity: 0.55,
              }}
            />
          </Animated.View>

          {/* Floating device */}
          <Animated.View
            style={{
              position: 'absolute',
              left: (stageWidth - phoneWidth) / 2,
              top: phoneTop,
              transform: [{ translateY: motion ? phoneLift : 0 }],
            }}
          >
            <Smartphone3D
              width={phoneWidth}
              scene={scene.id}
              ambient={motion ? ambient : undefined}
              pointer={webPointer ? pointer : undefined}
              idle={motion ? sway : undefined}
              contentFade={motion ? contentFade : undefined}
              flat={flat}
            />
          </Animated.View>

          {/* Floating social notifications */}
          <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { opacity: contentFade }]}>
            <FloatingSocialObjects
              scene={scene}
              stageWidth={stageWidth}
              stageHeight={stageHeight}
              pointer={webPointer ? pointer : undefined}
              ambient={ambient}
              motion={motion}
              compact={compact}
            />
          </Animated.View>
        </View>

        {/* Caption and feature pills stay attached to the pedestal */}
        <View style={{ alignItems: 'center', marginTop: compact ? 12 : 16, paddingHorizontal: 6 }}>
          <Text
            style={{
              color: HERO.sage,
              fontSize: 9.5,
              fontWeight: '700',
              letterSpacing: 1.6,
              textTransform: 'uppercase',
            }}
          >
            {scene.kicker}
          </Text>
          <Text
            style={{
              color: HERO.cream,
              fontFamily: 'BricolageGrotesque_800ExtraBold',
              fontWeight: '800',
              fontSize: compact ? 19 : 23,
              letterSpacing: -0.5,
              marginTop: 5,
              textAlign: 'center',
            }}
          >
            {scene.title}
          </Text>
          <Text
            style={{
              color: HERO.creamSoft,
              fontSize: compact ? 12 : 13,
              marginTop: 4,
              textAlign: 'center',
              maxWidth: 360,
            }}
          >
            {scene.description}
          </Text>
          <View style={{ marginTop: compact ? 11 : 13, width: '100%' }}>
            <SceneSelector
              scenes={HERO_SCENES}
              activeIndex={sceneIndex}
              onSelect={selectScene}
              compact={compact}
            />
          </View>
        </View>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  stage: {
    overflow: 'visible',
  },
});
