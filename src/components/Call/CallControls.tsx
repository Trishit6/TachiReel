import { View } from "react-native";
import Feather from "@expo/vector-icons/Feather";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { PressableScale } from "../ui";
import { useTheme } from "../../theme/theme";

/**
 * Pinned control bar. The bottom padding keeps the buttons clear of mobile
 * browser chrome and the home indicator.
 */
export function CallControls({
  callType,
  muted,
  videoEnabled,
  busy,
  showCameraFlip = false,
  flipDisabled = false,
  onToggleMute,
  onToggleVideo,
  onFlipCamera,
  onEnd,
}: {
  callType: "audio" | "video";
  muted: boolean;
  videoEnabled: boolean;
  busy: boolean;
  showCameraFlip?: boolean;
  flipDisabled?: boolean;
  onToggleMute: () => void;
  onToggleVideo: () => void;
  onFlipCamera?: () => void;
  onEnd: () => void;
}) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const buttonStyle = {
    width: 54,
    height: 54,
    borderRadius: 27,
    alignItems: "center" as const,
    justifyContent: "center" as const,
  };
  return (
    <View
      style={{
        flexDirection: "row",
        flexWrap: "wrap",
        justifyContent: "center",
        alignItems: "center",
        gap: 14,
        paddingHorizontal: 16,
        paddingTop: 14,
        paddingBottom: Math.max(16, insets.bottom),
      }}
    >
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
      {callType === "video" && showCameraFlip ? (
        <PressableScale
          onPress={onFlipCamera}
          disabled={flipDisabled || !videoEnabled}
          accessibilityLabel="Switch camera"
          style={[
            buttonStyle,
            { backgroundColor: colors.surface, opacity: flipDisabled || !videoEnabled ? 0.5 : 1 },
          ]}
        >
          <Feather name="refresh-cw" size={21} color={colors.ink} />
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
