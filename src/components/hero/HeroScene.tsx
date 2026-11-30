import { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, AppState, Easing, Platform, StyleSheet, Text, View, useWindowDimensions, type ViewInstance } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useTheme } from '../../theme/theme';
import { FloatingSocialObjects } from './FloatingSocialObjects';
import { HERO_SCENES } from './heroScenes';
import { SceneSelector } from './SceneSelector';
import { Smartphone3D } from './Smartphone3D';

const AUTO_ROTATE_MS = 7000;
const IDLE_RESUME_MS = 3600;
const DRIVER = Platform.OS !== 'web';

export function HeroScene() {
  const { colors, type, reduceMotion } = useTheme();
  const { width } = useWindowDimensions();

  const compact = width < 960;
  const stageWidth = compact ? Math.max(272, Math.min(width - 56, 360)) : 440;
  const phoneWidth = compact ? Math.round(Math.max(168, Math.min(196, stageWidth * 0.56))) : 208;
  const phoneHeight = Math.round(phoneWidth * 1.96);
  const stageHeight = compact ? phoneHeight + 44 : phoneHeight + 62;
  const motion = !reduceMotion;

  const [sceneIndex, setSceneIndex] = useState(0);
  const [autoEnabled, setAutoEnabled] = useState(true);
  const [inView, setInView] = useState(true);
  const [pageVisible, setPageVisible] = useState(true);

  const stageRef = useRef<ViewInstance | null>(null);
  const sceneIndexRef = useRef(0);
  const interactingRef = useRef(false);
  const idleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [entrance] = useState(() => new Animated.Value(0));
  const [contentFade] = useState(() => new Animated.Value(1));
  const [phoneFloat] = useState(() => new Animated.Value(0));
  const [orbit] = useState(() => new Animated.Value(0));
  const [ambient] = useState(() => new Animated.Value(0));
  const [sway] = useState(() => new Animated.Value(0));
  const [pointer] = useState(() => new Animated.ValueXY({ x: 0, y: 0 }));

  const scene = HERO_SCENES[sceneIndex];
  // Static fallback when the platform has no CSS 3D transforms. This hero uses
  // transforms rather than WebGL, so it never depends on a GPU context.
  const supports3D =
    Platform.OS !== 'web' ||
    (typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('transform', 'perspective(1px) rotateY(1deg)'));
  const flat = !motion || !supports3D;
  const webPointer = Platform.OS === 'web' && motion;

  // Entrance animation.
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

  // Continuous ambient loops; paused off-screen and in reduced motion.
  useEffect(() => {
    if (!motion || !inView) {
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
          Animated.timing(value, { toValue: 1, duration, easing: Easing.inOut(Easing.sin), useNativeDriver: DRIVER }),
          Animated.timing(value, { toValue: 0, duration, easing: Easing.inOut(Easing.sin), useNativeDriver: DRIVER }),
        ]),
      );

    const floatAnim = breathe(phoneFloat, 3800);
    const ambientAnim = breathe(ambient, 4600);
    // Slow automatic yaw so touch devices still see the device turn in space.
    const swayAnim = breathe(sway, 6400);
    const orbitAnim = Animated.loop(
      Animated.timing(orbit, { toValue: 1, duration: 32000, easing: Easing.linear, useNativeDriver: DRIVER }),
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
  }, [ambient, inView, motion, orbit, phoneFloat, sway]);

  const markInteraction = useCallback(() => {
    interactingRef.current = true;
    if (idleTimer.current) clearTimeout(idleTimer.current);
    idleTimer.current = setTimeout(() => {
      interactingRef.current = false;
    }, IDLE_RESUME_MS);
  }, []);

  const selectScene = useCallback(
    (next: number, manual = true) => {
      const total = HERO_SCENES.length;
      const target = ((next % total) + total) % total;
      if (manual) setAutoEnabled(false);
      if (target === sceneIndexRef.current) return;

      if (manual) markInteraction();

      if (!motion) {
        sceneIndexRef.current = target;
        setSceneIndex(target);
        return;
      }

      contentFade.stopAnimation();
      Animated.timing(contentFade, { toValue: 0, duration: 130, useNativeDriver: DRIVER }).start(() => {
        sceneIndexRef.current = target;
        setSceneIndex(target);
        Animated.timing(contentFade, {
          toValue: 1,
          duration: 340,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: DRIVER,
        }).start();
      });
    },
    [contentFade, markInteraction, motion],
  );

  // Optional automatic scene rotation.
  useEffect(() => {
    if (!motion || !autoEnabled || !inView || !pageVisible) return;
    const id = setInterval(() => {
      if (interactingRef.current) return;
      selectScene(sceneIndexRef.current + 1, false);
    }, AUTO_ROTATE_MS);
    return () => clearInterval(id);
  }, [autoEnabled, inView, motion, pageVisible, selectScene]);

  // Pause automatic rotation when the tab/app is not visible.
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

  // Stop rendering work when the hero scrolls out of view.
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

  // Pointer parallax (mouse only; touch input keeps the composition still).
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
      markInteraction();
      moveTo(x, y);
    };

    const handleLeave = () => {
      interactingRef.current = false;
      moveTo(0, 0);
    };

    node.addEventListener('pointermove', handleMove);
    node.addEventListener('pointerleave', handleLeave);
    return () => {
      node.removeEventListener('pointermove', handleMove);
      node.removeEventListener('pointerleave', handleLeave);
    };
  }, [markInteraction, pointer, webPointer]);

  useEffect(() => () => {
    if (idleTimer.current) clearTimeout(idleTimer.current);
  }, []);

  const phoneLift = phoneFloat.interpolate({ inputRange: [0, 1], outputRange: [0, -10] });
  const orbitDeg = orbit.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] });
  const reverseOrbitDeg = orbit.interpolate({ inputRange: [0, 1], outputRange: ['360deg', '0deg'] });
  const glowOpacity = ambient.interpolate({ inputRange: [0, 1], outputRange: [0.26, 0.46] });
  const contactScaleX = phoneFloat.interpolate({ inputRange: [0, 1], outputRange: [1, 0.92] });
  const contactOpacity = phoneFloat.interpolate({ inputRange: [0, 1], outputRange: [0.34, 0.2] });
  const ringWidth = Math.round(phoneWidth * 1.62);
  const ringHeight = Math.round(phoneHeight * 0.6);
  const pedestalWidth = Math.round(phoneWidth * 1.92);
  const pedestalTop = (stageHeight + phoneHeight) / 2 - 52;

  return (
    <View style={{ width: stageWidth, alignSelf: 'center', alignItems: 'center' }}>
      <Animated.View
        style={{
          width: stageWidth,
          opacity: entrance,
          transform: [
            { translateY: entrance.interpolate({ inputRange: [0, 1], outputRange: [20, 0] }) },
            { scale: entrance.interpolate({ inputRange: [0, 1], outputRange: [0.965, 1] }) },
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
          accessibilityElementsHidden={false}
        >
          {/* Soft ambient lighting */}
          {!flat ? (
            <>
              <Animated.View
                pointerEvents="none"
                style={{
                  position: 'absolute',
                  left: stageWidth * 0.12,
                  top: stageHeight * 0.14,
                  width: stageWidth * 0.78,
                  height: stageWidth * 0.78,
                  borderRadius: 999,
                  overflow: 'hidden',
                  opacity: glowOpacity,
                }}
              >
                <LinearGradient
                  colors={[colors.accentSoft, 'rgba(0,0,0,0)']}
                  start={{ x: 0.25, y: 0.2 }}
                  end={{ x: 0.9, y: 0.95 }}
                  style={StyleSheet.absoluteFill}
                />
              </Animated.View>
              <Animated.View
                pointerEvents="none"
                style={{
                  position: 'absolute',
                  right: stageWidth * 0.02,
                  bottom: stageHeight * 0.12,
                  width: stageWidth * 0.36,
                  height: stageWidth * 0.36,
                  borderRadius: 999,
                  overflow: 'hidden',
                  opacity: ambient.interpolate({ inputRange: [0, 1], outputRange: [0.24, 0.4] }),
                }}
              >
                <LinearGradient
                  colors={[colors.secondaryAccentSoft, 'rgba(0,0,0,0)']}
                  start={{ x: 0.2, y: 0.2 }}
                  end={{ x: 1, y: 1 }}
                  style={StyleSheet.absoluteFill}
                />
              </Animated.View>

              {/* Orbital paths */}
              <Animated.View
                pointerEvents="none"
                style={{
                  position: 'absolute',
                  left: (stageWidth - ringWidth) / 2,
                  top: (stageHeight - ringHeight) / 2,
                  width: ringWidth,
                  height: ringHeight,
                  borderRadius: 999,
                  borderWidth: 1,
                  borderColor: colors.line,
                  borderTopColor: colors.secondaryAccent,
                  borderLeftColor: 'transparent',
                  opacity: 0.65,
                  transform: [{ perspective: 900 }, { rotateX: '70deg' }, { rotateZ: orbitDeg }],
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
                    backgroundColor: colors.secondaryAccent,
                    opacity: 0.8,
                  }}
                />
              </Animated.View>
              <Animated.View
                pointerEvents="none"
                style={{
                  position: 'absolute',
                  left: (stageWidth - ringWidth * 1.22) / 2,
                  top: (stageHeight - ringHeight * 1.24) / 2,
                  width: ringWidth * 1.22,
                  height: ringHeight * 1.24,
                  borderRadius: 999,
                  borderWidth: 1,
                  borderColor: colors.line,
                  borderBottomColor: colors.accent,
                  borderRightColor: 'transparent',
                  opacity: 0.4,
                  transform: [{ perspective: 900 }, { rotateX: '66deg' }, { rotateZ: reverseOrbitDeg }],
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
                    backgroundColor: colors.accent,
                    opacity: 0.75,
                  }}
                />
              </Animated.View>
            </>
          ) : null}

          {/* Layered pedestal */}
          {!flat ? (
            <View
              pointerEvents="none"
              style={{ position: 'absolute', left: (stageWidth - pedestalWidth) / 2, top: pedestalTop, width: pedestalWidth, height: 92, alignItems: 'center', justifyContent: 'flex-end' }}
            >
              <Animated.View
                style={{
                  position: 'absolute',
                  bottom: 0,
                  width: pedestalWidth * 0.94,
                  height: 24,
                  borderRadius: 999,
                  backgroundColor: '#0C0D0B',
                  opacity: contactOpacity,
                  transform: [{ scaleX: contactScaleX }],
                }}
              />
              <View
                style={{
                  width: pedestalWidth * 0.9,
                  height: 52,
                  borderRadius: 999,
                  backgroundColor: colors.surfaceDeep,
                  borderWidth: 1,
                  borderColor: colors.line,
                  marginBottom: 6,
                  overflow: 'hidden',
                }}
              >
                <LinearGradient
                  colors={['rgba(242,237,226,0.10)', 'rgba(0,0,0,0.16)']}
                  start={{ x: 0.2, y: 0 }}
                  end={{ x: 0.8, y: 1 }}
                  style={StyleSheet.absoluteFill}
                />
              </View>
              <View
                style={{
                  position: 'absolute',
                  bottom: 20,
                  width: pedestalWidth * 0.72,
                  height: 36,
                  borderRadius: 999,
                  backgroundColor: colors.accentSoft,
                  borderWidth: 1,
                  borderColor: colors.line,
                  opacity: 0.9,
                }}
              />
              <View
                style={{
                  position: 'absolute',
                  bottom: 28,
                  width: pedestalWidth * 0.46,
                  height: 18,
                  borderRadius: 999,
                  borderWidth: 1,
                  borderColor: 'rgba(242,237,226,0.28)',
                  backgroundColor: 'rgba(242,237,226,0.06)',
                }}
              />
            </View>
          ) : null}

          {/* Floating 3D phone */}
          <Animated.View
            style={{
              position: 'absolute',
              left: (stageWidth - phoneWidth) / 2,
              top: (stageHeight - phoneHeight) / 2,
              transform: [
                { translateY: motion ? phoneLift : 0 },
                {
                  translateX: pointer.x.interpolate({
                    inputRange: [-1, 1],
                    outputRange: motion ? [5, -5] : [0, 0],
                  }),
                },
              ],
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

          {/* Floating social objects */}
          {!flat ? (
            <Animated.View pointerEvents="box-none" style={[StyleSheet.absoluteFill, { opacity: contentFade }]}>
              <FloatingSocialObjects
                floats={scene.floats}
                stageWidth={stageWidth}
                stageHeight={stageHeight}
                pointer={webPointer ? pointer : undefined}
                ambient={ambient}
                compact={compact}
              />
            </Animated.View>
          ) : null}
        </View>

        {/* Scene caption */}
        <Animated.View style={{ alignItems: 'center', marginTop: compact ? 4 : 8, opacity: contentFade }}>
          <Text style={[type.tiny, { color: colors.accent, letterSpacing: 1.1, textTransform: 'uppercase'}]}>{scene.kicker}</Text>
          <Text style={[type.h3, { color: colors.ink, marginTop: 4, textAlign: 'center'}]}>{scene.title}</Text>
          <Text style={[type.small, { color: colors.muted, marginTop: 3, textAlign: 'center', maxWidth: 330}]}>{scene.description}</Text>
        </Animated.View>
      </Animated.View>

      <View style={{ marginTop: compact ? 10 : 14, width: '100%', alignItems: 'center' }}>
        <SceneSelector
          scenes={HERO_SCENES}
          activeIndex={sceneIndex}
          onSelect={(index) => selectScene(index, true)}
          onPrev={() => selectScene(sceneIndexRef.current - 1, true)}
          onNext={() => selectScene(sceneIndexRef.current + 1, true)}
          autoEnabled={autoEnabled && motion}
          autoAvailable={motion}
          onToggleAuto={() => setAutoEnabled((value) => !value)}
          compact={compact}
        />
        {motion && Platform.OS === 'web' ? (
          <Text style={[type.tiny, { color: colors.mutedLight, fontSize: 9, marginTop: 8, letterSpacing: 0.4 }]}>
            Move your cursor across the scene · arrow keys change scenes
          </Text>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  stage: {
    overflow: 'visible',
  },
});
