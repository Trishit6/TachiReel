import { createContext, useContext, useEffect, useState, type PropsWithChildren } from "react";
import { AppState } from "react-native";
import { useCall } from "../../hooks/useCall";
import { startRingtone, stopRingtone } from "../../lib/ringtone";
import { ActiveCall } from "./ActiveCall";
import { IncomingCall } from "./IncomingCall";
import { OutgoingCall } from "./OutgoingCall";

type CallContextValue = ReturnType<typeof useCall>;

const CallContext = createContext<CallContextValue | null>(null);

/**
 * Rings while an incoming call waits, but only while the app is foregrounded.
 * The ring stops the moment the call is answered, declined or missed.
 */
function IncomingCallRingtone({ active }: { active: boolean }) {
  const [appActive, setAppActive] = useState(() => AppState.currentState === "active");

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      setAppActive(state === "active");
    });
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    if (!active || !appActive) {
      stopRingtone();
      return;
    }
    startRingtone();
    return () => stopRingtone();
  }, [active, appActive]);

  return null;
}

export function CallProvider({ children }: PropsWithChildren) {
  const call = useCall();
  const incomingCall = call.incomingCall;

  return (
    <CallContext.Provider value={call}>
      <IncomingCallRingtone active={Boolean(incomingCall)} />
      {children}
      {incomingCall ? (
        <IncomingCall
          call={incomingCall}
          busy={call.busy}
          supported={call.isSupported}
          onAccept={() => call.acceptCall(incomingCall)}
          onDecline={() => call.finishCall("completed")}
        />
      ) : null}
      {call.outgoingCall ? (
        <OutgoingCall
          call={call.outgoingCall}
          error={call.callError}
          localStream={call.localStream}
          facingMode={call.facingMode}
          onCancel={() => call.finishCall("completed")}
        />
      ) : null}
      {call.activeCall?.status === "active" ? (
        <ActiveCall call={call.activeCall} callState={call} />
      ) : null}
    </CallContext.Provider>
  );
}

export function useCallContext(): CallContextValue {
  const context = useContext(CallContext);
  if (!context) throw new Error("useCallContext must be used within a CallProvider");
  return context;
}
