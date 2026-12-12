import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import { callSignalsTable, callsTable } from "./calls/schema";

/**
 * The full TachiReel data model. The `users` table doubles as the profile
 * (id = profile id everywhere in the client). The RLS rules that lived in
 * Postgres are enforced inside each function in this directory.
 */
export default defineSchema({
  users: defineTable({
    // Clerk user id (`sub` claim). Clerk owns credentials and sessions.
    clerk_user_id: v.optional(v.string()),
    // Primary email, copied from the verified Clerk identity.
    email: v.optional(v.string()),
    // Public handle (display + uniqueness); sign-in is by email.
    username: v.optional(v.string()),
    display_name: v.optional(v.string()),
    avatar_url: v.optional(v.string()),
    // Backblaze B2 object key is the source of truth; avatar URLs are generated
    // on reads. Pre-migration rows may still hold a Convex storage id, which the
    // read path resolves as a legacy value.
    avatar_storage_id: v.optional(v.string()),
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
    // Presence: last server-observed activity. Clients send heartbeats; a user
    // counts as online only while this is recent. Users can hide activity.
    last_seen_at: v.optional(v.number()),
    show_activity_status: v.optional(v.boolean()),
  })
    .index("by_clerk_user_id", ["clerk_user_id"])
    .index("by_username", ["username"])
    .index("by_account_status", ["account_status"])
    .index("by_display_name", ["display_name"])
    .index("by_avatar_storage_id", ["avatar_storage_id"]),

  posts: defineTable({
    author_id: v.id("users"),
    caption: v.string(),
    topic: v.optional(v.string()),
    media_type: v.union(v.literal("image"), v.literal("video")),
    // Backblaze B2 object key. Pre-migration rows may still hold a Convex
    // storage id (also a string), which the read path resolves as a legacy
    // value; new writes are validated as owned B2 keys.
    media_storage_id: v.string(),
    thumbnail_storage_id: v.optional(v.string()),
    // Posts publish as "safe" after their media is verified; staff can flag
    // them later. Queries expose "safe" posts to their chosen audience only.
    sensitive_review_status: v.union(
      v.literal("pending"),
      v.literal("safe"),
      v.literal("flagged"),
      v.literal("rejected"),
    ),
    view_count: v.optional(v.number()),
    share_count: v.optional(v.number()),
    featured: v.optional(v.boolean()),
    visibility: v.optional(v.union(v.literal("public"), v.literal("followers"), v.literal("private"))),
    publish_status: v.optional(
      v.union(v.literal("draft"), v.literal("scheduled"), v.literal("published"), v.literal("failed")),
    ),
    scheduled_for: v.optional(v.number()),
    published_at: v.optional(v.number()),
    is_pinned: v.optional(v.boolean()),
    pinned_at: v.optional(v.number()),
  })
    .index("by_author", ["author_id"])
    .index("by_created", ["sensitive_review_status"])
    .index("by_media_type", ["media_type", "sensitive_review_status"])
    // Media keys are Convex storage ids or Backblaze object keys (a string).
    .index("by_media_storage_id", ["media_storage_id"])
    .index("by_thumbnail_storage_id", ["thumbnail_storage_id"])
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
    .index("by_post", ["post_id"])
    .index("by_author", ["author_id"]),

  post_likes: defineTable({
    post_id: v.id("posts"),
    user_id: v.id("users"),
  })
    .index("by_post", ["post_id"])
    .index("by_user", ["user_id", "post_id"]),

  comment_likes: defineTable({
    comment_id: v.id("comments"),
    user_id: v.id("users"),
  })
    .index("by_comment", ["comment_id"])
    .index("by_user", ["user_id", "comment_id"]),

  // The row carries a Backblaze B2 object key (or a legacy Convex storage id).
  support_ticket_attachments: defineTable({
    ticket_id: v.id("support_tickets"),
    message_id: v.optional(v.id("support_ticket_messages")),
    storage_id: v.string(),
    name: v.optional(v.string()),
    content_type: v.optional(v.string()),
    size: v.optional(v.number()),
  })
    .index("by_ticket", ["ticket_id"])
    .index("by_storage_id", ["storage_id"]),

  // Tracks who uploaded each file so unreferenced uploads can be authorized
  // and cleaned up without trusting storage IDs as secrets.
  media_uploads: defineTable({
    user_id: v.id("users"),
    bucket: v.union(
      v.literal("avatars"),
      v.literal("post-media"),
      v.literal("support-attachments"),
    ),
    content_type: v.string(),
    expires_at: v.number(),
    storage_id: v.optional(v.id("_storage")),
    // Backblaze B2 uploads are addressed by object key instead of storage id.
    provider: v.optional(v.union(v.literal("convex"), v.literal("b2"))),
    object_key: v.optional(v.string()),
    size: v.optional(v.number()),
  })
    .index("by_storage_id", ["storage_id"])
    .index("by_object_key", ["object_key"])
    .index("by_user", ["user_id"]),

  saved_posts: defineTable({
    post_id: v.id("posts"),
    user_id: v.id("users"),
  })
    .index("by_user", ["user_id"])
    .index("by_post", ["post_id"]),

  post_views: defineTable({
    post_id: v.id("posts"),
    user_id: v.id("users"),
    day: v.string(),
    })
    .index("by_post_user_day", ["post_id", "user_id", "day"])
    // Lets the Reelyx feed rank reels the viewer already watched today last.
    .index("by_user", ["user_id"]),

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
    // Optional text. A shared message may have no text at all.
    body: v.string(),
    client_message_id: v.optional(v.string()),
    // Message kind; absent means a legacy text message.
    kind: v.optional(
      v.union(
        v.literal("text"),
        v.literal("shared_post"),
        v.literal("shared_reel"),
        v.literal("unsent"),
      ),
    ),
    // The original post/reel this message references; cleared on unsend.
    post_id: v.optional(v.id("posts")),
    unsent_at: v.optional(v.number()),
    // Optional quoted message. The snippet is built server-side from the
    // original, never taken from the client.
    reply_to: v.optional(
      v.object({
        message_id: v.id("messages"),
        sender_id: v.id("users"),
        snippet: v.string(),
        kind: v.string(),
      }),
    ),
  })
    .index("by_conversation", ["conversation_id"])
    .index("by_sender_client_id", ["conversation_id", "sender_id", "client_message_id"]),

  // "Delete for me": one row hides a message from one participant's view.
  message_hidden: defineTable({
    message_id: v.id("messages"),
    user_id: v.id("users"),
  })
    .index("by_user_message", ["user_id", "message_id"])
    .index("by_message", ["message_id"]),

  conversation_reads: defineTable({
    conversation_id: v.id("conversations"),
    user_id: v.id("users"),
    // Server timestamp of the last time this member actually viewed the
    // conversation; used for Seen receipts.
    read_at: v.number(),
    unread_count: v.number(),
  }).index("by_conversation_user", ["conversation_id", "user_id"]),

  // Ephemeral typing state. Rows are refreshed by the composer and ignored
  // after a short TTL, so a crashed client stops showing as typing.
  typing_state: defineTable({
    conversation_id: v.id("conversations"),
    user_id: v.id("users"),
    updated_at: v.number(),
  })
    .index("by_conversation_user", ["conversation_id", "user_id"])
    .index("by_conversation", ["conversation_id"]),

  notifications: defineTable({
    user_id: v.id("users"),
    type: v.string(),
    body: v.optional(v.string()),
    actor_id: v.optional(v.id("users")),
    target_id: v.optional(v.string()),
    read: v.optional(v.boolean()),
    dedupe_key: v.optional(v.string()),
  })
    .index("by_user", ["user_id"])
    .index("by_user_dedupe_key", ["user_id", "dedupe_key"])
    // Dedupe one notification per (recipient, type, actor) pair.
    .index("by_user_type_actor", ["user_id", "type", "actor_id"]),

  // Expo push tokens. A device token belongs to exactly one account at a time;
  // registering a reused token moves it instead of creating a duplicate.
  push_tokens: defineTable({
    userId: v.id("users"),
    token: v.string(),
    platform: v.union(v.literal("ios"), v.literal("android")),
    deviceId: v.optional(v.string()),
    updatedAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_token", ["token"]),

  reports: defineTable({
    reporter_id: v.id("users"),
    kind: v.union(v.literal("user"), v.literal("post"), v.literal("comment")),
    target_id: v.string(),
    category: v.string(),
    details: v.optional(v.string()),
    status: v.union(v.literal("open"), v.literal("reviewing"), v.literal("resolved"), v.literal("dismissed")),
    priority: v.optional(v.string()),
    assigned_to: v.optional(v.string()),
  }).index("by_status", ["status"]),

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
    priority: v.optional(v.string()),
  })
    .index("by_user", ["user_id"])
    .index("by_status", ["status"]),

  support_ticket_messages: defineTable({
    ticket_id: v.id("support_tickets"),
    author_id: v.id("users"),
    author_role: v.union(v.literal("user"), v.literal("admin")),
    body: v.string(),
    is_internal: v.optional(v.boolean()),
  }).index("by_ticket", ["ticket_id"]),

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
  }).index("by_user", ["user_id"]),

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
  }),

  admin_notes: defineTable({
    user_id: v.id("users"),
    author_id: v.id("users"),
    body: v.string(),
  }).index("by_user", ["user_id"]),

  // Per-recipient transactional email throttle (see convex/email.ts).
  email_throttle: defineTable({
    key: v.string(),
    window_start: v.number(),
    count: v.number(),
  }).index("by_key", ["key"]),

  calls: callsTable,
  call_signals: callSignalsTable,
});
