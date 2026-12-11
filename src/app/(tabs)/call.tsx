import { useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, Platform, BackHandler, Image } from 'react-native';
import { useLocalSearchParams, router } from 'expo-router';
import { useQuery } from 'convex/react';
import Feather from '@expo/vector-icons/Feather';
import { PressableScale, useToast } from '../../components/ui';
import { useTheme } from '../../theme/theme';
import { useSession } from '../../lib/session';
import { api } from '../../lib/convex';
import { useCall } from '../../lib/calls';

type CallType = 'audio' | 'video';

interface CallParams {
  peerId: string;
  type: CallType;
}

export default function CallScreen() {
  const { colors, type: typography } = useTheme();
  const { userId } = useSession();
  const { show: showToast } = useToast();
  const params = useLocalSearchParams<CallParams>();
  const peerId = params.peerId;
  const callType = params.type;

  const [outgoing] = useState(true);
  const [connected, setConnected] = useState(false);
  const [callTimer, setCallTimer] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const answeredRef = useRef(false);
  const remoteVideoRef = useRef<HTMLVideoElement>(null);
  const localVideoRef = useRef<HTMLVideoElement>(null);

  // Fetch peer info
  const peer = useQuery(api.users.get, peerId ? { id: peerId } : 'skip');

  // Check for incoming call
  const incomingCall = useQuery(
    api.calls.getIncomingCall,
    userId && !outgoing ? {} : 'skip',
  );

  const { startCall, handleIncomingCall, endCall, toggleMute, toggleVideo, getLocalStream, muted, videoEnabled, connecting } = useCall({
    onRemoteStream: (stream: MediaStream) => {
      if (remoteVideoRef.current) {
        remoteVideoRef.current.srcObject = stream;
      }
      setConnected(true);
      startTimer();
    },
    onConnectionStateChange: (state: RTCPeerConnectionState) => {
      console.log('Connection state:', state);
    },
    onError: (err: Error) => {
      setError(err.message);
      showToast(err.message, 'error');
      setTimeout(() => router.push('/(tabs)/inbox'), 2000);
    },
    onCallEnded: () => {
      stopTimer();
      router.push('/(tabs)/inbox');
    },
  });

  const startTimer = () => {
    timerRef.current = setInterval(() => {
      setCallTimer((t) => t + 1);
    }, 1000);
  };

  const stopTimer = () => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  };

  const formatTime = (seconds: number) => {
    const m = Math.floor(seconds / 60).toString().padStart(2, '0');
    const s = (seconds % 60).toString().padStart(2, '0');
    return `${m}:${s}`;
  };

  // Handle incoming call
  useEffect(() => {
    if (incomingCall && !outgoing && !answeredRef.current) {
      answeredRef.current = true;
      handleIncomingCall({
        id: incomingCall.id,
        offer: incomingCall.offer,
        type: incomingCall.type,
      }).catch((err: Error) => {
        setError(err.message);
        router.push('/(tabs)/inbox');
      });
    }
  }, [incomingCall, outgoing, handleIncomingCall]);

  // Start outgoing call
  useEffect(() => {
    if (outgoing && peerId && !connecting && !connected) {
      startCall(callType, peerId).catch((err: Error) => {
        setError(err.message);
        setTimeout(() => router.push('/(tabs)/inbox'), 2000);
      });
    }
  }, [outgoing, peerId, callType, startCall, connecting, connected]);

  // Handle hardware back button
  useEffect(() => {
    const backHandler = BackHandler.addEventListener('hardwareBackPress', () => {
      endCall();
      return true;
    });
    return () => backHandler.remove();
  }, [endCall]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      stopTimer();
      endCall();
    };
  }, [endCall]);

  const handleEndCall = () => {
    endCall();
  };

  const peerName = peer?.display_name ?? peer?.username ?? 'Unknown';
  const peerAvatar = peer?.avatar_url ?? null;

  if (error) {
    return (
      <View style={styles.errorContainer}>
        <Text style={[typography.h3, { color: colors.danger, textAlign: 'center' }]}>{error}</Text>
      </View>
    );
  }

  if (!peer && outgoing) {
    return (
      <View style={styles.loadingContainer}>
        <Text style={[typography.body, { color: colors.muted, textAlign: 'center' }]}>Connecting…</Text>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      {/* Full screen remote video for video calls */}
      {callType === 'video' && (
        <View style={styles.videoContainer}>
          <View style={styles.remoteVideoWrapper}>
            <VideoView
              ref={remoteVideoRef}
              style={styles.remoteVideo}
              muted={false}
              playsInline
              autoPlay
            />
            {!connected && (
              <View style={styles.connectingOverlay}>
                <Text style={[typography.body, { color: colors.ink, textAlign: 'center' }]}>Connecting…</Text>
              </View>
            )}
          </View>
          {/* Picture-in-picture local video */}
          {getLocalStream() && (
            <View style={styles.localVideoPiP}>
              <VideoView
                ref={localVideoRef}
                style={styles.localVideo}
                muted={true}
                playsInline
                autoPlay
              />
            </View>
          )}
        </View>
      )}

      {/* Audio call UI */}
      {callType === 'audio' && (
        <View style={styles.audioContainer}>
          <Image
            source={{ uri: peerAvatar || '' }}
            style={styles.audioAvatar}
            defaultSource={{}}
          />
          <Text style={[typography.h2, { color: colors.ink, textAlign: 'center', marginTop: 16 }]}>
            {outgoing ? 'Calling…' : 'Incoming call'}
          </Text>
          <Text style={[typography.body, { color: colors.muted, textAlign: 'center', marginTop: 4 }]}>
            {peerName}
          </Text>
          {connected && (
            <Text style={[typography.display, { color: colors.ink, textAlign: 'center', marginTop: 16, fontFamily: 'monospace' }]}>
              {formatTime(callTimer)}
            </Text>
          )}
        </View>
      )}

      {/* Call status text */}
      <View style={styles.statusContainer}>
        <Text style={[typography.small, { color: colors.muted, textAlign: 'center' }]}>
          {outgoing
            ? connecting
              ? 'Ringing…'
              : connected
              ? 'Connected'
              : 'Connecting…'
            : connected
            ? 'Connected'
            : 'Incoming call'}
        </Text>
      </View>

      {/* Call controls */}
      <View style={styles.controlsContainer}>
        {callType === 'video' && (
          <PressableScale
            onPress={toggleVideo}
            style={[
              styles.controlButton,
              { backgroundColor: videoEnabled ? colors.surface : colors.danger },
            ]}
            accessibilityLabel={videoEnabled ? 'Turn off camera' : 'Turn on camera'}
          >
            <Feather name={videoEnabled ? 'video' : 'video-off'} size={24} color={colors.ink} />
          </PressableScale>
        )}
        <PressableScale
          onPress={toggleMute}
          style={[
            styles.controlButton,
            { backgroundColor: muted ? colors.danger : colors.surface },
          ]}
          accessibilityLabel={muted ? 'Unmute' : 'Mute'}
        >
          <Feather name={muted ? 'mic-off' : 'mic'} size={24} color={colors.ink} />
        </PressableScale>
        <PressableScale
          onPress={handleEndCall}
          style={[styles.controlButton, styles.endButton, { backgroundColor: colors.danger }]}
          accessibilityLabel="End call"
        >
          <Feather name="phone-off" size={24} color={colors.accentContrast} />
        </PressableScale>
      </View>
    </View>
  );
}

// Web-compatible video element
const VideoView = Platform.OS === 'web'
  ? ({ ref, style, ...props }: any) => <video ref={ref} style={style} {...props} />
  : ({ ref, style, ...props }: any) => {
      // On native, we'd use RTCView from react-native-webrtc
      // For now, return a placeholder view
      return <View style={[style, { backgroundColor: '#1a1a1a' }]} />;
    };

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#000',
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  errorContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  videoContainer: {
    flex: 1,
    position: 'relative',
  },
  remoteVideoWrapper: {
    flex: 1,
    position: 'relative',
  },
  remoteVideo: {
    flex: 1,
    width: '100%',
    height: '100%',
  },
  connectingOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.7)',
  },
  localVideoPiP: {
    position: 'absolute',
    top: 20,
    right: 20,
    width: 120,
    height: 160,
    borderRadius: 16,
    overflow: 'hidden',
    borderWidth: 2,
    borderColor: '#55644A',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 5,
  },
  localVideo: {
    flex: 1,
    width: '100%',
    height: '100%',
  },
  audioContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 40,
  },
  audioAvatar: {
    width: 140,
    height: 140,
    borderRadius: 70,
    borderWidth: 3,
    borderColor: '#55644A',
  },
  statusContainer: {
    position: 'absolute',
    bottom: 160,
    left: 20,
    right: 20,
    paddingHorizontal: 20,
  },
  controlsContainer: {
    position: 'absolute',
    bottom: 40,
    left: 0,
    right: 0,
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 24,
    paddingHorizontal: 20,
  },
  controlButton: {
    width: 64,
    height: 64,
    borderRadius: 32,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.2,
    shadowRadius: 4,
    elevation: 3,
  },
  endButton: {
    width: 72,
    height: 72,
    borderRadius: 36,
  },
});

export function generateMetadata() {
  return {
    title: 'Call',
    description: 'Voice or video call on TachiReel.',
  };
}