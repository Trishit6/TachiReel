import { View } from "react-native";
import Feather from "@expo/vector-icons/Feather";
import { PressableScale } from "../ui";
import { useTheme } from "../../theme/theme";

export function CallControls({
  callType,
  muted,
  videoEnabled,
  busy,
  onToggleMute,
  onToggleVideo,
  onEnd,
}: {
  callType: "audio" | "video";
  muted: boolean;
  videoEnabled: boolean;
  busy: boolean;
  onToggleMute: () => void;
  onToggleVideo: () => void;
  onEnd: () => void;
}) {
  const { colors } = useTheme();
  const buttonStyle = {
    width: 54,
    height: 54,
    borderRadius: 27,
    alignItems: "center" as const,
    justifyContent: "center" as const,
  };
  return (
    <View style={{ flexDirection: "row", justifyContent: "center", alignItems: "center", gap: 16, padding: 18 }}>
      <PressableScale
        onPress={onToggleMute}
        accessibilityLabel={muted ? "Unmute microphone" : "Mute microphone"}
        style={[buttonStyle, { backgroundColor: muted ? colors.danger : colors.surface }]}
      >
        <Feather name={muted ? "mic-off" : "mic"} size={21} color={colors.ink} />
      </PressableScale>
      {callType === "video" ? (
        <PressableScale
          onPress={onToggleVideo}
          accessibilityLabel={videoEnabled ? "Turn camera off" : "Turn camera on"}
          style={[buttonStyle, { backgroundColor: videoEnabled ? colors.surface : colors.danger }]}
        >
          <Feather name={videoEnabled ? "video" : "video-off"} size={21} color={colors.ink} />
        </PressableScale>
      ) : null}
      <PressableScale
        onPress={onEnd}
        disabled={busy}
        accessibilityLabel="End call"
        style={[buttonStyle, { width: 62, height: 62, borderRadius: 31, backgroundColor: colors.danger }]}
      >
        <Feather name="phone-off" size={23} color={colors.accentContrast} />
      </PressableScale>
    </View>
  );
}
