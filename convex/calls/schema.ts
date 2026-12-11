import { defineTable } from "convex/server";
import { v } from "convex/values";

const callStatus = v.union(
  v.literal("ringing"),
  v.literal("active"),
  v.literal("ended"),
);

const endReason = v.union(
  v.literal("completed"),
  v.literal("declined"),
  v.literal("missed"),
  v.literal("disconnected"),
  v.literal("cancelled"),
  v.literal("failed"),
  v.literal("expired"),
);

export const callsTable = defineTable({
  callerId: v.id("users"),
  calleeId: v.id("users"),
  conversationId: v.optional(v.id("conversations")),
  sessionId: v.string(),
  status: callStatus,
  callType: v.union(v.literal("audio"), v.literal("video")),
  offer: v.optional(v.string()),
  answer: v.optional(v.string()),
  createdAt: v.number(),
  updatedAt: v.number(),
  acceptedAt: v.optional(v.number()),
  endedAt: v.optional(v.number()),
  lastCallerHeartbeat: v.number(),
  lastCalleeHeartbeat: v.optional(v.number()),
  endReason: v.optional(endReason),
  signalsCleanedAt: v.optional(v.number()),
})
  .index("by_callee_status", ["calleeId", "status"])
  .index("by_caller_status", ["callerId", "status"])
  .index("by_session", ["sessionId"])
  .index("by_ringing_created", ["status", "createdAt"])
  .index("by_active_caller_heartbeat", ["status", "lastCallerHeartbeat"])
  .index("by_active_callee_heartbeat", ["status", "lastCalleeHeartbeat"])
  .index("by_ended_cleanup", ["status", "signalsCleanedAt", "endedAt"]);

export const callSignalsTable = defineTable({
  callId: v.id("calls"),
  senderId: v.id("users"),
  recipientId: v.id("users"),
  sessionId: v.string(),
  type: v.union(v.literal("offer"), v.literal("answer"), v.literal("ice-candidate")),
  payload: v.string(),
  createdAt: v.number(),
  processedAt: v.optional(v.number()),
})
  .index("by_call_recipient_unprocessed", ["callId", "recipientId", "processedAt"])
  .index("by_call_created", ["callId", "createdAt"]);
