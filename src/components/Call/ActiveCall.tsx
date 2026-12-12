import { useEffect, useRef, useState } from "react";
import { Platform, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme } from "../../theme/theme";
import type { CallView } from "../../types/call";
import type { useCall } from "../../hooks/useCall";
import { Avatar } from "../ui";
import { CallControls } from "./CallControls";
import { CallStatus } from "./CallStatus";
import { VideoPlayer } from "./VideoPlayer";

type CallState = ReturnType<typeof useCall>;

/** Height reserved for the control bar so the self-view never covers it. */
const CONTROLS_HEIGHT = 96;

export function ActiveCall({
  call,
  callState,
}: {
  call: CallView;
  callState: CallState;
}) {
  const { colors, type } = useTheme();
  const insets = useSafeAreaInsets();
  const startedAtRef = useRef<number | null>(null);
  const [elapsed, setElapsed] = useState(0);

  // The timer starts when the peer connection is really connected.
  useEffect(() => {
    if (!callState.connected) return;
    if (startedAtRef.current === null) startedAtRef.current = Date.now();
    const tick = () => {
      const startedAt = startedAtRef.current ?? Date.now();
      setElapsed(Math.max(0, Math.floor((Date.now() - startedAt) / 1000)));
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [callState.connected]);

  const duration = `${Math.floor(elapsed / 60).toString().padStart(2, "0")}:${(elapsed % 60).toString().padStart(2, "0")}`;
  const showSelfView = call.callType === "video" && callState.videoEnabled && Boolean(callState.localStream);

  return (
    <View
      accessibilityViewIsModal
      style={{
        position: "absolute",
        top: 0,
        left: 0,
        right: 0,
        ...(Platform.OS === "web" ? ({ height: "100dvh" } as never) : { bottom: 0 }),
        zIndex: 9997,
        backgroundColor: "#111411",
      }}
    >
      {call.callType === "video" ? (
        <View style={{ flex: 1, position: "relative" }}>
          <VideoPlayer stream={callState.remoteStream} style={{ flex: 1 }} />
          <View
            style={{
              position: "absolute",
              top: insets.top + 16,
              left: 18,
              right: 18,
              gap: 4,
            }}
          >
            <Text numberOfLines={1} style={[type.h3, { color: "#FFFFFF" }]}>{call.peer.displayName}</Text>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <CallStatus call={call} connected={callState.connected} />
              {callState.connected ? (
                <Text style={[type.small, { color: "#FFFFFF", opacity: 0.85 }]}>{duration}</Text>
              ) : null}
            </View>
          </View>
          {showSelfView ? (
            <VideoPlayer
              stream={callState.localStream}
              muted
              mirrored={callState.facingMode === "user"}
              style={{
                position: "absolute",
                right: 16,
                bottom: CONTROLS_HEIGHT + Math.max(insets.bottom, 16),
                width: 96,
                height: 136,
                borderRadius: 16,
                borderWidth: 1,
                borderColor: colors.lineStrong,
              }}
            />
          ) : null}
        </View>
      ) : (
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 12, padding: 28 }}>
          <Avatar uri={call.peer.avatarUrl} name={call.peer.displayName} size={104} />
          <Text style={[type.h2, { color: "#FFFFFF", textAlign: "center" }]}>{call.peer.displayName}</Text>
          <CallStatus call={call} connected={callState.connected} />
          {callState.connected ? (
            <Text style={[type.small, { color: "#FFFFFF" }]}>{duration}</Text>
          ) : null}
          {callState.callError ? <Text style={[type.small, { color: colors.danger, textAlign: "center" }]}>{callState.callError}</Text> : null}
          <VideoPlayer audioOnly stream={callState.remoteStream} style={{ width: "100%", maxWidth: 260, minHeight: 40 }} />
        </View>
      )}
      {call.callType === "video" && callState.callError ? (
        <Text style={[type.small, { position: "absolute", bottom: CONTROLS_HEIGHT + 16, alignSelf: "center", color: colors.danger }]}>
          {callState.callError}
        </Text>
      ) : null}
      <View
        style={{
          backgroundColor: "rgba(12,14,12,0.88)",
          paddingBottom: Math.max(insets.bottom, 0),
        }}
      >
        <CallControls
          callType={call.callType}
          muted={callState.muted}
          videoEnabled={callState.videoEnabled}
          busy={callState.busy}
          showCameraFlip={callState.canFlipCamera}
          flipDisabled={callState.switchingCamera}
          onToggleMute={callState.toggleMute}
          onToggleVideo={callState.toggleVideo}
          onFlipCamera={() => void callState.switchCamera()}
          onEnd={() => void callState.finishCall("completed")}
        />
      </View>
    </View>
  );
}
