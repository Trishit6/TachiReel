import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

/**
 * The full TachiReel data model. The `users` table doubles as the profile
 * (id = profile id everywhere in the client). The RLS rules that lived in
 * Postgres are enforced inside each function in this directory.
 */
export default defineSchema({
  users: defineTable({
    // Login handle (the string the user signs in with).
    username: v.optional(v.string()),
    display_name: v.optional(v.string()),
    avatar_url: v.optional(v.string()),
    avatar_storage_id: v.optional(v.id("_storage")),
    bio: v.optional(v.string()),
    date_of_birth: v.optional(v.string()),
    is_minor: v.optional(v.boolean()),
    guardian_consent_status: v.union(
      v.literal("required"),
      v.literal("pending"),
      v.literal("verified"),
      v.literal("rejected"),
      v.literal("not_required"),
    ),
    account_status: v.union(
      v.literal("pending_guardian"),
      v.literal("active"),
      v.literal("suspended"),
      v.literal("deactivated"),
      v.literal("banned"),
    ),
    profile_visibility: v.union(
      v.literal("public"),
      v.literal("followers"),
      v.literal("private"),
    ),
    sensitive_content_opt_in: v.optional(v.boolean()),
    sensitive_content_reviewed: v.optional(v.boolean()),
    is_staff: v.optional(v.boolean()),
    admin_role: v.optional(v.string()),
  })
    .index("by_username", ["username"])
    .index("by_account_status", ["account_status"]),

  posts: defineTable({
    author_id: v.id("users"),
    caption: v.string(),
    topic: v.optional(v.string()),
    media_type: v.union(v.literal("image"), v.literal("video")),
    media_storage_id: v.id("_storage"),
    thumbnail_storage_id: v.optional(v.id("_storage")),
    // New posts are pending until a staff moderation step flips them to
    // "safe"; queries only ever expose "safe" posts.
    sensitive_review_status: v.union(
      v.literal("pending"),
      v.literal("safe"),
      v.literal("flagged"),
      v.literal("rejected"),
    ),
    view_count: v.optional(v.number()),
    share_count: v.optional(v.number()),
  })
    .index("by_author", ["author_id"])
    .index("by_created", ["sensitive_review_status", "_creationTime"])
    .index("by_media_type", ["media_type", "sensitive_review_status", "_creationTime"])
    .searchIndex("search_caption", {
      searchField: "caption",
      filterFields: ["sensitive_review_status"],
    }),

  comments: defineTable({
    post_id: v.id("posts"),
    author_id: v.id("users"),
    body: v.string(),
    reply_to: v.optional(v.id("comments")),
  })
    .index("by_post", ["post_id", "_creationTime"])
    .index("by_author", ["author_id"]),

  post_likes: defineTable({
    post_id: v.id("posts"),
    user_id: v.id("users"),
  })
    .index("by_post", ["post_id"])
    .index("by_user", ["user_id", "post_id"]),

  saved_posts: defineTable({
    post_id: v.id("posts"),
    user_id: v.id("users"),
  })
    .index("by_user", ["user_id", "_creationTime"])
    .index("by_post", ["post_id"]),

  post_views: defineTable({
    post_id: v.id("posts"),
    user_id: v.id("users"),
    day: v.string(),
  })
    .index("by_post_user_day", ["post_id", "user_id", "day"]),

  follows: defineTable({
    follower_id: v.id("users"),
    followed_id: v.id("users"),
    status: v.union(v.literal("pending"), v.literal("accepted")),
  })
    .index("by_follower", ["follower_id", "followed_id"])
    .index("by_followed", ["followed_id", "status"]),

  blocks: defineTable({
    blocker_id: v.id("users"),
    blocked_id: v.id("users"),
  }).index("by_blocker", ["blocker_id", "blocked_id"]),

  conversations: defineTable({
    member_ids: v.array(v.id("users")),
    last_message_preview: v.optional(v.string()),
  }).index("by_members", ["member_ids"]),

  messages: defineTable({
    conversation_id: v.id("conversations"),
    sender_id: v.id("users"),
    body: v.string(),
  }).index("by_conversation", ["conversation_id", "_creationTime"]),

  notifications: defineTable({
    user_id: v.id("users"),
    type: v.string(),
    body: v.optional(v.string()),
    actor_id: v.optional(v.id("users")),
    target_id: v.optional(v.string()),
    read: v.optional(v.boolean()),
  }).index("by_user", ["user_id", "_creationTime"]),

  reports: defineTable({
    reporter_id: v.id("users"),
    kind: v.union(v.literal("user"), v.literal("post"), v.literal("comment")),
    target_id: v.string(),
    category: v.string(),
    details: v.optional(v.string()),
    status: v.union(v.literal("open"), v.literal("reviewing"), v.literal("resolved"), v.literal("dismissed")),
  }).index("by_status", ["status", "_creationTime"]),

  guardian_consent_requests: defineTable({
    minor_id: v.id("users"),
    token: v.string(),
    status: v.union(v.literal("pending"), v.literal("verified"), v.literal("rejected"), v.literal("expired")),
    guardian_email: v.optional(v.string()),
    expires_at: v.number(),
  }).index("by_minor", ["minor_id"]),

  user_settings: defineTable({
    user_id: v.id("users"),
    playback_prefs: v.optional(v.string()),
  }).index("by_user", ["user_id"]),

  support_tickets: defineTable({
    user_id: v.id("users"),
    subject: v.string(),
    category: v.optional(v.string()),
    status: v.union(v.literal("open"), v.literal("pending"), v.literal("resolved"), v.literal("closed")),
    resolved_at: v.optional(v.number()),
    assigned_to: v.optional(v.id("users")),
  })
    .index("by_user", ["user_id", "_creationTime"])
    .index("by_status", ["status", "_creationTime"]),

  support_ticket_messages: defineTable({
    ticket_id: v.id("support_tickets"),
    author_id: v.id("users"),
    author_role: v.union(v.literal("user"), v.literal("admin")),
    body: v.string(),
    is_internal: v.optional(v.boolean()),
  }).index("by_ticket", ["ticket_id", "_creationTime"]),

  help_articles: defineTable({
    slug: v.string(),
    title: v.string(),
    body: v.string(),
    category: v.optional(v.string()),
    published: v.boolean(),
  }).index("by_slug", ["slug"]),

  account_notices: defineTable({
    user_id: v.id("users"),
    title: v.string(),
    body: v.string(),
    read: v.optional(v.boolean()),
  }).index("by_user", ["user_id", "_creationTime"]),

  deletion_requests: defineTable({
    user_id: v.id("users"),
    reason: v.optional(v.string()),
    due_at: v.number(),
    cancelled: v.optional(v.boolean()),
  }).index("by_user", ["user_id"]),

  audit_log: defineTable({
    actor_id: v.optional(v.id("users")),
    event: v.string(),
    data: v.optional(v.string()),
  }).index("by_time", ["_creationTime"]),

  admin_notes: defineTable({
    user_id: v.id("users"),
    author_id: v.id("users"),
    body: v.string(),
  }).index("by_user", ["user_id", "_creationTime"]),
});
