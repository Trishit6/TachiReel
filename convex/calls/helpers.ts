import { ConvexError } from "convex/values";
import { areBlocked } from "../lib/guards";

export { MAX_ICE_CANDIDATE_LENGTH, validateIceCandidate, validateSdp } from "./validation";

export const MAX_UNPROCESSED_SIGNALS = 100;
export const MAX_SIGNALS_PER_WINDOW = 200;
export const RATE_LIMIT_WINDOW_MS = 10_000;
export const RINGING_TIMEOUT_MS = 45_000;
export const HEARTBEAT_TIMEOUT_MS = 20_000;

export function isCallEligibleUser(user: any): boolean {
  return user?.account_status === "active" &&
    (!user.is_minor || user.guardian_consent_status === "verified" ||
      user.guardian_consent_status === "not_required");
}

export function assertActiveUser(user: any): void {
  if (!isCallEligibleUser(user)) {
    if (user?.account_status !== "active") throw new ConvexError("ACCOUNT_UNAVAILABLE");
    throw new ConvexError("GUARDIAN_CONSENT_REQUIRED");
  }
}

export async function assertConversationPeer(
  ctx: any,
  caller: any,
  conversationId: any,
): Promise<any> {
  const conversation = await ctx.db.get(conversationId);
  if (!conversation || conversation.member_ids.length !== 2) {
    throw new ConvexError("CONVERSATION_UNAVAILABLE");
  }
  if (!conversation.member_ids.some((id: any) => String(id) === String(caller._id))) {
    throw new ConvexError("FORBIDDEN");
  }
  const peerId = conversation.member_ids.find((id: any) => String(id) !== String(caller._id));
  const peer = peerId ? await ctx.db.get(peerId) : null;
  if (!peer || peer.account_status !== "active") throw new ConvexError("PEER_UNAVAILABLE");
  if (peer.is_minor && peer.guardian_consent_status !== "verified" &&
      peer.guardian_consent_status !== "not_required") {
    throw new ConvexError("PEER_UNAVAILABLE");
  }
  if (await areBlocked(ctx, caller._id, peer._id)) throw new ConvexError("BLOCKED");
  return peer;
}

export async function requireCallParticipant(
  ctx: any,
  callId: any,
  sessionId: string,
  userId: any,
): Promise<any> {
  const call = await ctx.db.get(callId);
  if (!call || call.sessionId !== sessionId || !call.callerId || !call.calleeId) {
    throw new ConvexError("CALL_NOT_FOUND");
  }
  if (String(call.callerId) !== String(userId) && String(call.calleeId) !== String(userId)) {
    throw new ConvexError("FORBIDDEN");
  }
  const now = Date.now();
  if (call.status === "ringing" && now - call.createdAt > RINGING_TIMEOUT_MS) {
    throw new ConvexError("CALL_EXPIRED");
  }
  if (call.status === "active" &&
      (typeof call.lastCallerHeartbeat !== "number" ||
       typeof call.lastCalleeHeartbeat !== "number" ||
       now - call.lastCallerHeartbeat > HEARTBEAT_TIMEOUT_MS ||
       now - call.lastCalleeHeartbeat > HEARTBEAT_TIMEOUT_MS)) {
    throw new ConvexError("CALL_EXPIRED");
  }
  return call;
}

export async function enforceSignalLimits(
  ctx: any,
  call: any,
  recipientId: any,
): Promise<void> {
  const now = Date.now();
  const recent = await ctx.db
    .query("call_signals")
    .withIndex("by_call_created", (q: any) =>
      q.eq("callId", call._id).gte("createdAt", now - RATE_LIMIT_WINDOW_MS),
    )
    .take(MAX_SIGNALS_PER_WINDOW + 1);
  if (recent.length >= MAX_SIGNALS_PER_WINDOW) {
    throw new ConvexError("RATE_LIMIT_EXCEEDED");
  }

  const unprocessed = await ctx.db
    .query("call_signals")
    .withIndex("by_call_recipient_unprocessed", (q: any) =>
      q.eq("callId", call._id).eq("recipientId", recipientId).eq("processedAt", undefined),
    )
    .take(MAX_UNPROCESSED_SIGNALS + 1);
  if (unprocessed.length >= MAX_UNPROCESSED_SIGNALS) {
    throw new ConvexError("SIGNAL_QUEUE_FULL");
  }
}

export function isOpenCall(call: any): boolean {
  return call.status === "ringing" || call.status === "active";
}
