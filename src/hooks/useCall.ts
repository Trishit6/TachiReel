import { useCallback, useEffect, useRef, useState } from "react";
import { Platform } from "react-native";
import { useMutation, useQuery } from '../lib/backend';
import type { Id } from '../lib/backend';
import { api } from '../lib/backend';
import { useSession } from "../lib/session";
import type { CallType, CallView } from "../types/call";

type CallRef = { callId: Id<"calls">; sessionId: string };
const CONNECTION_LOSS_GRACE_MS = 20_000;

function browserMediaDevices(): MediaDevices | null {
  if (Platform.OS !== "web" || typeof navigator === "undefined") return null;
  if (!navigator.mediaDevices?.getUserMedia) return null;
  if (typeof window !== "undefined" && !window.isSecureContext &&
      window.location.hostname !== "localhost" && window.location.hostname !== "127.0.0.1") {
    return null;
  }
  return navigator.mediaDevices;
}

function iceServers(): RTCIceServer[] {
  const servers: RTCIceServer[] = [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
  ];
  const turnUrl = process.env.EXPO_PUBLIC_TURN_URL?.trim();
  if (turnUrl) {
    const urls = turnUrl.split(",").map((url) => url.trim()).filter(Boolean);
    if (urls.length) {
      servers.push({
        urls,
        username: process.env.EXPO_PUBLIC_TURN_USERNAME,
        credential: process.env.EXPO_PUBLIC_TURN_CREDENTIAL,
      });
    }
  }
  return servers;
}

function mediaError(error: unknown): Error {
  if (error instanceof DOMException) {
    if (error.name === "NotAllowedError" || error.name === "PermissionDeniedError") {
      return new Error("Allow microphone and camera access in your browser, then try again.");
    }
    if (error.name === "NotFoundError" || error.name === "DevicesNotFoundError") {
      return new Error("No microphone or camera is available on this device.");
    }
    if (error.name === "NotReadableError" || error.name === "TrackStartError") {
      return new Error("The microphone or camera is already in use by another application.");
    }
    if (error.name === "SecurityError") {
      return new Error("Calling needs a secure HTTPS connection. Open TachiReel over HTTPS and try again.");
    }
  }
  return error instanceof Error ? error : new Error("Could not access microphone and camera.");
}

/**
 * Catch an explicitly blocked permission before `getUserMedia`. Browsers stop
 * re-prompting after a denial, so the generic "allow access" message is not
 * enough for a call the user is trying to answer.
 */
/** More than one video input means a camera flip is worth offering. */
async function hasMultipleVideoInputs(): Promise<boolean> {
  const devices = browserMediaDevices();
  if (!devices?.enumerateDevices) return false;
  try {
    const list = await devices.enumerateDevices();
    return list.filter((device) => device.kind === "videoinput").length > 1;
  } catch {
    return false;
  }
}

async function blockedMediaPermission(callType: CallType): Promise<string | null> {
  if (Platform.OS !== "web" || typeof navigator === "undefined") return null;
  const permissions = navigator.permissions;
  if (!permissions?.query) return null;
  const checks: ("microphone" | "camera")[] = callType === "video"
    ? ["microphone", "camera"]
    : ["microphone"];
  for (const check of checks) {
    try {
      const status = await permissions.query({ name: check as PermissionName });
      if (status.state === "denied") {
        return `Your browser has blocked ${check} access for TachiReel. Allow it in the site settings, then try the call again.`;
      }
    } catch {
      // Some browsers do not expose camera/microphone through Permissions API.
    }
  }
  return null;
}

export function useCall() {
  const { userId } = useSession();
  // `useQuery` is a one-shot read; calls need a light poll so an incoming call
  // (and the peer's answer/ICE candidates) can appear without a remount.
  const [pollTick, setPollTick] = useState(0);
  useEffect(() => {
    if (!userId || Platform.OS !== "web") return;
    const timer = setInterval(() => setPollTick((value) => value + 1), 4_000);
    return () => clearInterval(timer);
  }, [userId]);
  const activeCallQuery = useQuery(api.calls.queries.getActiveCall, userId ? { tick: pollTick } : "skip");
  const activeCall = (activeCallQuery ?? null) as CallView | null;
  const signals = useQuery(
    api.calls.queries.getUnprocessedSignals,
    activeCall?.id && activeCall.sessionId
      ? { callId: activeCall.id, sessionId: activeCall.sessionId, tick: pollTick }
      : "skip",
  );
  const startCallMutation = useMutation(api.calls.mutations.startCall);
  const acceptCallMutation = useMutation(api.calls.mutations.acceptCall);
  const rejectCallMutation = useMutation(api.calls.mutations.rejectCall);
  const cancelCallMutation = useMutation(api.calls.mutations.cancelCall);
  const endCallMutation = useMutation(api.calls.mutations.endCall);
  const sendIceCandidateMutation = useMutation(api.calls.mutations.sendIceCandidate);
  const heartbeatMutation = useMutation(api.calls.mutations.heartbeat);
  const acknowledgeSignalsMutation = useMutation(api.calls.mutations.acknowledgeSignals);

  const peerConnectionRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const pendingLocalCandidatesRef = useRef<string[]>([]);
  const pendingRemoteCandidatesRef = useRef<RTCIceCandidateInit[]>([]);
  const callRef = useRef<CallRef | null>(null);
  const callerRef = useRef(false);
  const remoteDescriptionSetRef = useRef(false);
  const processingSignalsRef = useRef(false);
  const processedSignalIdsRef = useRef(new Set<string>());
  const observedServerCallRef = useRef(false);
  const terminatingRef = useRef(false);
  const disconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [connected, setConnected] = useState(false);
  const [muted, setMuted] = useState(false);
  const [videoEnabled, setVideoEnabled] = useState(true);
  const [busy, setBusy] = useState(false);
  const [callError, setCallError] = useState<string | null>(null);
  const [peerConnectionReady, setPeerConnectionReady] = useState(false);
  const [facingMode, setFacingMode] = useState<"user" | "environment">("user");
  const facingModeRef = useRef<"user" | "environment">("user");
  const [canFlipCamera, setCanFlipCamera] = useState(false);
  const [switchingCamera, setSwitchingCamera] = useState(false);
  const switchingCameraRef = useRef(false);
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const isSupported = Platform.OS === "web" && browserMediaDevices() !== null &&
    typeof RTCPeerConnection !== "undefined";

  const stopMedia = useCallback(() => {
    if (disconnectTimerRef.current) clearTimeout(disconnectTimerRef.current);
    disconnectTimerRef.current = null;
    peerConnectionRef.current?.close();
    peerConnectionRef.current = null;
    localStreamRef.current?.getTracks().forEach((track) => track.stop());
    localStreamRef.current = null;
    setLocalStream(null);
    setRemoteStream(null);
    setConnected(false);
    setPeerConnectionReady(false);
    switchingCameraRef.current = false;
    setSwitchingCamera(false);
    setCanFlipCamera(false);
    facingModeRef.current = "user";
    setFacingMode("user");
    remoteDescriptionSetRef.current = false;
    pendingLocalCandidatesRef.current = [];
    pendingRemoteCandidatesRef.current = [];
    processedSignalIdsRef.current.clear();
    observedServerCallRef.current = false;
    callRef.current = null;
  }, []);

  const endOnConnectionIssue = useCallback(async (
    reason: "failed" | "disconnected",
  ) => {
    const currentCall = callRef.current;
    if (!currentCall || terminatingRef.current) return;
    terminatingRef.current = true;
    try {
      await endCallMutation({ ...currentCall, endReason: reason });
    } catch (error) {
      setCallError(error instanceof Error ? error.message : "The call connection was lost.");
    } finally {
      stopMedia();
      setBusy(false);
      terminatingRef.current = false;
    }
  }, [endCallMutation, stopMedia]);

  const sendCandidate = useCallback(async (payload: string) => {
    const currentCall = callRef.current;
    if (!currentCall) {
      pendingLocalCandidatesRef.current.push(payload);
      return;
    }
    try {
      await sendIceCandidateMutation({
        ...currentCall,
        candidate: payload,
      });
    } catch (error) {
      setCallError(error instanceof Error ? error.message : "Could not send call signal.");
    }
  }, [sendIceCandidateMutation]);

  const flushLocalCandidates = useCallback(async () => {
    const pending = pendingLocalCandidatesRef.current.splice(0);
    for (const payload of pending) await sendCandidate(payload);
  }, [sendCandidate]);

  const flushRemoteCandidates = useCallback(async (pc: RTCPeerConnection) => {
    const pending = pendingRemoteCandidatesRef.current.splice(0);
    for (const candidate of pending) {
      try {
        await pc.addIceCandidate(candidate);
      } catch {
        // A stale candidate can be rejected after a peer restarts ICE.
      }
    }
  }, []);

  const createPeerConnection = useCallback((stream: MediaStream) => {
    const pc = new RTCPeerConnection({ iceServers: iceServers() });
    peerConnectionRef.current = pc;
    stream.getTracks().forEach((track) => pc.addTrack(track, stream));
    pc.onicecandidate = (event) => {
      if (event.candidate) {
        void sendCandidate(JSON.stringify(event.candidate.toJSON()));
      }
    };
    pc.ontrack = (event) => {
      const streamFromEvent = event.streams[0] ?? new MediaStream([event.track]);
      setRemoteStream(streamFromEvent);
    };
    pc.onconnectionstatechange = () => {
      const state = pc.connectionState;
      setConnected(state === "connected");
      if (disconnectTimerRef.current) clearTimeout(disconnectTimerRef.current);
      disconnectTimerRef.current = null;
      if (state === "failed") {
        void endOnConnectionIssue("failed");
      } else if (state === "disconnected") {
        disconnectTimerRef.current = setTimeout(() => {
          if (peerConnectionRef.current === pc && pc.connectionState === "disconnected") {
            void endOnConnectionIssue("disconnected");
          }
        }, CONNECTION_LOSS_GRACE_MS);
      }
    };
    setPeerConnectionReady(true);
    return pc;
  }, [endOnConnectionIssue, sendCandidate]);

  const requestLocalMedia = useCallback(async (callType: CallType) => {
    const devices = browserMediaDevices();
    if (!devices || typeof RTCPeerConnection === "undefined") {
      throw new Error("Calling requires a supported browser and a secure HTTPS connection.");
    }
    try {
      const blocked = await blockedMediaPermission(callType);
      if (blocked) throw new Error(blocked);
      const stream = await devices.getUserMedia({
        audio: true,
        video: callType === "video",
      });
      localStreamRef.current = stream;
      setLocalStream(stream);
      setVideoEnabled(callType === "video");
      setMuted(false);
      facingModeRef.current = "user";
      setFacingMode("user");
      if (callType === "video") {
        // Device labels are empty before permission, so count after the grant.
        void hasMultipleVideoInputs().then(setCanFlipCamera).catch(() => setCanFlipCamera(false));
      }
      return stream;
    } catch (error) {
      throw mediaError(error);
    }
  }, []);

  const startCall = useCallback(async (
    conversationId: Id<"conversations">,
    callType: CallType,
  ) => {
    if (busy) throw new Error("A call is already being started.");
    setBusy(true);
    setCallError(null);
    try {
      if (!isSupported) throw new Error("Calling requires a supported browser and a secure HTTPS connection.");
      const stream = await requestLocalMedia(callType);
      const pc = createPeerConnection(stream);
      callerRef.current = true;
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      if (!offer.sdp) throw new Error("The browser did not create a call offer.");
      const result = await startCallMutation({ conversationId, callType, offer: offer.sdp });
      callRef.current = { callId: result.callId, sessionId: result.sessionId };
      observedServerCallRef.current = true;
      await flushLocalCandidates();
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not start the call.";
      const pending = callRef.current;
      stopMedia();
      setCallError(message);
      if (pending) {
        // Do not leave the callee ringing when the caller never connected.
        try {
          await cancelCallMutation({ ...pending });
        } catch {
          // The call may already have ended or expired.
        }
      }
      throw new Error(message);
    } finally {
      setBusy(false);
    }
  }, [
    busy,
    cancelCallMutation,
    createPeerConnection,
    flushLocalCandidates,
    isSupported,
    requestLocalMedia,
    startCallMutation,
    stopMedia,
  ]);

  const acceptCall = useCallback(async (call: CallView) => {
    if (busy) return;
    setBusy(true);
    setCallError(null);
    try {
      if (!isSupported) throw new Error("Calling requires a supported browser and a secure HTTPS connection.");
      if (!call.offer) throw new Error("This call no longer has a valid offer.");
      callRef.current = { callId: call.id, sessionId: call.sessionId };
      callerRef.current = false;
      const stream = await requestLocalMedia(call.callType);
      const pc = createPeerConnection(stream);
      await pc.setRemoteDescription({ type: "offer", sdp: call.offer });
      remoteDescriptionSetRef.current = true;
      await flushRemoteCandidates(pc);
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      if (!answer.sdp) throw new Error("The browser did not create a call answer.");
      await acceptCallMutation({ ...callRef.current, answer: answer.sdp });
      await flushLocalCandidates();
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not answer the call.";
      const pending = callRef.current;
      setCallError(message);
      stopMedia();
      if (pending) {
        // A failed media/permission attempt must not leave the caller ringing.
        try {
          await rejectCallMutation({ ...pending });
        } catch {
          // The call may already have ended or expired.
        }
      }
      throw new Error(message);
    } finally {
      setBusy(false);
    }
  }, [
    acceptCallMutation,
    busy,
    createPeerConnection,
    flushLocalCandidates,
    flushRemoteCandidates,
    isSupported,
    rejectCallMutation,
    requestLocalMedia,
    stopMedia,
  ]);

  const finishCall = useCallback(async (reason: "completed" | "failed" | "disconnected" = "completed") => {
    if (terminatingRef.current) return;
    terminatingRef.current = true;
    const currentCall = callRef.current ??
      (activeCall ? { callId: activeCall.id, sessionId: activeCall.sessionId } : null);
    try {
      if (currentCall) {
        if (!activeCall) {
          await endCallMutation({ ...currentCall, endReason: reason });
        } else if (activeCall.status === "ringing" && activeCall.isCaller) {
          await cancelCallMutation(currentCall);
        } else if (activeCall.status === "ringing") {
          await rejectCallMutation(currentCall);
        } else {
          await endCallMutation({ ...currentCall, endReason: reason });
        }
      }
    } catch (error) {
      setCallError(error instanceof Error ? error.message : "Could not end the call.");
    } finally {
      stopMedia();
      setBusy(false);
      terminatingRef.current = false;
    }
  }, [
    activeCall,
    cancelCallMutation,
    endCallMutation,
    rejectCallMutation,
    stopMedia,
  ]);

  const toggleMute = useCallback(() => {
    const next = !muted;
    localStreamRef.current?.getAudioTracks().forEach((track) => { track.enabled = !next; });
    setMuted(next);
  }, [muted]);

  const toggleVideo = useCallback(() => {
    const next = !videoEnabled;
    localStreamRef.current?.getVideoTracks().forEach((track) => { track.enabled = next; });
    setVideoEnabled(next);
  }, [videoEnabled]);

  const showShortNotice = useCallback((message: string) => {
    setCallError(message);
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = setTimeout(() => setCallError(null), 4000);
  }, []);

  /**
   * Front/rear switch without renegotiation: get a new track, swap it on the
   * existing video sender and stop the old track. The audio track and the mute
   * state are never touched.
   */
  const switchCamera = useCallback(async () => {
    if (switchingCameraRef.current || busy) return;
    const stream = localStreamRef.current;
    const devices = browserMediaDevices();
    if (!stream || !devices || !videoEnabled) return;
    const previousTrack = stream.getVideoTracks()[0] ?? null;
    if (!previousTrack) return;
    const pc = peerConnectionRef.current;
    const sender = pc?.getSenders().find((candidate) => candidate.track?.kind === "video") ?? null;
    const nextFacing = facingModeRef.current === "user" ? "environment" : "user";
    switchingCameraRef.current = true;
    setSwitchingCamera(true);
    try {
      const opened = await devices.getUserMedia({
        video: { facingMode: { ideal: nextFacing } },
        audio: false,
      });
      const nextTrack = opened.getVideoTracks()[0];
      if (!nextTrack) throw new Error("No other camera is available on this device.");
      // Some Android devices cannot open both cameras at once.
      previousTrack.stop();
      if (sender) await sender.replaceTrack(nextTrack);
      const nextStream = new MediaStream();
      stream.getAudioTracks().forEach((track) => nextStream.addTrack(track));
      nextStream.addTrack(nextTrack);
      localStreamRef.current = nextStream;
      setLocalStream(nextStream);
      facingModeRef.current = nextFacing;
      setFacingMode(nextFacing);
    } catch (error) {
      // Put the previous camera back so the call keeps its video.
      try {
        const restored = await devices.getUserMedia({
          video: { facingMode: { ideal: facingModeRef.current } },
          audio: false,
        });
        const restoredTrack = restored.getVideoTracks()[0];
        if (restoredTrack) {
          if (sender) await sender.replaceTrack(restoredTrack);
          const restoredStream = new MediaStream();
          stream.getAudioTracks().forEach((track) => restoredStream.addTrack(track));
          restoredStream.addTrack(restoredTrack);
          localStreamRef.current = restoredStream;
          setLocalStream(restoredStream);
        }
      } catch {
        // Keep the message below; the audio side of the call is unaffected.
      }
      showShortNotice(error instanceof Error ? error.message : "Could not switch cameras.");
    } finally {
      switchingCameraRef.current = false;
      setSwitchingCamera(false);
    }
  }, [busy, showShortNotice, videoEnabled]);

  useEffect(() => {
    if (!activeCall) {
      if (observedServerCallRef.current && callRef.current) stopMedia();
      return;
    }
    if (callRef.current?.callId === activeCall.id) observedServerCallRef.current = true;
  }, [activeCall, stopMedia]);

  useEffect(() => {
    if (!activeCall || !signals?.length || !peerConnectionReady || processingSignalsRef.current) return;
    const pc = peerConnectionRef.current;
    if (!pc) return;
    const pending = signals.filter((signal: any) => !processedSignalIdsRef.current.has(String(signal._id)));
    if (!pending.length) return;
    processingSignalsRef.current = true;
    void (async () => {
      const processed: typeof pending = [];
      try {
        for (const signal of pending) {
          if (signal.type === "answer" && activeCall.isCaller && !remoteDescriptionSetRef.current) {
            await pc.setRemoteDescription({ type: "answer", sdp: signal.payload });
            remoteDescriptionSetRef.current = true;
            await flushRemoteCandidates(pc);
          } else if (signal.type === "ice-candidate") {
            let candidate: RTCIceCandidateInit;
            try {
              candidate = JSON.parse(signal.payload) as RTCIceCandidateInit;
            } catch {
              processed.push(signal);
              continue;
            }
            if (remoteDescriptionSetRef.current) {
              try {
                await pc.addIceCandidate(candidate);
              } catch {
                // Expired candidates are discarded instead of replayed forever.
              }
            } else {
              pendingRemoteCandidatesRef.current.push(candidate);
            }
          }
          processed.push(signal);
        }
        if (processed.length) {
          processed.forEach((signal: any) => processedSignalIdsRef.current.add(String(signal._id)));
          await acknowledgeSignalsMutation({
            callId: activeCall.id,
            sessionId: activeCall.sessionId,
            signalIds: processed.map((signal: any) => signal._id),
          });
        }
      } catch (error) {
        processed.forEach((signal: any) => processedSignalIdsRef.current.delete(String(signal._id)));
        setCallError(error instanceof Error ? error.message : "Could not process call signaling.");
      } finally {
        processingSignalsRef.current = false;
      }
    })();
  }, [activeCall, acknowledgeSignalsMutation, flushRemoteCandidates, peerConnectionReady, signals]);

  useEffect(() => {
    if (!activeCall || activeCall.status !== "active") return;
    const payload = { callId: activeCall.id, sessionId: activeCall.sessionId };
    const heartbeat = () => {
      void heartbeatMutation(payload).catch((error: unknown) => {
        setCallError(error instanceof Error ? error.message : "Call connection heartbeat failed.");
      });
    };
    heartbeat();
    const timer = setInterval(heartbeat, 8_000);
    return () => clearInterval(timer);
  }, [activeCall, heartbeatMutation]);

  useEffect(() => {
    if (userId) return;
    const timer = setTimeout(stopMedia, 0);
    return () => clearTimeout(timer);
  }, [stopMedia, userId]);

  useEffect(() => () => {
    if (disconnectTimerRef.current) clearTimeout(disconnectTimerRef.current);
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    peerConnectionRef.current?.close();
    localStreamRef.current?.getTracks().forEach((track) => track.stop());
  }, []);

  return {
    activeCall,
    incomingCall: activeCall?.status === "ringing" && !activeCall.isCaller ? activeCall : null,
    outgoingCall: activeCall?.status === "ringing" && activeCall.isCaller ? activeCall : null,
    isSupported,
    busy,
    callError,
    localStream,
    remoteStream,
    connected,
    muted,
    videoEnabled,
    facingMode,
    canFlipCamera,
    switchingCamera,
    startCall,
    acceptCall,
    finishCall,
    toggleMute,
    toggleVideo,
    switchCamera,
  };
}
