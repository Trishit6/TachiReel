/**
 * Database types for Drizzle ORM.
 * Mirrors the Convex schema with MariaDB-compatible types.
 */

import { type InferSelectModel, type InferInsertModel, sql } from 'drizzle-orm';
import {
  mysqlTable,
  varchar,
  text,
  int,
  bigint,
  boolean,
  json,
  index,
  uniqueIndex,
  primaryKey,
  foreignKey,
  timestamp,
} from 'drizzle-orm/mysql-core';

// ============================================
// CORE TABLES
// ============================================

export const users = mysqlTable(
  'users',
  {
    id: varchar('id', { length: 36 }).primaryKey(),
    // Legacy identity column. Manual accounts store their own users.id here.
    clerkUserId: varchar('clerk_user_id', { length: 255 }).unique(),
    passwordHash: text('password_hash'),
    email: varchar('email', { length: 255 }),
    username: varchar('username', { length: 50 }).unique(),
    displayName: varchar('display_name', { length: 100 }),
    avatarUrl: text('avatar_url'),
    avatarStorageId: varchar('avatar_storage_id', { length: 255 }),
    bio: text('bio'),
    dateOfBirth: varchar('date_of_birth', { length: 10 }),
    isMinor: boolean('is_minor').default(false),
    guardianConsentStatus: varchar('guardian_consent_status', { length: 20 }).default('not_required'),
    accountStatus: varchar('account_status', { length: 20 }).default('active'),
    profileVisibility: varchar('profile_visibility', { length: 20 }).default('public'),
    sensitiveContentOptIn: boolean('sensitive_content_opt_in').default(false),
    sensitiveContentReviewed: boolean('sensitive_content_reviewed').default(false),
    isStaff: boolean('is_staff').default(false),
    adminRole: varchar('admin_role', { length: 50 }),
    lastSeenAt: bigint('last_seen_at', { mode: 'number' }),
    showActivityStatus: boolean('show_activity_status').default(true),
    createdAt: bigint('created_at', { mode: 'number' }).notNull().default(sql`UNIX_TIMESTAMP() * 1000`),
    updatedAt: bigint('updated_at', { mode: 'number' }).notNull().default(sql`UNIX_TIMESTAMP() * 1000`).$onUpdateFn(() => Date.now()),
  },
  (table) => ({
    byClerkUserId: index('users_by_clerk_user_id').on(table.clerkUserId),
    byEmail: index('users_by_email').on(table.email),
    byUsername: index('users_by_username').on(table.username),
    byAccountStatus: index('users_by_account_status').on(table.accountStatus),
    byDisplayName: index('users_by_display_name').on(table.displayName),
    byAvatarStorageId: index('users_by_avatar_storage_id').on(table.avatarStorageId),
  })
);

export const posts = mysqlTable(
  'posts',
  {
    id: varchar('id', { length: 36 }).primaryKey(),
    authorId: varchar('author_id', { length: 36 }).notNull(),
    caption: text('caption').notNull(),
    topic: varchar('topic', { length: 100 }),
    mediaType: varchar('media_type', { length: 10 }).notNull(), // 'image' | 'video'
    mediaStorageId: varchar('media_storage_id', { length: 500 }).notNull(),
    thumbnailStorageId: varchar('thumbnail_storage_id', { length: 500 }),
    sensitiveReviewStatus: varchar('sensitive_review_status', { length: 20 }).default('pending'),
    viewCount: int('view_count').default(0),
    shareCount: int('share_count').default(0),
    featured: boolean('featured').default(false),
    visibility: varchar('visibility', { length: 20 }).default('public'),
    publishStatus: varchar('publish_status', { length: 20 }).default('published'),
    scheduledFor: bigint('scheduled_for', { mode: 'number' }),
    publishedAt: bigint('published_at', { mode: 'number' }),
    isPinned: boolean('is_pinned').default(false),
    pinnedAt: bigint('pinned_at', { mode: 'number' }),
    createdAt: bigint('created_at', { mode: 'number' }).notNull().default(sql`UNIX_TIMESTAMP() * 1000`),
    updatedAt: bigint('updated_at', { mode: 'number' }).notNull().default(sql`UNIX_TIMESTAMP() * 1000`).$onUpdateFn(() => Date.now()),
  },
  (table) => ({
    byAuthor: index('posts_by_author').on(table.authorId),
    bySensitiveReviewStatus: index('posts_by_sensitive_review_status').on(table.sensitiveReviewStatus),
    byMediaType: index('posts_by_media_type').on(table.mediaType, table.sensitiveReviewStatus),
    byMediaStorageId: index('posts_by_media_storage_id').on(table.mediaStorageId),
    byThumbnailStorageId: index('posts_by_thumbnail_storage_id').on(table.thumbnailStorageId),
    byCreatedAt: index('posts_by_created_at').on(table.createdAt),
  })
);

export const comments = mysqlTable(
  'comments',
  {
    id: varchar('id', { length: 36 }).primaryKey(),
    postId: varchar('post_id', { length: 36 }).notNull(),
    authorId: varchar('author_id', { length: 36 }).notNull(),
    body: text('body').notNull(),
    replyTo: varchar('reply_to', { length: 36 }),
    createdAt: bigint('created_at', { mode: 'number' }).notNull().default(sql`UNIX_TIMESTAMP() * 1000`),
    updatedAt: bigint('updated_at', { mode: 'number' }).notNull().default(sql`UNIX_TIMESTAMP() * 1000`).$onUpdateFn(() => Date.now()),
  },
  (table) => ({
    byPost: index('comments_by_post').on(table.postId),
    byAuthor: index('comments_by_author').on(table.authorId),
    byReplyTo: index('comments_by_reply_to').on(table.replyTo),
  })
);

export const follows = mysqlTable(
  'follows',
  {
    id: varchar('id', { length: 36 }).primaryKey(),
    followerId: varchar('follower_id', { length: 36 }).notNull(),
    followedId: varchar('followed_id', { length: 36 }).notNull(),
    status: varchar('status', { length: 20 }).default('pending'),
    createdAt: bigint('created_at', { mode: 'number' }).notNull().default(sql`UNIX_TIMESTAMP() * 1000`),
  },
  (table) => ({
    byFollower: uniqueIndex('follows_by_follower').on(table.followerId, table.followedId),
    byFollowed: index('follows_by_followed').on(table.followedId, table.status),
  })
);

export const blocks = mysqlTable(
  'blocks',
  {
    id: varchar('id', { length: 36 }).primaryKey(),
    blockerId: varchar('blocker_id', { length: 36 }).notNull(),
    blockedId: varchar('blocked_id', { length: 36 }).notNull(),
    createdAt: bigint('created_at', { mode: 'number' }).notNull().default(sql`UNIX_TIMESTAMP() * 1000`),
  },
  (table) => ({
    byBlocker: uniqueIndex('blocks_by_blocker').on(table.blockerId, table.blockedId),
  })
);

export const conversations = mysqlTable(
  'conversations',
  {
    id: varchar('id', { length: 36 }).primaryKey(),
    memberIds: json('member_ids').$type<string[]>().notNull(),
    lastMessagePreview: text('last_message_preview'),
    updatedAt: bigint('updated_at', { mode: 'number' }).notNull().default(sql`UNIX_TIMESTAMP() * 1000`),
    createdAt: bigint('created_at', { mode: 'number' }).notNull().default(sql`UNIX_TIMESTAMP() * 1000`),
  },
  (table) => ({
    byMembers: index('conversations_by_members').on(table.memberIds),
  })
);

export const messages = mysqlTable(
  'messages',
  {
    id: varchar('id', { length: 36 }).primaryKey(),
    conversationId: varchar('conversation_id', { length: 36 }).notNull(),
    senderId: varchar('sender_id', { length: 36 }).notNull(),
    body: text('body').notNull(),
    clientMessageId: varchar('client_message_id', { length: 100 }),
    kind: varchar('kind', { length: 20 }), // 'text' | 'shared_post' | 'shared_reel' | 'unsent'
    postId: varchar('post_id', { length: 36 }),
    unsentAt: bigint('unsent_at', { mode: 'number' }),
    replyTo: json('reply_to').$type<{
      messageId: string;
      senderId: string;
      snippet: string;
      kind: string;
    }>(),
    createdAt: bigint('created_at', { mode: 'number' }).notNull().default(sql`UNIX_TIMESTAMP() * 1000`),
    updatedAt: bigint('updated_at', { mode: 'number' }).notNull().default(sql`UNIX_TIMESTAMP() * 1000`).$onUpdateFn(() => Date.now()),
  },
  (table) => ({
    byConversation: index('messages_by_conversation').on(table.conversationId),
    bySenderClientId: uniqueIndex('messages_by_sender_client_id').on(table.conversationId, table.senderId, table.clientMessageId),
    byCreatedAt: index('messages_by_created_at').on(table.createdAt),
  })
);

export const messageHidden = mysqlTable(
  'message_hidden',
  {
    id: varchar('id', { length: 36 }).primaryKey(),
    messageId: varchar('message_id', { length: 36 }).notNull(),
    userId: varchar('user_id', { length: 36 }).notNull(),
    createdAt: bigint('created_at', { mode: 'number' }).notNull().default(sql`UNIX_TIMESTAMP() * 1000`),
  },
  (table) => ({
    byUserMessage: uniqueIndex('message_hidden_by_user_message').on(table.userId, table.messageId),
    byMessage: index('message_hidden_by_message').on(table.messageId),
  })
);

export const conversationReads = mysqlTable(
  'conversation_reads',
  {
    id: varchar('id', { length: 36 }).primaryKey(),
    conversationId: varchar('conversation_id', { length: 36 }).notNull(),
    userId: varchar('user_id', { length: 36 }).notNull(),
    readAt: bigint('read_at', { mode: 'number' }).notNull(),
    unreadCount: int('unread_count').default(0),
  },
  (table) => ({
    byConversationUser: uniqueIndex('conversation_reads_by_conversation_user').on(table.conversationId, table.userId),
  })
);

export const typingState = mysqlTable(
  'typing_state',
  {
    id: varchar('id', { length: 36 }).primaryKey(),
    conversationId: varchar('conversation_id', { length: 36 }).notNull(),
    userId: varchar('user_id', { length: 36 }).notNull(),
    updatedAt: bigint('updated_at', { mode: 'number' }).notNull(),
  },
  (table) => ({
    byConversationUser: uniqueIndex('typing_state_by_conversation_user').on(table.conversationId, table.userId),
    byConversation: index('typing_state_by_conversation').on(table.conversationId),
  })
);

export const notifications = mysqlTable(
  'notifications',
  {
    id: varchar('id', { length: 36 }).primaryKey(),
    userId: varchar('user_id', { length: 36 }).notNull(),
    type: varchar('type', { length: 50 }).notNull(),
    body: text('body'),
    actorId: varchar('actor_id', { length: 36 }),
    targetId: varchar('target_id', { length: 255 }),
    read: boolean('read').default(false),
    dedupeKey: varchar('dedupe_key', { length: 255 }),
    createdAt: bigint('created_at', { mode: 'number' }).notNull().default(sql`UNIX_TIMESTAMP() * 1000`),
  },
  (table) => ({
    byUser: index('notifications_by_user').on(table.userId),
    byUserDedupeKey: index('notifications_by_user_dedupe_key').on(table.userId, table.dedupeKey),
    byUserTypeActor: index('notifications_by_user_type_actor').on(table.userId, table.type, table.actorId),
    byCreatedAt: index('notifications_by_created_at').on(table.createdAt),
  })
);

export const pushTokens = mysqlTable(
  'push_tokens',
  {
    id: varchar('id', { length: 36 }).primaryKey(),
    userId: varchar('user_id', { length: 36 }).notNull(),
    token: varchar('token', { length: 500 }).notNull(),
    platform: varchar('platform', { length: 10 }).notNull(), // 'ios' | 'android'
    deviceId: varchar('device_id', { length: 255 }),
    updatedAt: bigint('updated_at', { mode: 'number' }).notNull().default(sql`UNIX_TIMESTAMP() * 1000`),
  },
  (table) => ({
    byUser: index('push_tokens_by_user').on(table.userId),
    byToken: uniqueIndex('push_tokens_by_token').on(table.token),
  })
);

export const reports = mysqlTable(
  'reports',
  {
    id: varchar('id', { length: 36 }).primaryKey(),
    reporterId: varchar('reporter_id', { length: 36 }).notNull(),
    kind: varchar('kind', { length: 20 }).notNull(), // 'user' | 'post' | 'comment'
    targetId: varchar('target_id', { length: 36 }).notNull(),
    category: varchar('category', { length: 50 }).notNull(),
    details: text('details'),
    status: varchar('status', { length: 20 }).default('open'),
    priority: varchar('priority', { length: 20 }),
    assignedTo: varchar('assigned_to', { length: 36 }),
    createdAt: bigint('created_at', { mode: 'number' }).notNull().default(sql`UNIX_TIMESTAMP() * 1000`),
    updatedAt: bigint('updated_at', { mode: 'number' }).notNull().default(sql`UNIX_TIMESTAMP() * 1000`).$onUpdateFn(() => Date.now()),
  },
  (table) => ({
    byStatus: index('reports_by_status').on(table.status),
    byReporter: index('reports_by_reporter').on(table.reporterId),
    byTarget: index('reports_by_target').on(table.targetId),
  })
);

export const guardianConsentRequests = mysqlTable(
  'guardian_consent_requests',
  {
    id: varchar('id', { length: 36 }).primaryKey(),
    minorId: varchar('minor_id', { length: 36 }).notNull(),
    token: varchar('token', { length: 255 }).notNull(),
    status: varchar('status', { length: 20 }).default('pending'),
    guardianEmail: varchar('guardian_email', { length: 255 }),
    expiresAt: bigint('expires_at', { mode: 'number' }).notNull(),
    createdAt: bigint('created_at', { mode: 'number' }).notNull().default(sql`UNIX_TIMESTAMP() * 1000`),
  },
  (table) => ({
    byMinor: index('guardian_consent_by_minor').on(table.minorId),
    byToken: uniqueIndex('guardian_consent_by_token').on(table.token),
  })
);

export const userSettings = mysqlTable(
  'user_settings',
  {
    id: varchar('id', { length: 36 }).primaryKey(),
    userId: varchar('user_id', { length: 36 }).notNull().unique(),
    playbackPrefs: text('playback_prefs'),
  },
  (table) => ({
    byUser: index('user_settings_by_user').on(table.userId),
  })
);

export const supportTickets = mysqlTable(
  'support_tickets',
  {
    id: varchar('id', { length: 36 }).primaryKey(),
    userId: varchar('user_id', { length: 36 }).notNull(),
    subject: varchar('subject', { length: 255 }).notNull(),
    category: varchar('category', { length: 50 }),
    status: varchar('status', { length: 20 }).default('open'),
    resolvedAt: bigint('resolved_at', { mode: 'number' }),
    assignedTo: varchar('assigned_to', { length: 36 }),
    priority: varchar('priority', { length: 20 }),
    createdAt: bigint('created_at', { mode: 'number' }).notNull().default(sql`UNIX_TIMESTAMP() * 1000`),
    updatedAt: bigint('updated_at', { mode: 'number' }).notNull().default(sql`UNIX_TIMESTAMP() * 1000`).$onUpdateFn(() => Date.now()),
  },
  (table) => ({
    byUser: index('support_tickets_by_user').on(table.userId),
    byStatus: index('support_tickets_by_status').on(table.status),
  })
);

export const supportTicketMessages = mysqlTable(
  'support_ticket_messages',
  {
    id: varchar('id', { length: 36 }).primaryKey(),
    ticketId: varchar('ticket_id', { length: 36 }).notNull(),
    authorId: varchar('author_id', { length: 36 }).notNull(),
    authorRole: varchar('author_role', { length: 10 }).notNull(), // 'user' | 'admin'
    body: text('body').notNull(),
    isInternal: boolean('is_internal').default(false),
    createdAt: bigint('created_at', { mode: 'number' }).notNull().default(sql`UNIX_TIMESTAMP() * 1000`),
  },
  (table) => ({
    byTicket: index('support_ticket_messages_by_ticket').on(table.ticketId),
  })
);

export const supportTicketAttachments = mysqlTable(
  'support_ticket_attachments',
  {
    id: varchar('id', { length: 36 }).primaryKey(),
    ticketId: varchar('ticket_id', { length: 36 }).notNull(),
    messageId: varchar('message_id', { length: 36 }),
    storageId: varchar('storage_id', { length: 255 }).notNull(),
    name: varchar('name', { length: 255 }),
    contentType: varchar('content_type', { length: 100 }),
    size: int('size'),
    createdAt: bigint('created_at', { mode: 'number' }).notNull().default(sql`UNIX_TIMESTAMP() * 1000`),
  },
  (table) => ({
    byTicket: index('support_ticket_attachments_by_ticket').on(table.ticketId),
    byStorageId: index('support_ticket_attachments_by_storage_id').on(table.storageId),
  })
);

export const helpArticles = mysqlTable(
  'help_articles',
  {
    id: varchar('id', { length: 36 }).primaryKey(),
    slug: varchar('slug', { length: 100 }).notNull().unique(),
    title: varchar('title', { length: 255 }).notNull(),
    body: text('body').notNull(),
    category: varchar('category', { length: 50 }),
    published: boolean('published').default(false),
    createdAt: bigint('created_at', { mode: 'number' }).notNull().default(sql`UNIX_TIMESTAMP() * 1000`),
    updatedAt: bigint('updated_at', { mode: 'number' }).notNull().default(sql`UNIX_TIMESTAMP() * 1000`).$onUpdateFn(() => Date.now()),
  },
  (table) => ({
    bySlug: index('help_articles_by_slug').on(table.slug),
  })
);

export const accountNotices = mysqlTable(
  'account_notices',
  {
    id: varchar('id', { length: 36 }).primaryKey(),
    userId: varchar('user_id', { length: 36 }).notNull(),
    title: varchar('title', { length: 255 }).notNull(),
    body: text('body').notNull(),
    read: boolean('read').default(false),
    createdAt: bigint('created_at', { mode: 'number' }).notNull().default(sql`UNIX_TIMESTAMP() * 1000`),
  },
  (table) => ({
    byUser: index('account_notices_by_user').on(table.userId),
  })
);

export const deletionRequests = mysqlTable(
  'deletion_requests',
  {
    id: varchar('id', { length: 36 }).primaryKey(),
    userId: varchar('user_id', { length: 36 }).notNull(),
    reason: text('reason'),
    dueAt: bigint('due_at', { mode: 'number' }).notNull(),
    cancelled: boolean('cancelled').default(false),
    createdAt: bigint('created_at', { mode: 'number' }).notNull().default(sql`UNIX_TIMESTAMP() * 1000`),
  },
  (table) => ({
    byUser: index('deletion_requests_by_user').on(table.userId),
  })
);

export const auditLog = mysqlTable(
  'audit_log',
  {
    id: varchar('id', { length: 36 }).primaryKey(),
    actorId: varchar('actor_id', { length: 36 }),
    event: varchar('event', { length: 100 }).notNull(),
    data: text('data'),
    createdAt: bigint('created_at', { mode: 'number' }).notNull().default(sql`UNIX_TIMESTAMP() * 1000`),
  },
  (table) => ({
    byActor: index('audit_log_by_actor').on(table.actorId),
    byEvent: index('audit_log_by_event').on(table.event),
  })
);

export const adminNotes = mysqlTable(
  'admin_notes',
  {
    id: varchar('id', { length: 36 }).primaryKey(),
    userId: varchar('user_id', { length: 36 }).notNull(),
    authorId: varchar('author_id', { length: 36 }).notNull(),
    body: text('body').notNull(),
    createdAt: bigint('created_at', { mode: 'number' }).notNull().default(sql`UNIX_TIMESTAMP() * 1000`),
  },
  (table) => ({
    byUser: index('admin_notes_by_user').on(table.userId),
  })
);

export const emailThrottle = mysqlTable(
  'email_throttle',
  {
    id: varchar('id', { length: 36 }).primaryKey(),
    key: varchar('key', { length: 255 }).notNull(),
    windowStart: bigint('window_start', { mode: 'number' }).notNull(),
    count: int('count').default(0),
  },
  (table) => ({
    byKey: uniqueIndex('email_throttle_by_key').on(table.key),
  })
);

export const mediaUploads = mysqlTable(
  'media_uploads',
  {
    id: varchar('id', { length: 36 }).primaryKey(),
    userId: varchar('user_id', { length: 36 }).notNull(),
    bucket: varchar('bucket', { length: 20 }).notNull(), // 'avatars' | 'post-media' | 'support-attachments'
    contentType: varchar('content_type', { length: 100 }).notNull(),
    expiresAt: bigint('expires_at', { mode: 'number' }).notNull(),
    storageId: varchar('storage_id', { length: 36 }),
    provider: varchar('provider', { length: 20 }).default('local'), // 'convex' | 'b2' | 'local'
    objectKey: varchar('object_key', { length: 500 }),
    size: int('size'),
    confirmedAt: bigint('confirmed_at', { mode: 'number' }),
    createdAt: bigint('created_at', { mode: 'number' }).notNull().default(sql`UNIX_TIMESTAMP() * 1000`),
  },
  (table) => ({
    byStorageId: index('media_uploads_by_storage_id').on(table.storageId),
    byObjectKey: index('media_uploads_by_object_key').on(table.objectKey),
    byUser: index('media_uploads_by_user').on(table.userId),
    byExpiresAt: index('media_uploads_by_expires_at').on(table.expiresAt),
  })
);

export const savedPosts = mysqlTable(
  'saved_posts',
  {
    id: varchar('id', { length: 36 }).primaryKey(),
    postId: varchar('post_id', { length: 36 }).notNull(),
    userId: varchar('user_id', { length: 36 }).notNull(),
    createdAt: bigint('created_at', { mode: 'number' }).notNull().default(sql`UNIX_TIMESTAMP() * 1000`),
  },
  (table) => ({
    byUser: index('saved_posts_by_user').on(table.userId),
    byPost: index('saved_posts_by_post').on(table.postId),
    uniqueUserPost: uniqueIndex('saved_posts_unique_user_post').on(table.userId, table.postId),
  })
);

export const postViews = mysqlTable(
  'post_views',
  {
    id: varchar('id', { length: 36 }).primaryKey(),
    postId: varchar('post_id', { length: 36 }).notNull(),
    userId: varchar('user_id', { length: 36 }).notNull(),
    day: varchar('day', { length: 10 }).notNull(),
    createdAt: bigint('created_at', { mode: 'number' }).notNull().default(sql`UNIX_TIMESTAMP() * 1000`),
  },
  (table) => ({
    byPostUserDay: uniqueIndex('post_views_by_post_user_day').on(table.postId, table.userId, table.day),
    byUser: index('post_views_by_user').on(table.userId),
  })
);

export const postLikes = mysqlTable(
  'post_likes',
  {
    id: varchar('id', { length: 36 }).primaryKey(),
    postId: varchar('post_id', { length: 36 }).notNull(),
    userId: varchar('user_id', { length: 36 }).notNull(),
    createdAt: bigint('created_at', { mode: 'number' }).notNull().default(sql`UNIX_TIMESTAMP() * 1000`),
  },
  (table) => ({
    byPost: index('post_likes_by_post').on(table.postId),
    byUser: uniqueIndex('post_likes_by_user_post').on(table.userId, table.postId),
  })
);

export const commentLikes = mysqlTable(
  'comment_likes',
  {
    id: varchar('id', { length: 36 }).primaryKey(),
    commentId: varchar('comment_id', { length: 36 }).notNull(),
    userId: varchar('user_id', { length: 36 }).notNull(),
    createdAt: bigint('created_at', { mode: 'number' }).notNull().default(sql`UNIX_TIMESTAMP() * 1000`),
  },
  (table) => ({
    byComment: index('comment_likes_by_comment').on(table.commentId),
    byUser: uniqueIndex('comment_likes_by_user_comment').on(table.userId, table.commentId),
  })
);

export const calls = mysqlTable(
  'calls',
  {
    id: varchar('id', { length: 36 }).primaryKey(),
    callerId: varchar('caller_id', { length: 36 }).notNull(),
    calleeId: varchar('callee_id', { length: 36 }).notNull(),
    type: varchar('type', { length: 10 }).notNull(), // 'audio' | 'video'
    status: varchar('status', { length: 20 }).default('ringing'),
    startedAt: bigint('started_at', { mode: 'number' }),
    endedAt: bigint('ended_at', { mode: 'number' }),
    createdAt: bigint('created_at', { mode: 'number' }).notNull().default(sql`UNIX_TIMESTAMP() * 1000`),
    updatedAt: bigint('updated_at', { mode: 'number' }).notNull().default(sql`UNIX_TIMESTAMP() * 1000`).$onUpdateFn(() => Date.now()),
  },
  (table) => ({
    byCaller: index('calls_by_caller').on(table.callerId),
    byCallee: index('calls_by_callee').on(table.calleeId),
    byStatus: index('calls_by_status').on(table.status),
  })
);

export const callSignals = mysqlTable(
  'call_signals',
  {
    id: varchar('id', { length: 36 }).primaryKey(),
    callId: varchar('call_id', { length: 36 }).notNull(),
    senderId: varchar('sender_id', { length: 36 }).notNull(),
    type: varchar('type', { length: 20 }).notNull(), // 'offer' | 'answer' | 'ice-candidate' | 'hangup' | 'reject' | 'busy'
    payload: text('payload').notNull(),
    createdAt: bigint('created_at', { mode: 'number' }).notNull().default(sql`UNIX_TIMESTAMP() * 1000`),
  },
  (table) => ({
    byCall: index('call_signals_by_call').on(table.callId),
  })
);

// ============================================
// TYPE EXPORTS
// ============================================

export type User = InferSelectModel<typeof users>;
export type NewUser = InferInsertModel<typeof users>;

export type Post = InferSelectModel<typeof posts>;
export type NewPost = InferInsertModel<typeof posts>;

export type Comment = InferSelectModel<typeof comments>;
export type NewComment = InferInsertModel<typeof comments>;

export type Follow = InferSelectModel<typeof follows>;
export type NewFollow = InferInsertModel<typeof follows>;

export type Block = InferSelectModel<typeof blocks>;
export type NewBlock = InferInsertModel<typeof blocks>;

export type Conversation = InferSelectModel<typeof conversations>;
export type NewConversation = InferInsertModel<typeof conversations>;

export type Message = InferSelectModel<typeof messages>;
export type NewMessage = InferInsertModel<typeof messages>;

export type MessageHidden = InferSelectModel<typeof messageHidden>;
export type NewMessageHidden = InferInsertModel<typeof messageHidden>;

export type ConversationRead = InferSelectModel<typeof conversationReads>;
export type NewConversationRead = InferInsertModel<typeof conversationReads>;

export type TypingState = InferSelectModel<typeof typingState>;
export type NewTypingState = InferInsertModel<typeof typingState>;

export type Notification = InferSelectModel<typeof notifications>;
export type NewNotification = InferInsertModel<typeof notifications>;

export type PushToken = InferSelectModel<typeof pushTokens>;
export type NewPushToken = InferInsertModel<typeof pushTokens>;

export type Report = InferSelectModel<typeof reports>;
export type NewReport = InferInsertModel<typeof reports>;

export type GuardianConsentRequest = InferSelectModel<typeof guardianConsentRequests>;
export type NewGuardianConsentRequest = InferInsertModel<typeof guardianConsentRequests>;

export type UserSettings = InferSelectModel<typeof userSettings>;
export type NewUserSettings = InferInsertModel<typeof userSettings>;

export type SupportTicket = InferSelectModel<typeof supportTickets>;
export type NewSupportTicket = InferInsertModel<typeof supportTickets>;

export type SupportTicketMessage = InferSelectModel<typeof supportTicketMessages>;
export type NewSupportTicketMessage = InferInsertModel<typeof supportTicketMessages>;

export type SupportTicketAttachment = InferSelectModel<typeof supportTicketAttachments>;
export type NewSupportTicketAttachment = InferInsertModel<typeof supportTicketAttachments>;

export type HelpArticle = InferSelectModel<typeof helpArticles>;
export type NewHelpArticle = InferInsertModel<typeof helpArticles>;

export type AccountNotice = InferSelectModel<typeof accountNotices>;
export type NewAccountNotice = InferInsertModel<typeof accountNotices>;

export type DeletionRequest = InferSelectModel<typeof deletionRequests>;
export type NewDeletionRequest = InferInsertModel<typeof deletionRequests>;

export type AuditLog = InferSelectModel<typeof auditLog>;
export type NewAuditLog = InferInsertModel<typeof auditLog>;

export type AdminNote = InferSelectModel<typeof adminNotes>;
export type NewAdminNote = InferInsertModel<typeof adminNotes>;

export type EmailThrottle = InferSelectModel<typeof emailThrottle>;
export type NewEmailThrottle = InferInsertModel<typeof emailThrottle>;

export type MediaUpload = InferSelectModel<typeof mediaUploads>;
export type NewMediaUpload = InferInsertModel<typeof mediaUploads>;

export type SavedPost = InferSelectModel<typeof savedPosts>;
export type NewSavedPost = InferInsertModel<typeof savedPosts>;

export type PostView = InferSelectModel<typeof postViews>;
export type NewPostView = InferInsertModel<typeof postViews>;

export type PostLike = InferSelectModel<typeof postLikes>;
export type NewPostLike = InferInsertModel<typeof postLikes>;

export type CommentLike = InferSelectModel<typeof commentLikes>;
export type NewCommentLike = InferInsertModel<typeof commentLikes>;

export type Call = InferSelectModel<typeof calls>;
export type NewCall = InferInsertModel<typeof calls>;

export type CallSignal = InferSelectModel<typeof callSignals>;
export type NewCallSignal = InferInsertModel<typeof callSignals>;

// ============================================
// ALL TABLES ARRAY (for migrations)
// ============================================

export const allTables = [
  users,
  posts,
  comments,
  follows,
  blocks,
  conversations,
  messages,
  messageHidden,
  conversationReads,
  typingState,
  notifications,
  pushTokens,
  reports,
  guardianConsentRequests,
  userSettings,
  supportTickets,
  supportTicketMessages,
  supportTicketAttachments,
  helpArticles,
  accountNotices,
  deletionRequests,
  auditLog,
  adminNotes,
  emailThrottle,
  mediaUploads,
  savedPosts,
  postViews,
  postLikes,
  commentLikes,
  calls,
  callSignals,
] as const;