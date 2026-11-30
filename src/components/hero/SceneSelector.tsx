import { Platform, Pressable, Text, View } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import { HERO } from './heroTheme';
import type { HeroSceneConfig } from './heroScenes';

type SceneSelectorProps = {
  scenes: HeroSceneConfig[];
  activeIndex: number;
  onSelect: (index: number) => void;
  compact: boolean;
};

/**
 * The four compact feature pills under the caption double as scene tabs.
 * The active pill uses the sage highlight; the rest are dark surfaces.
 */
export function SceneSelector({ scenes, activeIndex, onSelect, compact }: SceneSelectorProps) {
  return (
    <View
      style={{
        flexDirection: 'row',
        flexWrap: 'wrap',
        justifyContent: 'center',
        gap: compact ? 6 : 8,
      }}
    >
      {scenes.map((scene, index) => {
        const active = index === activeIndex;
        return (
          <Pressable
            key={scene.id}
            testID={`hero-feature-${scene.id}`}
            onPress={() => onSelect(index)}
            accessibilityRole="button"
            accessibilityLabel={`Show ${scene.label} scene`}
            accessibilityState={{ selected: active }}
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              gap: 6,
              paddingHorizontal: compact ? 10 : 12,
              paddingVertical: compact ? 6 : 7,
              minHeight: compact ? 32 : 34,
              borderRadius: 999,
              borderWidth: 1,
              borderColor: active ? HERO.sage : HERO.line,
              backgroundColor: active ? HERO.sage : 'rgba(242,237,226,0.05)',
              opacity: pressed ? 0.78 : 1,
              ...(Platform.OS === 'web'
                ? {
                    transitionProperty: 'background-color, border-color, opacity',
                    transitionDuration: '160ms',
                    transitionTimingFunction: 'cubic-bezier(0.22, 1, 0.36, 1)',
                  }
                : null),
            })}
          >
            <Feather name={scene.icon} size={compact ? 10 : 11} color={active ? HERO.ink : HERO.creamSoft} />
            <Text
              style={{
                color: active ? HERO.ink : HERO.creamSoft,
                fontSize: compact ? 10 : 11,
                fontWeight: '700',
                letterSpacing: 0.2,
              }}
            >
              {scene.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

