import { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, AppState, Easing, Platform, StyleSheet, Text, View, useWindowDimensions, type ViewInstance } from 'react-native';
import { brand } from '../../theme/brand';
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
  const stageWidth = compact ? Math.max(276, Math.min(width - 64, 380)) : 440;
  const phoneWidth = compact ? 176 : 214;
  const phoneHeight = Math.round(phoneWidth * 1.98);
  const stageHeight = compact ? Math.max(354, phoneHeight + 56) : Math.max(500, phoneHeight + 76);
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
  const [pointer] = useState(() => new Animated.ValueXY({ x: 0, y: 0 }));

  const scene = HERO_SCENES[sceneIndex];
  // Static fallback when the platform has no CSS 3D transforms. This hero uses
  // transforms rather than WebGL, so it never depends on a GPU context.
  const supports3D =
    Platform.OS !== 'web' ||
    (typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('transform', 'perspective(1px) rotateY(1deg)'));
  const flat = !motion || !supports3D;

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
      phoneFloat.setValue(0);
      orbit.setValue(0);
      ambient.setValue(0);
      return;
    }

    const breathe = (value: Animated.Value, duration: number) =>
      Animated.loop(
        Animated.sequence([
          Animated.timing(value, { toValue: 1, duration, easing: Easing.inOut(Easing.sin), useNativeDriver: DRIVER }),
          Animated.timing(value, { toValue: 0, duration, easing: Easing.inOut(Easing.sin), useNativeDriver: DRIVER }),
        ]),
      );

    const floatAnim = breathe(phoneFloat, 3400);
    const ambientAnim = breathe(ambient, 4200);
    const orbitAnim = Animated.loop(
      Animated.timing(orbit, { toValue: 1, duration: 28000, easing: Easing.linear, useNativeDriver: DRIVER }),
    );

    floatAnim.start();
    ambientAnim.start();
    orbitAnim.start();

    return () => {
      floatAnim.stop();
      ambientAnim.stop();
      orbitAnim.stop();
    };
  }, [ambient, inView, motion, orbit, phoneFloat]);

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
    if (Platform.OS !== 'web' || !motion) return;
    const node = stageRef.current as unknown as HTMLElement | null;
    if (!node || typeof node.addEventListener !== 'function') return;

    const moveTo = (x: number, y: number) => {
      Animated.spring(pointer, {
        toValue: { x, y },
        speed: 16,
        bounciness: 0,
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
  }, [markInteraction, motion, pointer]);

  useEffect(() => () => {
    if (idleTimer.current) clearTimeout(idleTimer.current);
  }, []);

  const phoneLift = phoneFloat.interpolate({ inputRange: [0, 1], outputRange: [0, -12] });
  const orbitDeg = orbit.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] });
  const reverseOrbitDeg = orbit.interpolate({ inputRange: [0, 1], outputRange: ['360deg', '0deg'] });
  const glowOpacity = ambient.interpolate({ inputRange: [0, 1], outputRange: [0.3, 0.55] });
  const ringWidth = Math.round(phoneWidth * 1.6);
  const ringHeight = Math.round(phoneHeight * 0.62);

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
          style={[styles.stage, { width: stageWidth, height: stageHeight }]}
          accessibilityElementsHidden={false}
        >
          {/* Soft ambient lighting */}
          {!flat ? (
            <>
              <Animated.View
                pointerEvents="none"
                style={{
                  position: 'absolute',
                  left: stageWidth * 0.14,
                  top: stageHeight * 0.18,
                  width: stageWidth * 0.72,
                  height: stageWidth * 0.72,
                  borderRadius: 999,
                  backgroundColor: colors.accentSoft,
                  opacity: glowOpacity,
                }}
              />
              <Animated.View
                pointerEvents="none"
                style={{
                  position: 'absolute',
                  right: stageWidth * 0.06,
                  bottom: stageHeight * 0.14,
                  width: stageWidth * 0.3,
                  height: stageWidth * 0.3,
                  borderRadius: 999,
                  backgroundColor: colors.dangerSoft,
                  opacity: ambient.interpolate({ inputRange: [0, 1], outputRange: [0.28, 0.5] }),
                }}
              />

              {/* Orbiting rings */}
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
                  borderTopColor: brand.reelRed,
                  borderLeftColor: 'transparent',
                  opacity: 0.7,
                  transform: [{ rotateX: '72deg' }, { rotateZ: orbitDeg }],
                }}
              />
              <Animated.View
                pointerEvents="none"
                style={{
                  position: 'absolute',
                  left: (stageWidth - ringWidth * 1.22) / 2,
                  top: (stageHeight - ringHeight * 1.28) / 2,
                  width: ringWidth * 1.22,
                  height: ringHeight * 1.28,
                  borderRadius: 999,
                  borderWidth: 1,
                  borderColor: colors.line,
                  borderBottomColor: colors.accent,
                  borderRightColor: 'transparent',
                  opacity: 0.45,
                  transform: [{ rotateX: '68deg' }, { rotateZ: reverseOrbitDeg }],
                }}
              />
            </>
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
                    outputRange: motion ? [4, -4] : [0, 0],
                  }),
                },
              ],
            }}
          >
            <Smartphone3D
              width={phoneWidth}
              scene={scene.id}
              ambient={motion ? ambient : undefined}
              pointer={motion ? pointer : undefined}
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
                pointer={pointer}
                ambient={ambient}
                compact={compact}
              />
            </Animated.View>
          ) : null}
        </View>

        {/* Scene caption */}
        <Animated.View style={{ alignItems: 'center', marginTop: compact ? 4 : 8, opacity: contentFade }}>
          <Text style={[type.tiny, { color: colors.accent, letterSpacing: 1.1, textTransform: 'uppercase' }]}>{scene.kicker}</Text>
          <Text style={[type.h3, { color: colors.ink, marginTop: 5, textAlign: 'center' }]}>{scene.title}</Text>
          <Text style={[type.small, { color: colors.muted, marginTop: 3, textAlign: 'center', maxWidth: 330 }]}>{scene.description}</Text>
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
