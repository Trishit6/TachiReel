import React from 'react';
import { Pressable, View, Text } from 'react-native';

interface Props {
  colors: { backgroundAlt: string; inkSoft: string };
  type: { smallMedium: any };
}

export default function Test({ colors, type }: Props) {
  return (
    <View>
      <Pressable
        style={({ pressed }) => ({
          paddingHorizontal: 13,
          paddingVertical: 8,
          borderRadius: 10,
          backgroundColor: pressed ? colors.backgroundAlt : 'transparent',
        })}
      >
        <Text style={[type.smallMedium, { color: colors.inkSoft }]}>Test</Text>
      </Pressable>
    </View>
  );
}