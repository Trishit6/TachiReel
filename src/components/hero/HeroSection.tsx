import { router } from 'expo-router';
import { Text, View } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import { ClayButton } from '../ui';
import { SemanticHeading } from '../SemanticHeading';
import { useTheme } from '../../theme/theme';
import { HeroScene } from './HeroScene';

type HeroSectionProps = {
  wide: boolean;
};

/**
 * Landing-page hero: existing brand copy and CTAs on the left, the
 * interactive 3D hero on the right (or underneath on narrow screens).
 */
export function HeroSection({ wide }: HeroSectionProps) {
  const { colors, type, radii } = useTheme();

  return (
    <View
      style={{
        flexDirection: wide ? 'row' : 'column',
        alignItems: 'center',
        gap: wide ? 48 : 20,
        paddingTop: wide ? 44 : 24,
        paddingBottom: wide ? 64 : 48,
      }}
    >
      <View style={{ flex: 1, maxWidth: 580 }}>
        <View
          style={{
            alignSelf: 'flex-start',
            flexDirection: 'row',
            alignItems: 'center',
            gap: 7,
            backgroundColor: colors.accentSoft,
            borderRadius: radii.pill,
            paddingHorizontal: 12,
            paddingVertical: 7,
            marginBottom: 18,
          }}
        >
          <Feather name="star" size={12} color={colors.accent} />
          <Text style={[type.tiny, { color: colors.accent, fontSize: 9 }]}>Your little corner of the internet</Text>
        </View>
        <SemanticHeading style={[wide ? type.display : type.displaySm, { color: colors.ink }]}>Welcome to TachiReel</SemanticHeading>
        <Text style={[type.h2, { color: colors.accent, marginTop: 10 }]}>Capture. Share. Explore.</Text>
        <Text style={[type.body, { color: colors.muted, fontSize: 16, marginTop: 16, maxWidth: 480 }]}>
          A gentle social space for the photos, people, and small moments that make your world feel like yours.
        </Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 24, flexWrap: 'wrap' }}>
          <ClayButton label="Create your corner" size="lg" iconRight="arrow-right" onPress={() => router.push('/auth')} />
          <ClayButton label="I already have an account" size="lg" variant="secondary" onPress={() => router.push('/auth')} />
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 18, marginTop: 28, flexWrap: 'wrap' }}>
          {[
            { icon: 'lock' as const, label: 'Private by default' },
            { icon: 'smile' as const, label: 'No pressure' },
            { icon: 'zap' as const, label: 'Fast and focused' },
          ].map((item) => (
            <View key={item.label} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Feather name={item.icon} size={13} color={colors.success} />
              <Text style={[type.small, { color: colors.muted }]}>{item.label}</Text>
            </View>
          ))}
        </View>
      </View>

      <View style={{ width: wide ? 440 : '100%', maxWidth: 440, alignItems: 'center' }}>
        <HeroScene />
      </View>
    </View>
  );
}
