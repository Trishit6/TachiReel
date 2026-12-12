import { useEffect, useRef, useState } from "react";
import { Animated, Platform, Text, View } from "react-native";
import { useTheme } from "../../theme/theme";
import type { CallView } from "../../types/call";

/**
 * Call status line. The green dot and "Connected" only appear when the peer
 * connection really reported connected; before that the label says what the
 * call is doing, and a dropped connection reads "Reconnecting…".
 */
export function CallStatus({
  call,
  connected,
}: {
  call: CallView;
  connected: boolean;
}) {
  const { colors, type, reduceMotion } = useTheme();
  const wasConnected = useRef(false);
  const [dropped, setDropped] = useState(false);
  const [pulse] = useState(() => new Animated.Value(1));

  useEffect(() => {
    if (connected) {
      wasConnected.current = true;
      const timer = setTimeout(() => setDropped(false), 0);
      return () => clearTimeout(timer);
    }
    if (!wasConnected.current) return;
    const timer = setTimeout(() => setDropped(true), 0);
    return () => clearTimeout(timer);
  }, [connected]);

  useEffect(() => {
    if (!connected || reduceMotion) {
      pulse.setValue(1);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 0.35, duration: 750, useNativeDriver: Platform.OS !== "web" }),
        Animated.timing(pulse, { toValue: 1, duration: 750, useNativeDriver: Platform.OS !== "web" }),
      ]),
    );
    loop.start();
    return () => {
      loop.stop();
      pulse.setValue(1);
    };
  }, [connected, pulse, reduceMotion]);

  const label = call.status === "ringing"
    ? call.isCaller ? "Calling…" : "Incoming call"
    : connected
      ? "Connected"
      : dropped
        ? "Reconnecting…"
        : "Connecting…";

  return (
    <View
      accessibilityRole="text"
      accessibilityLiveRegion="polite"
      style={{ flexDirection: "row", alignItems: "center", gap: 6, justifyContent: "center" }}
    >
      {connected ? (
        <Animated.View
          accessibilityElementsHidden
          importantForAccessibility="no"
          style={{
            width: 7,
            height: 7,
            borderRadius: 4,
            backgroundColor: colors.success,
            opacity: pulse,
          }}
        />
      ) : null}
      <Text style={[type.small, { color: connected ? colors.success : colors.muted, textAlign: "center" }]}>
        {label}
      </Text>
    </View>
  );
}
