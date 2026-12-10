import { Text, View } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import { dateToInputValue } from '../lib/signup-validation';
import { useTheme } from '../theme/theme';

type Props = {
  value: string;
  onChange: (value: string) => void;
  error?: string | null;
  disabled?: boolean;
};

export default function DateOfBirthField({ value, onChange, error, disabled = false }: Props) {
  const { colors, type, radii } = useTheme();
  return (
    <View style={{ gap: 6 }}>
      <Text style={[type.smallMedium, { color: colors.inkSoft }]}>Date of birth</Text>
      <View
        style={{
          minHeight: 48,
          borderRadius: radii.input,
          borderWidth: 1,
          borderColor: error ? colors.danger : colors.inputBorder,
          backgroundColor: colors.input,
          paddingHorizontal: 14,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 10,
          opacity: disabled ? 0.6 : 1,
        }}
      >
        <Feather name="calendar" size={17} color={colors.muted} />
        <input
          aria-label="Date of birth"
          type="date"
          value={value}
          max={dateToInputValue(new Date())}
          disabled={disabled}
          onChange={(event) => onChange(event.currentTarget.value)}
          style={{
            flex: 1,
            minWidth: 0,
            minHeight: 46,
            border: 0,
            outline: 'none',
            color: colors.ink,
            background: 'transparent',
            fontFamily: type.body.fontFamily,
            fontSize: type.body.fontSize,
          }}
        />
      </View>
      {error ? (
        <View accessibilityLiveRegion="polite" style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 5 }}>
          <Feather name="alert-circle" size={13} color={colors.danger} style={{ marginTop: 3 }} />
          <Text style={[type.small, { color: colors.danger, flex: 1 }]}>{error}</Text>
        </View>
      ) : null}
    </View>
  );
}
