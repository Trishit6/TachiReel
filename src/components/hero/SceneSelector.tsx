import { useEffect, useRef } from 'react';
import { Platform, Pressable, Text, View, type ViewInstance } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import { useTheme } from '../../theme/theme';
import type { HeroSceneConfig } from './heroScenes';

type SceneSelectorProps = {
  scenes: HeroSceneConfig[];
  activeIndex: number;
  onSelect: (index: number) => void;
  onPrev: () => void;
  onNext: () => void;
  autoEnabled: boolean;
  autoAvailable: boolean;
  onToggleAuto: () => void;
  compact: boolean;
};

export function SceneSelector({
  scenes,
  activeIndex,
  onSelect,
  onPrev,
  onNext,
  autoEnabled,
  autoAvailable,
  onToggleAuto,
  compact,
}: SceneSelectorProps) {
  const { colors, type, radii } = useTheme();
  const containerRef = useRef<ViewInstance | null>(null);

  // Arrow-key navigation between scene tabs (web keyboard accessibility).
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const node = containerRef.current as unknown as HTMLElement | null;
    if (!node || typeof node.addEventListener !== 'function') return;

    const handleKey = (event: KeyboardEvent) => {
      if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
      event.preventDefault();
      const delta = event.key === 'ArrowRight' ? 1 : -1;
      const next = (activeIndex + delta + scenes.length) % scenes.length;
      onSelect(next);
      const buttons = node.querySelectorAll<HTMLElement>('[data-testid^="hero-scene-"]');
      buttons[next]?.focus();
    };

    node.addEventListener('keydown', handleKey);
    return () => node.removeEventListener('keydown', handleKey);
  }, [activeIndex, onSelect, scenes.length]);

  return (
    <View ref={containerRef as never} style={{ width: '100%', alignItems: 'center', gap: compact ? 10 : 12 }}>
      <View
        accessibilityLabel="Choose a hero scene"
        style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: compact ? 6 : 8 }}
      >
        {scenes.map((scene, index) => {
          const active = index === activeIndex;
          return (
            <Pressable
              key={scene.id}
              testID={`hero-scene-${scene.id}`}
              onPress={() => {
                onSelect(index);
                if (Platform.OS === 'web') {
                  const node = containerRef.current as unknown as HTMLElement | null;
                  node?.querySelectorAll<HTMLElement>('[data-testid^="hero-scene-"]')[index]?.focus();
                }
              }}
              accessibilityRole="button"
              accessibilityLabel={`Show ${scene.label} scene`}
              accessibilityState={{ selected: active }}
              style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                gap: 6,
                paddingHorizontal: compact ? 9 : 11,
                paddingVertical: compact ? 6 : 7,
                minHeight: compact ? 36 : 38,
                borderRadius: radii.pill,
                borderWidth: 1,
                borderColor: active ? colors.accent : colors.line,
                backgroundColor: active ? colors.accentSoft : colors.surface,
                opacity: pressed ? 0.75 : 1,
              })}
            >
              <Feather name={scene.icon} size={compact ? 11 : 12} color={active ? colors.accent : colors.muted} />
              <Text style={[type.tiny, { color: active ? colors.ink : colors.inkSoft, fontSize: compact ? 8.5 : 9.5 }]}>
                {scene.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <ControlButton label="Previous scene" icon="chevron-left" onPress={onPrev} />
        <Text style={[type.tiny, { color: colors.muted, letterSpacing: 1, fontSize: 9 }]}>
          {String(activeIndex + 1).padStart(2, '0')} / {String(scenes.length).padStart(2, '0')}
        </Text>
        <ControlButton label="Next scene" icon="chevron-right" onPress={onNext} />

        <View style={{ width: 1, height: 14, backgroundColor: colors.line, marginHorizontal: 3 }} />

        <Pressable
          onPress={onToggleAuto}
          disabled={!autoAvailable}
          accessibilityRole="switch"
          accessibilityLabel="Auto-rotate hero scenes"
          accessibilityState={{ checked: autoEnabled, disabled: !autoAvailable }}
          style={({ pressed }) => ({
            flexDirection: 'row',
            alignItems: 'center',
            gap: 5,
            minHeight: 32,
            paddingHorizontal: 9,
            borderRadius: radii.pill,
            borderWidth: 1,
            borderColor: autoEnabled ? colors.accent : colors.line,
            backgroundColor: autoEnabled ? colors.accentSoft : 'transparent',
            opacity: autoAvailable ? (pressed ? 0.7 : 1) : 0.45,
          })}
        >
          <Feather name={autoEnabled ? 'pause' : 'play'} size={9} color={autoEnabled ? colors.accent : colors.muted} />
          <Text style={[type.tiny, { color: autoEnabled ? colors.ink : colors.muted, fontSize: 9 }]}>Auto</Text>
        </Pressable>
      </View>
    </View>
  );
}

function ControlButton({ label, icon, onPress }: { label: string; icon: 'chevron-left' | 'chevron-right'; onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => ({
        width: 32,
        height: 32,
        borderRadius: 999,
        alignItems: 'center',
        justifyContent: 'center',
        borderWidth: 1,
        borderColor: colors.line,
        backgroundColor: colors.surface,
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <Feather name={icon} size={13} color={colors.inkSoft} />
    </Pressable>
  );
}
