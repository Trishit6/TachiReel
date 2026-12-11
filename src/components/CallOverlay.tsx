import { useEffect, useRef, useState, useCallback } from 'react';
import { View, Text, Pressable, StyleSheet, Platform, Image, Animated, BackHandler } from 'react-native';
import { useQuery } from 'convex/react';
import { api, backend } from '../lib/convex';
import { useSession } from '../lib/session';
import { useTheme } from '../theme/theme';
import { Feather } from '@expo/vector-icons';
import { formatRelativeTime } from '../lib/format';
import type { Id } from '../convex/_generated/dataModel';

type CallType = 'audio' | 'video';
type CallStatus = 'ringing' | 'accepted' | 'rejected' | 'ended' | 'missed';

interface IncomingCallData {
  id: string;
  caller_id: string;
  caller_display_name: string;
  caller_username: string;
  caller_avatar_url: string | null;
  type: CallType;
  offer: string | null;
  created_at: number;
  conversation_id: string | null;
}

interface ActiveCallData {
  id: string;
  caller_id: string;
  callee_id: string;
  caller_display_name: string;
  callee_display_name: string;
  caller_avatar_url: string | null;
  callee_avatar_url: string | null;
  type: CallType;
  status: CallStatus;
  offer: string | null;
  answer: string | null;
  caller_candidates: string[];
  callee_candidates: string[];
  created_at: number;
  ended_at: number | null;
  conversation_id: string | null;
}

// Simple WebRTC manager
class CallManager {
  private pc: RTCPeerConnection | null = null;
  private localStream: MediaStream | null = null;
  private remoteStream: MediaStream | null = null;
  private onRemoteStream: ((stream: MediaStream) => void) | null = null;
  private onConnectionStateChange: ((state: RTCPeerConnectionState) => void) | null = null;
  private onIceCandidate: ((candidate: RTCIceCandidateInit) => void) | null = null;
  private isCaller: boolean = false;
  private callId: string = '';
  
  public sendCandidate: (candidate: string, isCaller: boolean) => Promise<void>;
  public setRemoteDescription: (answer: string) => Promise<void>;
  public endCallFn: () => Promise<void>;

  constructor(
    sendCandidate: (candidate: string, isCaller: boolean) => Promise<void>,
    setRemoteDescription: (answer: string) => Promise<void>,
    endCallFn: () => Promise<void>,
  ) {
    this.sendCandidate = sendCandidate;
    this.setRemoteDescription = setRemoteDescription;
    this.endCallFn = endCallFn;
  }

  async startCall(type: CallType, offer: string, callId: string, isCaller: boolean) {
    this.callId = callId;
    this.isCaller = isCaller;

    this.pc = new RTCPeerConnection({
      iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' },
      ],
    });

    this.pc.onicecandidate = (event) => {
      if (event.candidate) {
        this.sendCandidate(JSON.stringify(event.candidate.toJSON()), this.isCaller);
      }
    };

    this.pc.ontrack = (event) => {
      this.remoteStream = event.streams[0];
      this.onRemoteStream?.(this.remoteStream);
    };

    this.pc.onconnectionstatechange = () => {
      this.onConnectionStateChange?.(this.pc!.connectionState);
      if (this.pc?.connectionState === 'failed' || this.pc?.connectionState === 'disconnected') {
        // Auto-end on failure
        setTimeout(() => this.endCallFn(), 3000);
      }
    };

    try {
      this.localStream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: type === 'video',
      });

      this.localStream.getTracks().forEach((track) => {
        this.pc?.addTrack(track, this.localStream!);
      });

      if (isCaller) {
        // Caller creates offer (already done, we just set remote when answer comes)
        // Wait for remote answer via onRemoteAnswer
      } else {
        // Callee sets remote offer and creates answer
        await this.pc.setRemoteDescription({ type: 'offer', sdp: offer });
        const answer = await this.pc.createAnswer();
        await this.pc.setLocalDescription(answer);
        await this.setRemoteDescription(answer.sdp!);
      }
    } catch (error) {
      console.error('Call start error:', error);
      throw error;
    }
  }

  async handleAnswer(answer: string) {
    if (this.pc && this.isCaller) {
      await this.pc.setRemoteDescription({ type: 'answer', sdp: answer });
    }
  }

  async handleCandidate(candidate: string) {
    if (this.pc) {
      try {
        const candidateInit = JSON.parse(candidate);
        await this.pc.addIceCandidate(new RTCIceCandidate(candidateInit));
      } catch (e) {
        console.warn('Failed to add ICE candidate:', e);
      }
    }
  }

  setOnRemoteStream(cb: (stream: MediaStream) => void) {
    this.onRemoteStream = cb;
  }

  setOnConnectionStateChange(cb: (state: RTCPeerConnectionState) => void) {
    this.onConnectionStateChange = cb;
  }

  getLocalStream(): MediaStream | null {
    return this.localStream;
  }

  getRemoteStream(): MediaStream | null {
    return this.remoteStream;
  }

  async toggleMute(muted: boolean) {
    if (this.localStream) {
      this.localStream.getAudioTracks().forEach((track) => {
        track.enabled = !muted;
      });
    }
  }

  async toggleVideo(enabled: boolean) {
    if (this.localStream) {
      this.localStream.getVideoTracks().forEach((track) => {
        track.enabled = enabled;
      });
    }
  }

  async endCall() {
    this.localStream?.getTracks().forEach((track) => track.stop());
    this.remoteStream?.getTracks().forEach((track) => track.stop());
    this.pc?.close();
    this.pc = null;
    this.localStream = null;
    this.remoteStream = null;
  }

  isMuted(): boolean {
    return this.localStream?.getAudioTracks()[0]?.enabled === false;
  }

  isVideoEnabled(): boolean {
    return this.localStream?.getVideoTracks()[0]?.enabled !== false;
  }
}

export function CallOverlay() {
  const { colors, type: typography } = useTheme();
  const { userId } = useSession();
  const [callManager, setCallManager] = useState<CallManager | null>(null);
  const [incomingCall, setIncomingCall] = useState<IncomingCallData | null>(null);
  const [activeCall, setActiveCall] = useState<ActiveCallData | null>(null);
  const [showIncoming, setShowIncoming] = useState(false);
  const [showActive, setShowActive] = useState(false);
  const [muted, setMuted] = useState(false);
  const [videoEnabled, setVideoEnabled] = useState(true);
  const [callTimer, setCallTimer] = useState(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const localVideoRef = useRef<HTMLVideoElement>(null);
  const remoteVideoRef = useRef<HTMLVideoElement>(null);
  const answeredRef = useRef(false);

  // Query for incoming calls
  const incomingCallQuery = useQuery(api.calls.getIncomingCall, userId ? {} : 'skip');
  
  // Query for active call when we have a call ID
  const activeCallQuery = useQuery(
    api.calls.getCall,
    activeCall ? { callId: activeCall.id as Id<"calls"> } : 'skip',
  );

  const startTimer = useCallback(() => {
    timerRef.current = setInterval(() => {
      setCallTimer((t) => t + 1);
    }, 1000);
  }, []);

  const stopTimer = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const formatTime = useCallback((seconds: number) => {
    const m = Math.floor(seconds / 60).toString().padStart(2, '0');
    const s = (seconds % 60).toString().padStart(2, '0');
    return `${m}:${s}`;
  }, []);

  const endCall = useCallback(async () => {
    stopTimer();
    await callManager?.endCall();
    setCallManager(null);
    setShowActive(false);
    setActiveCall(null);
    setCallTimer(0);
    answeredRef.current = false;
  }, [stopTimer, callManager]);

  const cleanupCall = useCallback(() => {
    stopTimer();
    callManager?.endCall();
    setCallManager(null);
    setShowActive(false);
    setActiveCall(null);
    setShowIncoming(false);
    setIncomingCall(null);
    setCallTimer(0);
    setMuted(false);
    setVideoEnabled(true);
    answeredRef.current = false;
  }, [stopTimer, callManager]);

  const initializeCallManager = useCallback(async () => {
    if (Platform.OS === 'web' && !window.RTCPeerConnection) {
      throw new Error('WebRTC not supported');
    }

    const manager = new CallManager(
      async (candidate, isCaller) => {
        await callManager?.sendCandidate(candidate, isCaller);
      },
      async (answer) => {
        await callManager?.setRemoteDescription(answer);
      },
      async () => {
        await endCall();
      },
    );

    setCallManager(manager);
    return manager;
  }, [callManager, endCall]);

  const acceptCall = useCallback(async () => {
    if (!incomingCall || !incomingCall.offer || answeredRef.current) return;
    answeredRef.current = true;

    try {
      const manager = await initializeCallManager();
      setShowIncoming(false);
      setShowActive(true);
      startTimer();
      setVideoEnabled(incomingCall.type === 'video');

      await manager.startCall(incomingCall.type, incomingCall.offer, incomingCall.id, false);
      
      manager.setOnRemoteStream((stream) => {
        if (remoteVideoRef.current) {
          remoteVideoRef.current.srcObject = stream;
        }
      });

      // The answer is sent via the mutation in the manager
    } catch (error) {
      console.error('Failed to accept call:', error);
      setShowIncoming(false);
      setShowActive(false);
      answeredRef.current = false;
    }
  }, [incomingCall, initializeCallManager, startTimer]);

  const declineCall = useCallback(async () => {
    if (!incomingCall || !backend) return;
    try {
      await backend.mutation(api.calls.rejectCall, { callId: incomingCall.id as Id<"calls"> });
    } catch (e) {
      console.error('Decline call error:', e);
    }
    setShowIncoming(false);
    setIncomingCall(null);
    answeredRef.current = false;
  }, [incomingCall, backend]);

  const toggleMute = useCallback(async () => {
    const newMuted = !muted;
    setMuted(newMuted);
    await callManager?.toggleMute(newMuted);
  }, [muted, callManager]);

  const toggleVideo = useCallback(async () => {
    const newVideoEnabled = !videoEnabled;
    setVideoEnabled(newVideoEnabled);
    await callManager?.toggleVideo(newVideoEnabled);
  }, [videoEnabled, callManager]);

  // Handle hardware back button on Android
  useEffect(() => {
    const backHandler = BackHandler.addEventListener('hardwareBackPress', () => {
      if (showIncoming) {
        declineCall();
        return true;
      }
      if (showActive) {
        endCall();
        return true;
      }
      return false;
    });
    return () => backHandler.remove();
  }, [showIncoming, showActive]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      stopTimer();
      callManager?.endCall();
    };
  }, []);

  if (!userId) return null;

  // Incoming call overlay
  if (showIncoming && incomingCall) {
    return (
      <View style={styles.incomingOverlay} pointerEvents="box-none">
        <View style={styles.incomingContainer}>
          <View style={styles.callerInfo}>
            <Image
              source={{ uri: incomingCall.caller_avatar_url || '' }}
              style={styles.callerAvatar}
              defaultSource={{}}
            />
            <Text style={[typography.h2, { color: colors.ink, textAlign: 'center', marginTop: 12 }]}>
              {incomingCall.caller_display_name}
            </Text>
            <Text style={[typography.body, { color: colors.muted, textAlign: 'center', marginTop: 4 }]}>
              @{incomingCall.caller_username}
            </Text>
            <Text style={[typography.h3, { color: colors.accent, textAlign: 'center', marginTop: 16 }]}>
              Incoming {incomingCall.type === 'video' ? 'Video' : 'Voice'} Call
            </Text>
          </View>
          <View style={styles.incomingActions}>
            <Pressable
              onPress={declineCall}
              style={[
                styles.actionButton,
                { backgroundColor: colors.danger },
              ]}
              accessibilityLabel="Decline call"
            >
              <Feather name="phone" size={28} color={colors.accentContrast} />
            </Pressable>
            <Pressable
              onPress={acceptCall}
              style={[
                styles.actionButton,
                { backgroundColor: colors.accent },
              ]}
              accessibilityLabel="Accept call"
            >
              <Feather name={incomingCall.type === 'video' ? 'video' : 'phone'} size={28} color={colors.accentContrast} />
            </Pressable>
          </View>
        </View>
      </View>
    );
  }

  // Active call UI
  if (showActive && activeCall) {
    const isCaller = activeCall.caller_id === userId;
    const otherName = isCaller ? activeCall.callee_display_name : activeCall.caller_display_name;
    const otherAvatar = isCaller 
      ? activeCall.callee_avatar_url 
      : activeCall.caller_avatar_url;

    return (
      <View style={styles.activeOverlay} pointerEvents="box-none">
        {/* Full screen remote video for video calls */}
        {activeCall.type === 'video' && (
          <View style={styles.videoContainer}>
            <VideoView
              ref={remoteVideoRef}
              style={styles.remoteVideo}
              muted={false}
              playsInline
              autoPlay
            />
            {/* Picture-in-picture local video */}
            {callManager?.getLocalStream() && (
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
        {activeCall.type === 'audio' && (
          <View style={styles.audioContainer}>
            <Image
              source={{ uri: otherAvatar || '' }}
              style={styles.audioAvatar}
              defaultSource={{}}
            />
            <Text style={[typography.h2, { color: colors.ink, textAlign: 'center', marginTop: 16 }]}>
              {otherName}
            </Text>
            <Text style={[typography.h3, { color: colors.accent, textAlign: 'center', marginTop: 8 }]}>
              {activeCall.status === 'accepted' ? 'Connected' : activeCall.status}
            </Text>
            <Text style={[typography.display, { color: colors.ink, textAlign: 'center', marginTop: 12, fontFamily: 'monospace' }]}>
              {formatTime(callTimer)}
            </Text>
          </View>
        )}

        {/* Call controls */}
        <View style={styles.controlsContainer}>
          {activeCall.type === 'video' && (
            <Pressable
              onPress={toggleVideo}
              style={[
                styles.controlButton,
                { backgroundColor: videoEnabled ? colors.surface : colors.danger },
              ]}
              accessibilityLabel={videoEnabled ? 'Turn off camera' : 'Turn on camera'}
            >
              <Feather name={videoEnabled ? 'video' : 'video-off'} size={24} color={colors.ink} />
            </Pressable>
          )}
          <Pressable
            onPress={toggleMute}
            style={[
              styles.controlButton,
              { backgroundColor: muted ? colors.danger : colors.surface },
            ]}
            accessibilityLabel={muted ? 'Unmute' : 'Mute'}
          >
            <Feather name={muted ? 'mic-off' : 'mic'} size={24} color={colors.ink} />
          </Pressable>
          <Pressable
            onPress={endCall}
            style={[styles.controlButton, styles.endButton, { backgroundColor: colors.danger }]}
            accessibilityLabel="End call"
          >
            <Feather name="phone-off" size={24} color={colors.accentContrast} />
          </Pressable>
        </View>
      </View>
    );
  }

  return null;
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
  incomingOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 9999,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.7)',
  },
  incomingContainer: {
    backgroundColor: '#F5F1E9',
    borderRadius: 24,
    padding: 32,
    margin: 20,
    maxWidth: 340,
    width: '100%',
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.2,
    shadowRadius: 20,
    elevation: 10,
  },
  callerAvatar: {
    width: 100,
    height: 100,
    borderRadius: 50,
    borderWidth: 3,
    borderColor: '#55644A',
  },
  incomingActions: {
    flexDirection: 'row',
    gap: 24,
    marginTop: 28,
  },
  actionButton: {
    width: 72,
    height: 72,
    borderRadius: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  activeOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 9998,
    backgroundColor: '#000',
  },
  videoContainer: {
    flex: 1,
    position: 'relative',
  },
  remoteVideo: {
    flex: 1,
    width: '100%',
    height: '100%',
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

export default CallOverlay;