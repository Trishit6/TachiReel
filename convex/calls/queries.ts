import { query } from "../_generated/server";
import { v } from "convex/values";
import type { Id } from "../_generated/dataModel";
import { areBlocked, avatarUrlFor, requireUser, requireUserOrNull } from "../lib/guards";
import { isCallEligibleUser, isOpenCall, requireCallParticipant } from "./helpers";

async function callPeer(ctx: any, call: any, userId: any) {
  const isCaller = String(call.callerId) === String(userId);
  const peer = await ctx.db.get(isCaller ? call.calleeId : call.callerId);
  if (!peer || !isCallEligibleUser(peer) ||
      await areBlocked(ctx, userId, peer._id)) return null;
  return {
    id: call._id,
    sessionId: call.sessionId,
    conversationId: call.conversationId ?? null,
    callerId: call.callerId,
    calleeId: call.calleeId,
    callType: call.callType,
    status: call.status,
    offer: call.offer ?? null,
    answer: call.answer ?? null,
    createdAt: call.createdAt,
    acceptedAt: call.acceptedAt ?? null,
    endedAt: call.endedAt ?? null,
    endReason: call.endReason ?? null,
    isCaller,
    peer: peer ? {
      displayName: peer.display_name ?? peer.username ?? "Someone",
      username: peer.username ?? "",
      avatarUrl: await avatarUrlFor(ctx, peer),
    } : {
      displayName: "Someone",
      username: "",
      avatarUrl: null,
    },
  };
}

export const getIncomingCall = query({
  args: {},
  handler: async (ctx) => {
    const user = await requireUserOrNull(ctx);
    if (!user || !isCallEligibleUser(user)) return null;
    const calls = await ctx.db
      .query("calls")
      .withIndex("by_callee_status", (q) =>
        q.eq("calleeId", user._id).eq("status", "ringing"),
      )
      .order("desc")
      .take(1);
    const call = calls[0];
    if (!call?.callerId || !call.sessionId || !call.callType || !call.offer) return null;
    return await callPeer(ctx, call, user._id);
  },
});

export const getActiveCall = query({
  args: {},
  handler: async (ctx) => {
    const user = await requireUserOrNull(ctx);
    if (!user || !isCallEligibleUser(user)) return null;
    const [outgoing, incoming] = await Promise.all([
      ctx.db.query("calls")
        .withIndex("by_caller_status", (q) => q.eq("callerId", user._id).eq("status", "ringing"))
        .order("desc")
        .take(1),
      ctx.db.query("calls")
        .withIndex("by_callee_status", (q) => q.eq("calleeId", user._id).eq("status", "ringing"))
        .order("desc")
        .take(1),
    ]);
    const activeOutgoing = await ctx.db.query("calls")
      .withIndex("by_caller_status", (q) => q.eq("callerId", user._id).eq("status", "active"))
      .order("desc")
      .take(1);
    const activeIncoming = await ctx.db.query("calls")
      .withIndex("by_callee_status", (q) => q.eq("calleeId", user._id).eq("status", "active"))
      .order("desc")
      .take(1);
    const call = [...outgoing, ...incoming, ...activeOutgoing, ...activeIncoming]
      .filter((row) => row.callerId && row.calleeId && row.sessionId && row.callType && isOpenCall(row))
      .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))[0];
    return call ? await callPeer(ctx, call, user._id) : null;
  },
});

export const getCall = query({
  args: { callId: v.id("calls"), sessionId: v.string() },
  handler: async (ctx, args) => {
    const user = await requireUserOrNull(ctx);
    if (!user || !isCallEligibleUser(user)) return null;
    const call = await ctx.db.get(args.callId);
    if (!call || call.sessionId !== args.sessionId ||
        (String(call.callerId) !== String(user._id) &&
         String(call.calleeId) !== String(user._id))) {
      return null;
    }
    return await callPeer(ctx, call, user._id);
  },
});

export const getUnprocessedSignals = query({
  args: { callId: v.id("calls"), sessionId: v.string() },
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    if (!isCallEligibleUser(user)) return [];
    const call = await requireCallParticipant(ctx, args.callId, args.sessionId, user._id);
    if (!isOpenCall(call)) return [];
    const peerId = String(call.callerId) === String(user._id) ? call.calleeId : call.callerId;
    if (!peerId) return [];
    const peer = await ctx.db.get(peerId as Id<"users">);
    if (!peer || !isCallEligibleUser(peer) ||
        await areBlocked(ctx, user._id, peer._id)) {
      return [];
    }
    return await ctx.db.query("call_signals")
      .withIndex("by_call_recipient_unprocessed", (q) =>
        q.eq("callId", call._id)
          .eq("recipientId", user._id)
          .eq("processedAt", undefined),
      )
      .order("asc")
      .take(100);
  },
});
