import { internalMutation } from "../_generated/server";
import { v } from "convex/values";
import { HEARTBEAT_TIMEOUT_MS, RINGING_TIMEOUT_MS } from "./helpers";

async function removeCallSignals(ctx: any, callId: any): Promise<number> {
  const signals = await ctx.db.query("call_signals")
    .withIndex("by_call_created", (q: any) => q.eq("callId", callId))
    .take(100);
  for (const signal of signals) await ctx.db.delete(signal._id);
  return signals.length;
}

export const expireStaleCalls = internalMutation({
  args: {},
  returns: v.object({ missed: v.number(), disconnected: v.number() }),
  handler: async (ctx) => {
    const now = Date.now();
    const ringingCutoff = now - RINGING_TIMEOUT_MS;
    const ringing = await ctx.db.query("calls")
      .withIndex("by_ringing_created", (q) =>
        q.eq("status", "ringing").lte("createdAt", ringingCutoff),
      )
      .take(50);
    let missed = 0;
    for (const call of ringing) {
      await ctx.db.patch(call._id, {
        status: "ended",
        endReason: "missed",
        endedAt: now,
        updatedAt: now,
        offer: undefined,
      });
      await removeCallSignals(ctx, call._id);
      missed += 1;
    }

    const heartbeatCutoff = now - HEARTBEAT_TIMEOUT_MS;
    const [callerExpired, calleeExpired] = await Promise.all([
      ctx.db.query("calls")
        .withIndex("by_active_caller_heartbeat", (q) =>
          q.eq("status", "active").lte("lastCallerHeartbeat", heartbeatCutoff),
        )
        .take(25),
      ctx.db.query("calls")
        .withIndex("by_active_callee_heartbeat", (q) =>
          q.eq("status", "active").lte("lastCalleeHeartbeat", heartbeatCutoff),
        )
        .take(25),
    ]);
    const staleActive = new Map(
      [...callerExpired, ...calleeExpired].map((call) => [String(call._id), call]),
    );
    let disconnected = 0;
    for (const call of staleActive.values()) {
      const callerExpired = typeof call.lastCallerHeartbeat !== "number" ||
        now - call.lastCallerHeartbeat > HEARTBEAT_TIMEOUT_MS;
      const calleeExpired = typeof call.lastCalleeHeartbeat !== "number" ||
        now - call.lastCalleeHeartbeat > HEARTBEAT_TIMEOUT_MS;
      if (!callerExpired && !calleeExpired) continue;
      await ctx.db.patch(call._id, {
        status: "ended",
        endReason: "disconnected",
        endedAt: now,
        updatedAt: now,
        offer: undefined,
        answer: undefined,
      });
      await removeCallSignals(ctx, call._id);
      disconnected += 1;
    }
    return { missed, disconnected };
  },
});

export const cleanupEndedCallSignals = internalMutation({
  args: {},
  returns: v.number(),
  handler: async (ctx) => {
    const cutoff = Date.now() - 24 * 60 * 60 * 1000;
    const ended = await ctx.db.query("calls")
      .withIndex("by_ended_cleanup", (q) =>
        q.eq("status", "ended")
          .eq("signalsCleanedAt", undefined)
          .lte("endedAt", cutoff),
      )
      .take(50);
    let removed = 0;
    for (const call of ended) {
      const signals = await ctx.db.query("call_signals")
        .withIndex("by_call_created", (q) => q.eq("callId", call._id))
        .take(101);
      for (const signal of signals.slice(0, 100)) {
        await ctx.db.delete(signal._id);
        removed += 1;
      }
      if (signals.length <= 100) {
        await ctx.db.patch(call._id, { signalsCleanedAt: Date.now() });
      }
    }
    return removed;
  },
});
