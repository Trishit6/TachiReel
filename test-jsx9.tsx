import React from 'react';
import { Pressable, View, Text } from 'react-native';

interface Props {
  colors: { backgroundAlt: string; inkSoft: string };
}

export default function Test({ colors }: Props) {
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
        <Text>Test 1</Text>
      </Pressable>
      <Pressable
        style={({ pressed }) => ({
          paddingHorizontal: 13,
          paddingVertical: 8,
          borderRadius: 10,
          backgroundColor: pressed ? colors.backgroundAlt : 'transparent',
        })}
      >
        <Text>Test 2</Text>
      </Pressable>
      <Pressable
        style={({ pressed }) => ({
          width: 40,
          height: 40,
          borderRadius: 12,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: pressed ? colors.backgroundAlt : 'transparent',
        })}
      >
        <Text>Test 3</Text>
      </Pressable>
    </View>
  );
}