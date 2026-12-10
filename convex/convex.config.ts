import { defineComponent } from "convex/server";
import auth from "@convex-dev/auth/convex.config.js";
import authPassword from "@convex-dev/auth/components/password/convex.config.js";
import authUsername from "@convex-dev/auth/components/username/convex.config.js";

/**
 * The auth core (`auth`) owns sessions. `authPassword` stores password hashes,
 * `authUsername` maps usernames to app user ids.
 */
export default defineComponent({
  auth,
  authPassword,
  authUsername,
});
