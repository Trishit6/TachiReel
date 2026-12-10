import { internalAction } from "./_generated/server";
import { v } from "convex/values";
import { deleteObject } from "./lib/r2";

/**
 * R2 object deletion. Mutations cannot make network requests, so
 * `media.deleteStorage` removes the database references and schedules this
 * action for the actual object removal.
 */
export const removeObject = internalAction({
  args: { key: v.string() },
  returns: v.null(),
  handler: async (_ctx, args) => {
    try {
      await deleteObject(args.key);
    } catch (error) {
      // Best-effort cleanup: an already-missing object is fine, and a failed
      // delete must not fail the user's action. The key is logged for ops.
      console.error("[r2] delete failed", args.key, error);
    }
    return null;
  },
});
