import { internalAction } from "./_generated/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";

/**
 * Expo push delivery. This lives in an action because it talks to the Expo
 * push service over HTTP; callers only schedule it with `runAfter(0, ...)` so
 * a slow push never blocks a message or call mutation.
 */

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
const MAX_BATCH = 100;

type ExpoTicket = {
  status?: "ok" | "error";
  message?: string;
  details?: { error?: string };
};

async function sendBatch(
  messages: {
    to: string;
    title: string;
    body: string;
    data: Record<string, string>;
    sound: "default";
    priority: "high";
    channelId: string;
  }[],
): Promise<ExpoTicket[]> {
  const response = await fetch(EXPO_PUSH_URL, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Accept-Encoding": "gzip, deflate",
      "Content-Type": "application/json",
    },
    body: JSON.stringify(messages),
  });
  if (!response.ok) {
    throw new Error(`Expo push request failed with ${response.status}.`);
  }
  const payload = (await response.json()) as { data?: ExpoTicket[] };
  return payload.data ?? [];
}

export const sendExpoPush = internalAction({
  args: {
    userId: v.id("users"),
    title: v.string(),
    body: v.string(),
    kind: v.string(),
    target: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    try {
      const tokens = await ctx.runQuery(internal.pushTokens.tokensForUser, {
        userId: args.userId,
      });
      if (tokens.length === 0) return null;

      const data: Record<string, string> = { kind: args.kind };
      if (args.target) data.target = args.target;

      const messages = tokens.map((token) => ({
        to: token,
        title: args.title,
        body: args.body,
        data,
        sound: "default" as const,
        priority: "high" as const,
        channelId: "default",
      }));

      for (let start = 0; start < messages.length; start += MAX_BATCH) {
        const batch = messages.slice(start, start + MAX_BATCH);
        let tickets: ExpoTicket[] = [];
        try {
          tickets = await sendBatch(batch);
        } catch (error) {
          console.warn("Expo push delivery failed", error);
          continue;
        }

        // Expo returns one ticket per message in request order.
        for (let index = 0; index < batch.length; index += 1) {
          const ticket = tickets[index];
          if (ticket?.status === "error" && ticket.details?.error === "DeviceNotRegistered") {
            await ctx.runMutation(internal.pushTokens.deleteInvalidToken, {
              userId: args.userId,
              token: batch[index].to,
            });
          }
        }
      }
      return null;
    } catch (error) {
      // Push is best-effort: a delivery failure must not surface as a failed
      // message, call, or follow.
      console.warn("Expo push action failed", error);
      return null;
    }
  },
});
