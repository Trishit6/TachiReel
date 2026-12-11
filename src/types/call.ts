import type { Id } from "../../convex/_generated/dataModel";

export type CallType = "audio" | "video";
export type CallStatus = "ringing" | "active" | "ended";
export type CallEndReason =
  | "completed"
  | "declined"
  | "missed"
  | "disconnected"
  | "cancelled"
  | "failed"
  | "expired";

export interface CallView {
  id: Id<"calls">;
  sessionId: string;
  conversationId: Id<"conversations"> | null;
  callerId: Id<"users">;
  calleeId: Id<"users">;
  callType: CallType;
  status: CallStatus;
  offer: string | null;
  answer: string | null;
  createdAt: number;
  acceptedAt: number | null;
  endedAt: number | null;
  endReason: CallEndReason | null;
  isCaller: boolean;
  peer: {
    displayName: string;
    username: string;
    avatarUrl: string | null;
  };
}
