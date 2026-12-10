import { useState } from 'react';
import { DateTimePickerAndroid, default as DateTimePicker } from '@react-native-community/datetimepicker';
import { Modal, Platform, Pressable, Text, View } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import { dateFromInputValue, dateToInputValue } from '../lib/signup-validation';
import { useTheme } from '../theme/theme';

type Props = {
  value: string;
  onChange: (value: string) => void;
  error?: string | null;
  disabled?: boolean;
};

export default function DateOfBirthField({ value, onChange, error, disabled = false }: Props) {
  const { colors, type, radii } = useTheme();
  const [iosOpen, setIosOpen] = useState(false);
  const [iosDate, setIosDate] = useState(() => dateFromInputValue(value) ?? new Date());
  const selectedDate = dateFromInputValue(value) ?? new Date();
  const maximumDate = new Date();

  const openPicker = () => {
    if (Platform.OS === 'android') {
      DateTimePickerAndroid.open({
        value: selectedDate,
        mode: 'date',
        display: 'calendar',
        maximumDate,
        onChange: (event, date) => {
          if (event.type === 'set' && date) onChange(dateToInputValue(date));
        },
      });
      return;
    }

    setIosDate(selectedDate);
    setIosOpen(true);
  };

  return (
    <View style={{ gap: 6 }}>
      <Text style={[type.smallMedium, { color: colors.inkSoft }]}>Date of birth</Text>
      <Pressable
        onPress={openPicker}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityLabel={`Date of birth${value ? `, ${value}` : ''}`}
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
        <Text style={[type.body, { color: value ? colors.ink : colors.mutedLight, flex: 1 }]}>
          {value || 'Select your date of birth'}
        </Text>
        <Feather name="chevron-down" size={16} color={colors.muted} />
      </Pressable>
      {error ? (
        <View accessibilityLiveRegion="polite" style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 5 }}>
          <Feather name="alert-circle" size={13} color={colors.danger} style={{ marginTop: 3 }} />
          <Text style={[type.small, { color: colors.danger, flex: 1 }]}>{error}</Text>
        </View>
      ) : null}

      {Platform.OS === 'ios' ? (
        <Modal
          visible={iosOpen}
          transparent
          animationType="fade"
          onRequestClose={() => setIosOpen(false)}
        >
          <View style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.35)' }}>
            <View style={{ backgroundColor: colors.surface, borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 18 }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <Pressable onPress={() => setIosOpen(false)} accessibilityRole="button">
                  <Text style={[type.smallMedium, { color: colors.muted }]}>Cancel</Text>
                </Pressable>
                <Text style={[type.smallMedium, { color: colors.ink }]}>Date of birth</Text>
                <Pressable
                  onPress={() => {
                    onChange(dateToInputValue(iosDate));
                    setIosOpen(false);
                  }}
                  accessibilityRole="button"
                >
                  <Text style={[type.smallMedium, { color: colors.accent }]}>Done</Text>
                </Pressable>
              </View>
              <DateTimePicker
                value={iosDate}
                mode="date"
                display="spinner"
                maximumDate={maximumDate}
                onChange={(_, date) => {
                  if (date) setIosDate(date);
                }}
              />
            </View>
          </View>
        </Modal>
      ) : null}
    </View>
  );
}
