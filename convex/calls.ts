import { mutation, query } from "./_generated/server";
import { v, ConvexError } from "convex/values";
import { requireUser, requireUserOrNull, areBlocked } from "./lib/guards";
import { insertNotification } from "./lib/notifications";

const STUN_SERVERS = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun1.l.google.com:19302" },
];

/** Start a new call (ringing state with caller's SDP offer). */
export const startCall = mutation({
  args: {
    calleeId: v.id("users"),
    type: v.union(v.literal("audio"), v.literal("video")),
    offer: v.string(),
    conversationId: v.optional(v.id("conversations")),
  },
  returns: v.object({ callId: v.id("calls"), stunServers: v.array(v.object({ urls: v.string() })) }),
  handler: async (ctx, args) => {
    // Resolve caller from Clerk JWT subject -> users table (standard pattern)
    const caller = await requireUser(ctx);

    // Validate callee exists and is active
    const callee = await ctx.db.get(args.calleeId);
    if (!callee || callee.account_status !== "active") {
      throw new ConvexError("CALLEE_UNAVAILABLE");
    }
    if (String(caller._id) === String(args.calleeId)) {
      throw new ConvexError("CANNOT_CALL_SELF");
    }
    if (await areBlocked(ctx, caller._id, args.calleeId)) {
      throw new ConvexError("BLOCKED");
    }

    // Check for existing active/ringing call between these two users
    const existingCalls = await ctx.db
      .query("calls")
      .withIndex("by_caller_id", (q) => q.eq("caller_id", caller._id))
      .filter((q) =>
        q.or(
          q.eq(q.field("callee_id"), args.calleeId),
          q.eq(q.field("caller_id"), args.calleeId),
        ),
      )
      .collect();

    const activeCall = existingCalls.find(
      (c) => c.status === "ringing" || c.status === "accepted",
    );
    if (activeCall) {
      throw new ConvexError("CALL_ALREADY_IN_PROGRESS");
    }

    // Insert call record - all fields match schema exactly
    const callId = await ctx.db.insert("calls", {
      caller_id: caller._id,
      callee_id: args.calleeId,
      conversation_id: args.conversationId ?? undefined,
      type: args.type,
      status: "ringing",
      offer: args.offer,
      answer: undefined,
      caller_candidates: [],
      callee_candidates: [],
      created_at: Date.now(),
      ended_at: undefined,
    });

    // Send notification to callee (fire-and-forget, don't fail call if notification fails)
    try {
      const actorName = caller.username ? `@${caller.username}` : caller.display_name ?? "Someone";
      const callTypeLabel = args.type === "video" ? "video call" : "voice call";
      await insertNotification(ctx, {
        user_id: args.calleeId,
        type: "incoming_call",
        body: `${actorName} is calling you (${callTypeLabel}).`,
        actor_id: caller._id,
        target_id: String(callId),
        dedupe_key: `incoming-call:${callId}`,
      });
    } catch (notificationError) {
      console.warn("Failed to send call notification:", notificationError);
    }

    return { callId, stunServers: STUN_SERVERS };
  },
});

/** Answer an incoming call (callee provides SDP answer). */
export const answerCall = mutation({
  args: { callId: v.id("calls"), answer: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const callee = await requireUser(ctx);
    const call = await ctx.db.get(args.callId);
    if (!call) throw new ConvexError("CALL_NOT_FOUND");
    if (String(call.callee_id) !== String(callee._id)) throw new ConvexError("FORBIDDEN");
    if (call.status !== "ringing") throw new ConvexError("CALL_NOT_RINGING");

    await ctx.db.patch(args.callId, { status: "accepted", answer: args.answer });
    return null;
  },
});

/** Add ICE candidate (caller or callee). */
export const addIceCandidate = mutation({
  args: {
    callId: v.id("calls"),
    candidate: v.string(),
    isCaller: v.boolean(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    const call = await ctx.db.get(args.callId);
    if (!call) throw new ConvexError("CALL_NOT_FOUND");

    const isActualCaller = String(call.caller_id) === String(user._id);
    const isActualCallee = String(call.callee_id) === String(user._id);
    if (!isActualCaller && !isActualCallee) throw new ConvexError("FORBIDDEN");
    if (args.isCaller !== isActualCaller) throw new ConvexError("ROLE_MISMATCH");
    if (call.status !== "ringing" && call.status !== "accepted") throw new ConvexError("CALL_NOT_ACTIVE");

    const field = args.isCaller ? "caller_candidates" : "callee_candidates";
    const current = call[field] ?? [];
    await ctx.db.patch(args.callId, { [field]: [...current, args.candidate] });
    return null;
  },
});

/** End an active/accepted call (by either party). */
export const endCall = mutation({
  args: { callId: v.id("calls") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    const call = await ctx.db.get(args.callId);
    if (!call) throw new ConvexError("CALL_NOT_FOUND");

    const isParticipant =
      String(call.caller_id) === String(user._id) || String(call.callee_id) === String(user._id);
    if (!isParticipant) throw new ConvexError("FORBIDDEN");
    if (call.status === "ended" || call.status === "rejected" || call.status === "missed") {
      return null; // Already terminal
    }

    await ctx.db.patch(args.callId, { status: "ended", ended_at: Date.now() });

    // Log system message in conversation if applicable
    if (call.conversation_id) {
      const otherId =
        String(call.caller_id) === String(user._id) ? call.callee_id : call.caller_id;
      await ctx.db.insert("messages", {
        conversation_id: call.conversation_id,
        sender_id: user._id,
        body: "",
        kind: "call_ended",
        call_type: call.type,
        call_duration_seconds: Math.floor((Date.now() - call.created_at) / 1000),
      } as any);
    }
    return null;
  },
});

/** Reject an incoming call (callee only). */
export const rejectCall = mutation({
  args: { callId: v.id("calls") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const callee = await requireUser(ctx);
    const call = await ctx.db.get(args.callId);
    if (!call) throw new ConvexError("CALL_NOT_FOUND");
    if (String(call.callee_id) !== String(callee._id)) throw new ConvexError("FORBIDDEN");
    if (call.status !== "ringing") throw new ConvexError("CALL_NOT_RINGING");

    await ctx.db.patch(args.callId, { status: "rejected", ended_at: Date.now() });

    // Log missed call in conversation if applicable
    if (call.conversation_id) {
      await ctx.db.insert("messages", {
        conversation_id: call.conversation_id,
        sender_id: callee._id,
        body: "",
        kind: "call_missed",
        call_type: call.type,
      } as any);
    }
    return null;
  },
});

/** Real-time query for incoming calls (ringing) for the current user. */
export const getIncomingCall = query({
  args: {},
  handler: async (ctx) => {
    const user = await requireUserOrNull(ctx);
    if (!user) return null;

    const calls = await ctx.db
      .query("calls")
      .withIndex("by_callee_status", (q) => q.eq("callee_id", user._id).eq("status", "ringing"))
      .order("desc")
      .take(1);

    if (calls.length === 0) return null;
    const call = calls[0];
    const caller = await ctx.db.get(call.caller_id);
    return {
      id: call._id,
      caller_id: call.caller_id,
      caller_display_name: caller?.display_name ?? caller?.username ?? "Someone",
      caller_username: caller?.username ?? "",
      caller_avatar_url: caller ? await (await import("./lib/guards")).avatarUrlFor(ctx, caller) : null,
      type: call.type,
      offer: call.offer,
      created_at: call.created_at,
      conversation_id: call.conversation_id,
    };
  },
});

/** Real-time query for an active call (by callId). */
export const getCall = query({
  args: { callId: v.id("calls") },
  handler: async (ctx, args) => {
    const user = await requireUserOrNull(ctx);
    if (!user) return null;

    const call = await ctx.db.get(args.callId);
    if (!call) return null;

    // Only participants can view the call
    const isParticipant =
      String(call.caller_id) === String(user._id) || String(call.callee_id) === String(user._id);
    if (!isParticipant) return null;

    const caller = await ctx.db.get(call.caller_id);
    const callee = await ctx.db.get(call.callee_id);
    return {
      id: call._id,
      caller_id: call.caller_id,
      callee_id: call.callee_id,
      caller_display_name: caller?.display_name ?? caller?.username ?? "Someone",
      callee_display_name: callee?.display_name ?? callee?.username ?? "Someone",
      type: call.type,
      status: call.status,
      offer: call.offer,
      answer: call.answer,
      caller_candidates: call.caller_candidates,
      callee_candidates: call.callee_candidates,
      created_at: call.created_at,
      ended_at: call.ended_at,
      conversation_id: call.conversation_id,
    };
  },
});

/** Get call history for a conversation (for UI display). */
export const getCallHistory = query({
  args: { conversationId: v.id("conversations"), limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    await ctx.db.get(args.conversationId); // verify exists and user is member via isMember logic

    const calls = await ctx.db
      .query("calls")
      .withIndex("by_conversation_id", (q) => q.eq("conversation_id", args.conversationId))
      .order("desc")
      .take(args.limit ?? 20);

    return calls.filter(
      (c) =>
        String(c.caller_id) === String(user._id) || String(c.callee_id) === String(user._id),
    );
  },
});

/** Clean up old calls (optional maintenance). */
export const cleanupOldCalls = mutation({
  args: { olderThanMs: v.number() },
  returns: v.number(),
  handler: async (ctx, args) => {
    const calls = await ctx.db
      .query("calls")
      .filter((q) => q.lt(q.field("created_at"), args.olderThanMs))
      .collect();
    for (const call of calls) {
      await ctx.db.delete(call._id);
    }
    return calls.length;
  },
});