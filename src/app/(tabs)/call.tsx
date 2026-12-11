import { useState } from "react";
import { Text, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import type { Id } from "../../../convex/_generated/dataModel";
import { CallStatus, useCallContext } from "../../components/Call";
import { ClayButton, ClayCard } from "../../components/ui";
import { SemanticHeading } from "../../components/SemanticHeading";
import { privatePageMetadata } from "../../lib/seo";
import { useTheme } from "../../theme/theme";

export default function CallStartScreen() {
  const { colors, type } = useTheme();
  const params = useLocalSearchParams<{ conversationId?: string; type?: string }>();
  const { startCall, busy, isSupported, activeCall } = useCallContext();
  const [error, setError] = useState<string | null>(null);
  const callType = params.type === "video" ? "video" : "audio";

  const begin = async () => {
    if (!params.conversationId) {
      setError("Open a 1:1 conversation to start a call.");
      return;
    }
    try {
      await startCall(params.conversationId as Id<"conversations">, callType);
      router.replace("/(tabs)/inbox");
    } catch (callError) {
      setError(callError instanceof Error ? callError.message : "Could not start the call.");
    }
  };

  return (
    <View style={{ flex: 1, justifyContent: "center", padding: 22, backgroundColor: colors.background }}>
      <ClayCard style={{ width: "100%", maxWidth: 460, alignSelf: "center", padding: 24, gap: 14 }}>
        <SemanticHeading style={[type.h2, { color: colors.ink }]}>
          Start a {callType} call
        </SemanticHeading>
        <Text style={[type.body, { color: colors.muted }]}>
          Calls are available from an existing 1:1 conversation.
        </Text>
        {activeCall ? <CallStatus call={activeCall} connected={false} /> : null}
        {error ? <Text style={[type.small, { color: colors.danger }]}>{error}</Text> : null}
        <ClayButton
          label={busy ? "Starting…" : "Start call"}
          icon={callType === "video" ? "video" : "phone"}
          onPress={() => void begin()}
          disabled={busy || Boolean(activeCall) || !isSupported}
        />
      </ClayCard>
    </View>
  );
}

export function generateMetadata() {
  return privatePageMetadata({
    title: "Call",
    description: "Start a private voice or video call.",
    path: "/call",
  });
}

export function generateStaticParams() {
  return [];
}
