import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import { useTheme } from "../../theme/theme";
import type { CallView } from "../../types/call";
import type { useCall } from "../../hooks/useCall";
import { Avatar } from "../ui";
import { CallControls } from "./CallControls";
import { CallStatus } from "./CallStatus";
import { VideoPlayer } from "./VideoPlayer";

type CallState = ReturnType<typeof useCall>;

export function ActiveCall({
  call,
  callState,
}: {
  call: CallView;
  callState: CallState;
}) {
  const { colors, type } = useTheme();
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const elapsed = call.acceptedAt
    ? Math.max(0, Math.floor((now - call.acceptedAt) / 1000))
    : 0;
  const duration = `${Math.floor(elapsed / 60).toString().padStart(2, "0")}:${(elapsed % 60).toString().padStart(2, "0")}`;

  return (
    <View
      accessibilityViewIsModal
      style={{
        position: "absolute",
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
        zIndex: 9997,
        justifyContent: "space-between",
        backgroundColor: "#111411",
      }}
    >
      {call.callType === "video" ? (
        <View style={{ flex: 1, position: "relative" }}>
          <VideoPlayer stream={callState.remoteStream} style={{ flex: 1 }} />
          {callState.localStream ? (
            <VideoPlayer
              stream={callState.localStream}
              muted
              mirrored
              style={{
                position: "absolute",
                top: 20,
                right: 20,
                width: 110,
                height: 150,
                borderRadius: 16,
                borderWidth: 1,
                borderColor: colors.lineStrong,
              }}
            />
          ) : null}
          <View style={{ position: "absolute", top: 22, left: 18, right: 150, gap: 4 }}>
            <Text numberOfLines={1} style={[type.h3, { color: "#FFFFFF" }]}>{call.peer.displayName}</Text>
            <CallStatus call={call} connected={callState.connected} />
            <Text style={[type.small, { color: "#FFFFFF" }]}>{duration}</Text>
          </View>
        </View>
      ) : (
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 12, padding: 28 }}>
          <Avatar uri={call.peer.avatarUrl} name={call.peer.displayName} size={104} />
          <Text style={[type.h2, { color: "#FFFFFF", textAlign: "center" }]}>{call.peer.displayName}</Text>
          <CallStatus call={call} connected={callState.connected} />
          <Text style={[type.small, { color: "#FFFFFF" }]}>{duration}</Text>
          {callState.callError ? <Text style={[type.small, { color: colors.danger, textAlign: "center" }]}>{callState.callError}</Text> : null}
          <VideoPlayer audioOnly stream={callState.remoteStream} style={{ width: "100%", maxWidth: 260, minHeight: 40 }} />
        </View>
      )}
      {call.callType === "video" && callState.callError ? (
        <Text style={[type.small, { position: "absolute", bottom: 112, alignSelf: "center", color: colors.danger }]}>
          {callState.callError}
        </Text>
      ) : null}
      <View style={{ backgroundColor: "rgba(12,14,12,0.88)", paddingBottom: 20 }}>
        <CallControls
          callType={call.callType}
          muted={callState.muted}
          videoEnabled={callState.videoEnabled}
          busy={callState.busy}
          onToggleMute={callState.toggleMute}
          onToggleVideo={callState.toggleVideo}
          onEnd={() => void callState.finishCall("completed")}
        />
      </View>
    </View>
  );
}
