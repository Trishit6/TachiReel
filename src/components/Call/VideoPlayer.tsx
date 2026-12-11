import { useEffect, useRef } from "react";
import { Platform, View, type StyleProp, type ViewStyle } from "react-native";

export function VideoPlayer({
  stream,
  muted = false,
  mirrored = false,
  audioOnly = false,
  style,
}: {
  stream: MediaStream | null;
  muted?: boolean;
  mirrored?: boolean;
  audioOnly?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);

  useEffect(() => {
    const element = audioOnly ? audioRef.current : videoRef.current;
    if (!element) return;
    element.srcObject = stream;
    return () => {
      element.pause();
      element.srcObject = null;
    };
  }, [audioOnly, stream]);

  if (Platform.OS !== "web") {
    return <View accessibilityLabel="Web calling is not available on this device" style={[style, { backgroundColor: "#151715" }]} />;
  }
  return (
    <View style={[style, { overflow: "hidden" }]}>
      {audioOnly ? (
        <audio ref={audioRef} autoPlay controls style={{ width: "100%" }} />
      ) : (
        <video
          ref={videoRef}
          autoPlay
          controls={!muted}
          playsInline
          muted={muted}
          style={{
            width: "100%",
            height: "100%",
            objectFit: "cover",
            transform: mirrored ? "scaleX(-1)" : undefined,
            backgroundColor: "#151715",
          }}
        />
      )}
    </View>
  );
}
