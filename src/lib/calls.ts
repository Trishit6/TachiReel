import { useCallback, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { api, backend } from './convex';
import type { CallType } from '../types/call';
import type { Id } from '../../convex/_generated/dataModel';

const STUN_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

export interface CallCallbacks {
  onRemoteStream: (stream: MediaStream) => void;
  onConnectionStateChange: (state: RTCPeerConnectionState) => void;
  onError: (error: Error) => void;
  onCallEnded: () => void;
}

export function useCall(callbacks: CallCallbacks) {
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const callIdRef = useRef<Id<"calls"> | ''>('');
  const isCallerRef = useRef(false);
  const [muted, setMuted] = useState(false);
  const [videoEnabled, setVideoEnabled] = useState(true);
  const [connecting, setConnecting] = useState(false);

  const cleanup = useCallback(() => {
    localStreamRef.current?.getTracks().forEach((track) => track.stop());
    remoteStreamRef.current?.getTracks().forEach((track) => track.stop());
    pcRef.current?.close();
    pcRef.current = null;
    localStreamRef.current = null;
    remoteStreamRef.current = null;
  }, []);

  const sendCandidate = useCallback(
    async (candidate: string, isCaller: boolean) => {
      if (!backend) return;
      try {
        await backend.mutation(api.calls.addIceCandidate, {
          callId: callIdRef.current as Id<"calls">,
          candidate,
          isCaller,
        });
      } catch (error) {
        console.warn('Failed to send ICE candidate:', error);
      }
    },
    [],
  );

  const setRemoteDescription = useCallback(
    async (answer: string) => {
      if (!backend) return;
      try {
        await backend.mutation(api.calls.answerCall, {
          callId: callIdRef.current as Id<"calls">,
          answer,
        });
      } catch (error) {
        console.warn('Failed to send answer:', error);
      }
    },
    [],
  );

  const endCall = useCallback(async () => {
    if (!backend || !callIdRef.current) return;
    try {
      await backend.mutation(api.calls.endCall, { callId: callIdRef.current as Id<"calls"> });
    } catch (error) {
      console.warn('Failed to end call:', error);
    }
    cleanup();
    callbacks.onCallEnded();
  }, [cleanup]);

  const startCall = useCallback(
    async (type: CallType, calleeId: Id<"users">, conversationId?: Id<"conversations">) => {
      if (Platform.OS === 'web' && !window.RTCPeerConnection) {
        const err = new Error('WebRTC not supported in this browser');
        callbacks.onError(err);
        throw err;
      }

      setConnecting(true);
      cleanup();

      try {
        // Get user media - handle permission denied gracefully
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            audio: true,
            video: type === 'video',
          });
        } catch (mediaError) {
          const err = mediaError instanceof Error
            ? mediaError
            : new Error('Failed to access microphone/camera');
          // User-friendly messages for common permission errors
          if (mediaError instanceof DOMException) {
            if (mediaError.name === 'NotAllowedError' || mediaError.name === 'PermissionDeniedError') {
              err.message = 'Microphone/camera access was denied. Please allow permission in browser settings.';
            } else if (mediaError.name === 'NotFoundError' || mediaError.name === 'DevicesNotFoundError') {
              err.message = 'No microphone/camera found. Please connect a device and try again.';
            } else if (mediaError.name === 'NotReadableError' || mediaError.name === 'TrackStartError') {
              err.message = 'Could not start microphone/camera. It may be in use by another app.';
            } else if (mediaError.name === 'OverconstrainedError') {
              err.message = 'Camera constraints not supported. Try a different resolution.';
            }
          }
          setConnecting(false);
          callbacks.onError(err);
          throw err;
        }

        localStreamRef.current = stream;

        // Create peer connection
        const pc = new RTCPeerConnection({
          iceServers: STUN_SERVERS,
        });
        pcRef.current = pc;

        pc.onicecandidate = (event) => {
          if (event.candidate) {
            sendCandidate(JSON.stringify(event.candidate.toJSON()), isCallerRef.current);
          }
        };

        pc.ontrack = (event) => {
          remoteStreamRef.current = event.streams[0];
          callbacks.onRemoteStream(event.streams[0]);
        };

        pc.onconnectionstatechange = () => {
          callbacks.onConnectionStateChange(pc.connectionState);
          if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
            setTimeout(() => endCall(), 3000);
          }
        };

        // Add local tracks
        stream.getTracks().forEach((track) => {
          pc.addTrack(track, stream);
        });

        // Create offer
        isCallerRef.current = true;
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);

        // Start call on backend
        if (!backend) throw new Error('Backend not configured');
        const result = await backend.mutation(api.calls.startCall, {
          calleeId,
          type,
          offer: offer.sdp!,
          conversationId,
        });

        callIdRef.current = result.callId;
        setConnecting(false);
      } catch (error) {
        setConnecting(false);
        cleanup();
        const err = error instanceof Error ? error : new Error('Failed to start call');
        callbacks.onError(err);
        throw err;
      }
    },
    [cleanup, sendCandidate, callbacks],
  );

  const handleIncomingCall = useCallback(
    async (callData: {
      id: Id<"calls">;
      offer: string;
      type: CallType;
    }) => {
      if (Platform.OS === 'web' && !window.RTCPeerConnection) {
        const err = new Error('WebRTC not supported in this browser');
        callbacks.onError(err);
        throw err;
      }

      cleanup();

      try {
        // Get user media - handle permission denied gracefully
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            audio: true,
            video: callData.type === 'video',
          });
        } catch (mediaError) {
          const err = mediaError instanceof Error
            ? mediaError
            : new Error('Failed to access microphone/camera');
          if (mediaError instanceof DOMException) {
            if (mediaError.name === 'NotAllowedError' || mediaError.name === 'PermissionDeniedError') {
              err.message = 'Microphone/camera access was denied. Please allow permission in browser settings.';
            } else if (mediaError.name === 'NotFoundError' || mediaError.name === 'DevicesNotFoundError') {
              err.message = 'No microphone/camera found. Please connect a device and try again.';
            } else if (mediaError.name === 'NotReadableError' || mediaError.name === 'TrackStartError') {
              err.message = 'Could not start microphone/camera. It may be in use by another app.';
            } else if (mediaError.name === 'OverconstrainedError') {
              err.message = 'Camera constraints not supported. Try a different resolution.';
            }
          }
          cleanup();
          callbacks.onError(err);
          throw err;
        }

        localStreamRef.current = stream;

        const pc = new RTCPeerConnection({
          iceServers: STUN_SERVERS,
        });
        pcRef.current = pc;

        pc.onicecandidate = (event) => {
          if (event.candidate) {
            sendCandidate(JSON.stringify(event.candidate.toJSON()), isCallerRef.current);
          }
        };

        pc.ontrack = (event) => {
          remoteStreamRef.current = event.streams[0];
          callbacks.onRemoteStream(event.streams[0]);
        };

        pc.onconnectionstatechange = () => {
          callbacks.onConnectionStateChange(pc.connectionState);
          if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
            setTimeout(() => endCall(), 3000);
          }
        };

        stream.getTracks().forEach((track) => {
          pc.addTrack(track, stream);
        });

        isCallerRef.current = false;
        callIdRef.current = callData.id;

        // Set remote offer and create answer
        await pc.setRemoteDescription({ type: 'offer', sdp: callData.offer });
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);

        // Send answer
        await backend?.mutation(api.calls.answerCall, {
          callId: callData.id,
          answer: answer.sdp!,
        });

        setConnecting(false);
      } catch (error) {
        cleanup();
        const err = error instanceof Error ? error : new Error('Failed to answer call');
        callbacks.onError(err);
        throw err;
      }
    },
    [cleanup, sendCandidate, callbacks],
  );

  const handleRemoteAnswer = useCallback(
    async (answer: string) => {
      if (pcRef.current && isCallerRef.current) {
        await pcRef.current.setRemoteDescription({ type: 'answer', sdp: answer });
      }
    },
    [],
  );

  const handleRemoteCandidate = useCallback(
    async (candidate: string) => {
      if (pcRef.current) {
        try {
          const candidateInit = JSON.parse(candidate);
          await pcRef.current.addIceCandidate(new RTCIceCandidate(candidateInit));
        } catch (e) {
          console.warn('Failed to add ICE candidate:', e);
        }
      }
    },
    [],
  );

  const toggleMute = useCallback(async () => {
    const newMuted = !muted;
    setMuted(newMuted);
    localStreamRef.current?.getAudioTracks().forEach((track) => {
      track.enabled = !newMuted;
    });
  }, [muted]);

  const toggleVideo = useCallback(async () => {
    const newVideoEnabled = !videoEnabled;
    setVideoEnabled(newVideoEnabled);
    localStreamRef.current?.getVideoTracks().forEach((track) => {
      track.enabled = newVideoEnabled;
    });
  }, [videoEnabled]);

  const getCallId = useCallback(() => callIdRef.current, []);
  const getIsCaller = useCallback(() => isCallerRef.current, []);

  return {
    startCall,
    handleIncomingCall,
    handleRemoteAnswer,
    handleRemoteCandidate,
    endCall,
    toggleMute,
    toggleVideo,
    muted,
    videoEnabled,
    connecting,
    getCallId,
    getIsCaller,
  };
}

export type { CallType };