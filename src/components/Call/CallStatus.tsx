import { Text } from "react-native";
import { useTheme } from "../../theme/theme";
import type { CallView } from "../../types/call";

export function CallStatus({
  call,
  connected,
}: {
  call: CallView;
  connected: boolean;
}) {
  const { colors, type } = useTheme();
  const label = call.status === "ringing"
    ? call.isCaller ? "Calling…" : "Incoming call"
    : connected ? "Connected" : "Connecting…";
  return (
    <Text accessibilityLiveRegion="polite" style={[type.small, { color: colors.muted, textAlign: "center" }]}>
      {label}
    </Text>
  );
}
