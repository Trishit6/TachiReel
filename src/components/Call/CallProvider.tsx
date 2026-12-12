import { createContext, useContext, type PropsWithChildren } from "react";
import { useCall } from "../../hooks/useCall";
import { ActiveCall } from "./ActiveCall";
import { IncomingCall } from "./IncomingCall";
import { OutgoingCall } from "./OutgoingCall";

type CallContextValue = ReturnType<typeof useCall>;

const CallContext = createContext<CallContextValue | null>(null);

export function CallProvider({ children }: PropsWithChildren) {
  const call = useCall();
  const incomingCall = call.incomingCall;

  return (
    <CallContext.Provider value={call}>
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
