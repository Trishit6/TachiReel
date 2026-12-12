import { ConvexError, v } from "convex/values";
import { mutation } from "../_generated/server";
import { internal } from "../_generated/api";
import { requireUser } from "../lib/guards";
import {
  assertActiveUser,
  assertConversationPeer,
  enforceSignalLimits,
  isOpenCall,
  MAX_ICE_CANDIDATE_LENGTH,
  requireCallParticipant,
  validateIceCandidate,
  validateSdp,
} from "./helpers";

const endReasonValidator = v.union(
  v.literal("completed"),
  v.literal("declined"),
  v.literal("missed"),
  v.literal("disconnected"),
  v.literal("cancelled"),
  v.literal("failed"),
  v.literal("expired"),
);

async function assertNoOpenCalls(ctx: any, userId: any): Promise<void> {
  for (const status of ["ringing", "active"] as const) {
    const asCaller = await ctx.db
      .query("calls")
      .withIndex("by_caller_status", (q: any) =>
        q.eq("callerId", userId).eq("status", status),
      )
      .take(1);
    const asCallee = await ctx.db
      .query("calls")
      .withIndex("by_callee_status", (q: any) =>
        q.eq("calleeId", userId).eq("status", status),
      )
      .take(1);
    if (asCaller.length || asCallee.length) throw new ConvexError("CALL_ALREADY_IN_PROGRESS");
  }
}

export const startCall = mutation({
  args: {
    conversationId: v.id("conversations"),
    callType: v.union(v.literal("audio"), v.literal("video")),
    offer: v.string(),
  },
  returns: v.object({ callId: v.id("calls"), sessionId: v.string() }),
  handler: async (ctx, args) => {
    const caller = await requireUser(ctx);
    assertActiveUser(caller);
    if (!validateSdp(args.offer)) throw new ConvexError("INVALID_OFFER");

    const callee = await assertConversationPeer(ctx, caller, args.conversationId);
    await assertNoOpenCalls(ctx, caller._id);
    await assertNoOpenCalls(ctx, callee._id);

    const now = Date.now();
    const callId = await ctx.db.insert("calls", {
      callerId: caller._id,
      calleeId: callee._id,
      conversationId: args.conversationId,
      sessionId: "pending",
      status: "ringing",
      callType: args.callType,
      offer: args.offer,
      createdAt: now,
      updatedAt: now,
      lastCallerHeartbeat: now,
    });
    const sessionId = String(callId);
    await ctx.db.patch(callId, { sessionId });

    const call = { _id: callId, sessionId };
    await enforceSignalLimits(ctx, call, callee._id);
    await ctx.db.insert("call_signals", {
      callId,
      senderId: caller._id,
      recipientId: callee._id,
      sessionId,
      type: "offer",
      payload: args.offer,
      createdAt: now,
    });
    // Wake the callee even when the app is backgrounded. The in-app overlay
    // appears from the active-call subscription once the app opens.
    await ctx.scheduler.runAfter(0, internal.pushActions.sendExpoPush, {
      userId: callee._id,
      title: caller.display_name ?? (caller.username ? `@${caller.username}` : "Someone"),
      body: args.callType === "video" ? "Incoming video call" : "Incoming voice call",
      kind: "call",
      target: String(args.conversationId),
    });
    return { callId, sessionId };
  },
});

export const acceptCall = mutation({
  args: { callId: v.id("calls"), sessionId: v.string(), answer: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    assertActiveUser(user);
    if (!validateSdp(args.answer)) throw new ConvexError("INVALID_ANSWER");
    const call = await requireCallParticipant(ctx, args.callId, args.sessionId, user._id);
    if (String(call.calleeId) !== String(user._id)) throw new ConvexError("FORBIDDEN");
    if (call.status !== "ringing") throw new ConvexError("CALL_NOT_RINGING");
    const now = Date.now();

    await enforceSignalLimits(ctx, call, call.callerId);
    await ctx.db.patch(args.callId, {
      status: "active",
      answer: args.answer,
      acceptedAt: now,
      updatedAt: now,
      lastCalleeHeartbeat: now,
    });
    await ctx.db.insert("call_signals", {
      callId: args.callId,
      senderId: user._id,
      recipientId: call.callerId,
      sessionId: args.sessionId,
      type: "answer",
      payload: args.answer,
      createdAt: now,
    });
    return null;
  },
});

export const rejectCall = mutation({
  args: { callId: v.id("calls"), sessionId: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    assertActiveUser(user);
    const call = await requireCallParticipant(ctx, args.callId, args.sessionId, user._id);
    if (String(call.calleeId) !== String(user._id)) throw new ConvexError("FORBIDDEN");
    if (call.status !== "ringing") throw new ConvexError("CALL_NOT_RINGING");
    const now = Date.now();
    await ctx.db.patch(args.callId, {
      status: "ended",
      endReason: "declined",
      endedAt: now,
      updatedAt: now,
      offer: undefined,
      answer: undefined,
    });
    return null;
  },
});

export const cancelCall = mutation({
  args: { callId: v.id("calls"), sessionId: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    const call = await requireCallParticipant(ctx, args.callId, args.sessionId, user._id);
    if (String(call.callerId) !== String(user._id)) throw new ConvexError("FORBIDDEN");
    if (call.status !== "ringing") throw new ConvexError("CALL_NOT_RINGING");
    const now = Date.now();
    await ctx.db.patch(args.callId, {
      status: "ended",
      endReason: "cancelled",
      endedAt: now,
      updatedAt: now,
      offer: undefined,
      answer: undefined,
    });
    return null;
  },
});

export const endCall = mutation({
  args: {
    callId: v.id("calls"),
    sessionId: v.string(),
    endReason: v.optional(endReasonValidator),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    const call = await requireCallParticipant(ctx, args.callId, args.sessionId, user._id);
    if (!isOpenCall(call)) return null;
    const now = Date.now();
    await ctx.db.patch(args.callId, {
      status: "ended",
      endReason: args.endReason ?? "completed",
      endedAt: now,
      updatedAt: now,
      offer: undefined,
      answer: undefined,
    });
    return null;
  },
});

export const sendIceCandidate = mutation({
  args: {
    callId: v.id("calls"),
    sessionId: v.string(),
    candidate: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    assertActiveUser(user);
    const call = await requireCallParticipant(ctx, args.callId, args.sessionId, user._id);
    if (!isOpenCall(call)) throw new ConvexError("CALL_NOT_ACTIVE");
    if (args.candidate.length > MAX_ICE_CANDIDATE_LENGTH ||
        !validateIceCandidate(args.candidate)) {
      throw new ConvexError("INVALID_ICE_CANDIDATE");
    }

    const recipientId = String(call.callerId) === String(user._id)
      ? call.calleeId
      : call.callerId;
    await enforceSignalLimits(ctx, call, recipientId);
    await ctx.db.insert("call_signals", {
      callId: args.callId,
      senderId: user._id,
      recipientId,
      sessionId: args.sessionId,
      type: "ice-candidate",
      payload: args.candidate,
      createdAt: Date.now(),
    });
    return null;
  },
});

export const heartbeat = mutation({
  args: { callId: v.id("calls"), sessionId: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    assertActiveUser(user);
    const call = await requireCallParticipant(ctx, args.callId, args.sessionId, user._id);
    if (call.status !== "active") throw new ConvexError("CALL_NOT_ACTIVE");
    const now = Date.now();
    const isCaller = String(call.callerId) === String(user._id);
    // Clients heartbeat faster than the call needs; skip patches that would
    // only rewrite the same timestamp and cause avoidable conflict retries.
    const lastHeartbeat = (isCaller ? call.lastCallerHeartbeat : call.lastCalleeHeartbeat) ?? 0;
    if (now - lastHeartbeat < 4000) return null;
    await ctx.db.patch(args.callId, isCaller
      ? { lastCallerHeartbeat: now, updatedAt: now }
      : { lastCalleeHeartbeat: now, updatedAt: now });
    return null;
  },
});

export const acknowledgeSignals = mutation({
  args: {
    callId: v.id("calls"),
    sessionId: v.string(),
    signalIds: v.array(v.id("call_signals")),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    if (args.signalIds.length > 100) throw new ConvexError("TOO_MANY_SIGNALS");
    const user = await requireUser(ctx);
    assertActiveUser(user);
    await requireCallParticipant(ctx, args.callId, args.sessionId, user._id);
    const now = Date.now();
    for (const signalId of args.signalIds) {
      const signal = await ctx.db.get(signalId);
      if (!signal || signal.callId !== args.callId ||
          signal.sessionId !== args.sessionId ||
          String(signal.recipientId) !== String(user._id)) {
        throw new ConvexError("FORBIDDEN");
      }
      if (signal.processedAt === undefined) {
        await ctx.db.patch(signalId, { processedAt: now });
      }
    }
    return null;
  },
});
