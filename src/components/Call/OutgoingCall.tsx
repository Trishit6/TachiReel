import { Text, View } from "react-native";
import { useTheme } from "../../theme/theme";
import { Avatar, PressableScale } from "../ui";
import type { CallView } from "../../types/call";
import Feather from "@expo/vector-icons/Feather";
import { CallStatus } from "./CallStatus";

export function OutgoingCall({
  call,
  error,
  onCancel,
}: {
  call: CallView;
  error: string | null;
  onCancel: () => Promise<void>;
}) {
  const { colors, type } = useTheme();
  return (
    <View
      accessibilityViewIsModal
      style={{
        position: "absolute",
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
        zIndex: 9998,
        alignItems: "center",
        justifyContent: "center",
        padding: 22,
        backgroundColor: "rgba(10,12,10,0.82)",
      }}
    >
      <View style={{
        width: "100%",
        maxWidth: 380,
        alignItems: "center",
        padding: 28,
        gap: 12,
        borderRadius: 24,
        borderWidth: 1,
        borderColor: colors.line,
        backgroundColor: colors.surface,
      }}>
        <Avatar uri={call.peer.avatarUrl} name={call.peer.displayName} size={86} />
        <Text style={[type.h2, { color: colors.ink, textAlign: "center" }]}>{call.peer.displayName}</Text>
        <Text style={[type.small, { color: colors.muted }]}>
          Outgoing {call.callType} call
        </Text>
        <CallStatus call={call} connected={false} />
        {error ? <Text style={[type.small, { color: colors.danger, textAlign: "center" }]}>{error}</Text> : null}
        <PressableScale
          onPress={() => void onCancel()}
          accessibilityLabel="Cancel call"
          style={{ width: 62, height: 62, marginTop: 16, borderRadius: 31, alignItems: "center", justifyContent: "center", backgroundColor: colors.danger }}
        >
          <Feather name="phone-off" size={24} color={colors.accentContrast} />
        </PressableScale>
      </View>
    </View>
  );
}
