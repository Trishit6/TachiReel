import { useState } from "react";
import { Text, View } from "react-native";
import Feather from "@expo/vector-icons/Feather";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Avatar, PressableScale } from "../ui";
import { useTheme } from "../../theme/theme";
import type { CallView } from "../../types/call";
import { CallStatus } from "./CallStatus";

export function IncomingCall({
  call,
  busy,
  supported = true,
  onAccept,
  onDecline,
}: {
  call: CallView;
  busy: boolean;
  supported?: boolean;
  onAccept: () => Promise<void>;
  onDecline: () => Promise<void>;
}) {
  const { colors, type } = useTheme();
  const insets = useSafeAreaInsets();
  const [responding, setResponding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const respond = async (handler: () => Promise<void>) => {
    if (responding || busy) return;
    setResponding(true);
    setError(null);
    try {
      await handler();
    } catch (responseError) {
      setError(responseError instanceof Error ? responseError.message : "Could not answer this call.");
    } finally {
      setResponding(false);
    }
  };

  return (
    <View
      accessibilityViewIsModal
      style={{
        position: "absolute",
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
        zIndex: 10000,
        alignItems: "center",
        justifyContent: "center",
        paddingTop: Math.max(insets.top, 22),
        paddingBottom: Math.max(insets.bottom, 22),
        paddingHorizontal: 22,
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
        <CallStatus call={call} connected={false} />
        <Text style={[type.small, { color: colors.muted, textAlign: "center" }]}>
          Incoming {call.callType} call
        </Text>
        {error ? <Text style={[type.small, { color: colors.danger, textAlign: "center" }]}>{error}</Text> : null}
        {!supported ? (
          <Text style={[type.small, { color: colors.muted, textAlign: "center" }]}>
            Calls work in a desktop browser. Open TachiReel there and allow microphone and camera access to answer.
          </Text>
        ) : null}
        <View style={{ flexDirection: "row", gap: 28, marginTop: 16 }}>
          <PressableScale
            onPress={() => void respond(onDecline)}
            disabled={responding || busy}
            accessibilityLabel="Decline call"
            style={{ width: 62, height: 62, borderRadius: 31, alignItems: "center", justifyContent: "center", backgroundColor: colors.danger }}
          >
            <Feather name="phone-off" size={24} color={colors.accentContrast} />
          </PressableScale>
          {supported ? (
            <PressableScale
              onPress={() => void respond(onAccept)}
              disabled={responding || busy}
              accessibilityLabel="Accept call"
              style={{ width: 62, height: 62, borderRadius: 31, alignItems: "center", justifyContent: "center", backgroundColor: colors.success }}
            >
              <Feather name={call.callType === "video" ? "video" : "phone"} size={24} color={colors.accentContrast} />
            </PressableScale>
          ) : null}
        </View>
      </View>
    </View>
  );
}
