/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as admin from "../admin.js";
import type * as b2 from "../b2.js";
import type * as calls from "../calls.js";
import type * as comments from "../comments.js";
import type * as email from "../email.js";
import type * as follows from "../follows.js";
import type * as guardian from "../guardian.js";
import type * as http from "../http.js";
import type * as lib_guards from "../lib/guards.js";
import type * as lib_mediaCleanup from "../lib/mediaCleanup.js";
import type * as lib_mediaPolicy from "../lib/mediaPolicy.js";
import type * as lib_notifications from "../lib/notifications.js";
import type * as lib_storage from "../lib/storage.js";
import type * as lib_usernames from "../lib/usernames.js";
import type * as lifecycle from "../lifecycle.js";
import type * as media from "../media.js";
import type * as messages from "../messages.js";
import type * as moderation from "../moderation.js";
import type * as notifications from "../notifications.js";
import type * as posts from "../posts.js";
import type * as profiles from "../profiles.js";
import type * as reelyx from "../reelyx.js";
import type * as search from "../search.js";
import type * as settings from "../settings.js";
import type * as support from "../support.js";
import type * as users from "../users.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  admin: typeof admin;
  b2: typeof b2;
  calls: typeof calls;
  comments: typeof comments;
  email: typeof email;
  follows: typeof follows;
  guardian: typeof guardian;
  http: typeof http;
  "lib/guards": typeof lib_guards;
  "lib/mediaCleanup": typeof lib_mediaCleanup;
  "lib/mediaPolicy": typeof lib_mediaPolicy;
  "lib/notifications": typeof lib_notifications;
  "lib/storage": typeof lib_storage;
  "lib/usernames": typeof lib_usernames;
  lifecycle: typeof lifecycle;
  media: typeof media;
  messages: typeof messages;
  moderation: typeof moderation;
  notifications: typeof notifications;
  posts: typeof posts;
  profiles: typeof profiles;
  reelyx: typeof reelyx;
  search: typeof search;
  settings: typeof settings;
  support: typeof support;
  users: typeof users;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {};
