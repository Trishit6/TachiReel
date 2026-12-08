import {
  bigint,
  boolean,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';

export const accountStatusEnum = pgEnum('account_status', [
  'pending_guardian',
  'active',
  'suspended',
  'deactivated',
  'banned',
]);

export const profileVisibilityEnum = pgEnum('profile_visibility', [
  'public',
  'followers',
  'private',
]);

export const guardianConsentStatusEnum = pgEnum('guardian_consent_status', [
  'required',
  'pending',
  'verified',
  'rejected',
  'not_required',
]);

export const followStatusEnum = pgEnum('follow_status', [
  'pending',
  'accepted',
  'rejected',
]);

export const postMediaTypeEnum = pgEnum('post_media_type', [
  'photo',
  'image',
  'video',
  'carousel',
  'text',
  'audio',
]);

export const reviewStatusEnum = pgEnum('review_status', [
  'pending',
  'safe',
  'mature',
  'removed',
]);

export const visibilityStatusEnum = pgEnum('visibility_status', [
  'public',
  'followers',
  'private',
]);

export const processingStatusEnum = pgEnum('processing_status', [
  'pending',
  'processing',
  'ready',
  'failed',
  'removed',
]);

export const reportCategoryEnum = pgEnum('report_category', [
  'spam',
  'harassment',
  'hate',
  'violence',
  'sexual',
  'minor_safety',
  'copyright',
  'misinformation',
  'other',
]);

export const reportStatusEnum = pgEnum('report_status', [
  'open',
  'reviewing',
  'escalated',
  'resolved',
  'dismissed',
]);

export const notificationStatusEnum = pgEnum('notification_status', [
  'draft',
  'scheduled',
  'sent',
  'archived',
]);

export const deliveryStatusEnum = pgEnum('delivery_status', [
  'pending',
  'sent',
  'delivered',
  'failed',
  'bounced',
  'skipped',
]);

export const ticketStatusEnum = pgEnum('ticket_status', [
  'open',
  'pending',
  'resolved',
  'closed',
]);

export const ticketPriorityEnum = pgEnum('ticket_priority', [
  'low',
  'normal',
  'high',
  'urgent',
]);

export const adminRoleEnum = pgEnum('admin_role', [
  'super_admin',
  'content_moderator',
  'support_agent',
  'analyst',
  'admin',
  'content_manager',
  'moderator',
  'support_manager',
  'notification_manager',
  'community_manager',
]);

export const auditActionEnum = pgEnum('audit_action', [
  'create',
  'update',
  'delete',
  'role_change',
  'permission_grant',
  'permission_revoke',
  'login',
  'logout',
  'export',
  'import',
]);

export const permissionEffectEnum = pgEnum('permission_effect', [
  'grant',
  'revoke',
]);

export const jobStatusEnum = pgEnum('job_status', [
  'pending',
  'queued',
  'running',
  'completed',
  'failed',
  'cancelled',
]);

export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    email: text('email').notNull(),
    emailVerified: boolean('emailVerified').notNull().default(false),
    name: text('name'),
    image: text('image'),
    createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updatedAt', { withTimezone: true }).notNull().defaultNow(),
    username: varchar('username', { length: 50 }),
    display_name: text('display_name'),
    date_of_birth: date('date_of_birth'),
    is_minor: boolean('is_minor').notNull().default(false),
    account_status: accountStatusEnum('account_status').notNull().default('active'),
    profile_visibility: profileVisibilityEnum('profile_visibility').notNull().default('public'),
    guardian_consent_status: guardianConsentStatusEnum('guardian_consent_status')
      .notNull()
      .default('not_required'),
    sensitive_content_opt_in: boolean('sensitive_content_opt_in').notNull().default(false),
    country: varchar('country', { length: 2 }),
    last_sign_in_at: timestamp('last_sign_in_at', { withTimezone: true }),
    deactivated_at: timestamp('deactivated_at', { withTimezone: true }),
    deleted_at: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('users_email_unique').on(table.email),
    uniqueIndex('users_username_unique').on(table.username),
    index('users_created_at_idx').on(table.createdAt),
    index('users_account_status_idx').on(table.account_status),
  ],
);

export const accounts = pgTable(
  'accounts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('userId')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    providerId: text('providerId').notNull(),
    accountId: text('accountId').notNull(),
    password: text('password'),
    accessToken: text('accessToken'),
    refreshToken: text('refreshToken'),
    idToken: text('idToken'),
    expiresAt: timestamp('expiresAt', { withTimezone: true }),
    scope: text('scope'),
    createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updatedAt', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('accounts_provider_account_unique').on(table.providerId, table.accountId),
    index('accounts_user_id_idx').on(table.userId),
  ],
);

export const sessions = pgTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    userId: uuid('userId')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    token: text('token').notNull(),
    expiresAt: timestamp('expiresAt', { withTimezone: true }).notNull(),
    ipAddress: text('ipAddress'),
    userAgent: text('userAgent'),
    createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updatedAt', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('sessions_token_unique').on(table.token),
    index('sessions_user_id_idx').on(table.userId),
    index('sessions_expires_at_idx').on(table.expiresAt),
  ],
);

export const verification_tokens = pgTable(
  'verification_tokens',
  {
    id: text('id').primaryKey(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: timestamp('expiresAt', { withTimezone: true }).notNull(),
    createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updatedAt', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('verification_tokens_value_unique').on(table.value),
    index('verification_tokens_identifier_idx').on(table.identifier),
    index('verification_tokens_expires_at_idx').on(table.expiresAt),
  ],
);

export const password_reset_tokens = pgTable(
  'password_reset_tokens',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('userId')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('tokenHash').notNull(),
    expiresAt: timestamp('expiresAt', { withTimezone: true }).notNull(),
    usedAt: timestamp('usedAt', { withTimezone: true }),
    createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('password_reset_tokens_token_hash_unique').on(table.tokenHash),
    index('password_reset_tokens_user_id_idx').on(table.userId),
  ],
);

export const profiles = pgTable(
  'profiles',
  {
    id: uuid('id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    username: varchar('username', { length: 50 }).notNull(),
    display_name: text('display_name'),
    bio: text('bio'),
    avatar_url: text('avatar_url'),
    cover_url: text('cover_url'),
    is_minor: boolean('is_minor').notNull().default(false),
    account_status: accountStatusEnum('account_status').notNull().default('active'),
    profile_visibility: profileVisibilityEnum('profile_visibility').notNull().default('public'),
    guardian_consent_status: guardianConsentStatusEnum('guardian_consent_status')
      .notNull()
      .default('not_required'),
    sensitive_content_opt_in: boolean('sensitive_content_opt_in').notNull().default(false),
    date_of_birth: date('date_of_birth'),
    country: varchar('country', { length: 2 }),
    followers_count: integer('followers_count').notNull().default(0),
    following_count: integer('following_count').notNull().default(0),
    posts_count: integer('posts_count').notNull().default(0),
    reelyx_count: integer('reelyx_count').notNull().default(0),
    created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updated_at: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    deleted_at: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('profiles_username_unique').on(table.username),
    index('profiles_created_at_idx').on(table.created_at),
    index('profiles_account_status_idx').on(table.account_status),
    index('profiles_deleted_at_idx').on(table.deleted_at),
  ],
);

export const follows = pgTable(
  'follows',
  {
    follower_id: uuid('follower_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    followed_id: uuid('followed_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    status: followStatusEnum('status').notNull().default('pending'),
    created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.follower_id, table.followed_id] }),
    index('follows_followed_id_idx').on(table.followed_id),
    index('follows_status_idx').on(table.status),
    index('follows_created_at_idx').on(table.created_at),
  ],
);

export const blocks = pgTable(
  'blocks',
  {
    blocker_id: uuid('blocker_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    blocked_id: uuid('blocked_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.blocker_id, table.blocked_id] }),
    index('blocks_blocked_id_idx').on(table.blocked_id),
  ],
);

export const user_settings = pgTable(
  'user_settings',
  {
    user_id: uuid('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    settings: jsonb('settings').notNull().default({}),
    push_enabled: boolean('push_enabled').notNull().default(true),
    email_enabled: boolean('email_enabled').notNull().default(true),
    in_app_enabled: boolean('in_app_enabled').notNull().default(true),
    created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updated_at: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('user_settings_created_at_idx').on(table.created_at)],
);

export const posts = pgTable(
  'posts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    author_id: uuid('author_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    caption: text('caption').notNull().default(''),
    media_type: postMediaTypeEnum('media_type').notNull().default('photo'),
    media_key: text('media_key').notNull(),
    thumbnail_key: text('thumbnail_key'),
    topic: varchar('topic', { length: 100 }),
    visibility: visibilityStatusEnum('visibility').notNull().default('followers'),
    sensitive_review_status: reviewStatusEnum('sensitive_review_status')
      .notNull()
      .default('pending'),
    is_featured: boolean('is_featured').notNull().default(false),
    like_count: integer('like_count').notNull().default(0),
    comment_count: integer('comment_count').notNull().default(0),
    created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updated_at: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    deleted_at: timestamp('deleted_at', { withTimezone: true }),
    removed_at: timestamp('removed_at', { withTimezone: true }),
  },
  (table) => [
    index('posts_author_id_idx').on(table.author_id),
    index('posts_created_at_idx').on(table.created_at),
    index('posts_visibility_review_idx').on(table.visibility, table.sensitive_review_status),
    index('posts_deleted_at_idx').on(table.deleted_at),
    index('posts_topic_idx').on(table.topic),
  ],
);

export const post_media = pgTable(
  'post_media',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    post_id: uuid('post_id')
      .notNull()
      .references(() => posts.id, { onDelete: 'cascade' }),
    storage_key: text('storage_key').notNull(),
    mime_type: text('mime_type'),
    width: real('width'),
    height: real('height'),
    byte_size: bigint('byte_size', { mode: 'number' }),
    sort_order: integer('sort_order').notNull().default(0),
    created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('post_media_post_id_idx').on(table.post_id),
    uniqueIndex('post_media_post_sort_unique').on(table.post_id, table.sort_order),
  ],
);

export const post_likes = pgTable(
  'post_likes',
  {
    post_id: uuid('post_id')
      .notNull()
      .references(() => posts.id, { onDelete: 'cascade' }),
    user_id: uuid('user_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.post_id, table.user_id] }),
    index('post_likes_user_id_idx').on(table.user_id),
    index('post_likes_created_at_idx').on(table.created_at),
  ],
);

export const comments = pgTable(
  'comments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    post_id: uuid('post_id')
      .notNull()
      .references(() => posts.id, { onDelete: 'cascade' }),
    author_id: uuid('author_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    body: text('body').notNull(),
    parent_id: uuid('parent_id').references((): AnyPgColumn => comments.id, {
      onDelete: 'cascade',
    }),
    hidden_at: timestamp('hidden_at', { withTimezone: true }),
    removed_at: timestamp('removed_at', { withTimezone: true }),
    created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('comments_post_id_idx').on(table.post_id),
    index('comments_author_id_idx').on(table.author_id),
    index('comments_parent_id_idx').on(table.parent_id),
    index('comments_created_at_idx').on(table.created_at),
  ],
);

export const comment_replies = pgTable(
  'comment_replies',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    comment_id: uuid('comment_id')
      .notNull()
      .references(() => comments.id, { onDelete: 'cascade' }),
    author_id: uuid('author_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    body: text('body').notNull(),
    created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    deleted_at: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    index('comment_replies_comment_id_idx').on(table.comment_id),
    index('comment_replies_author_id_idx').on(table.author_id),
  ],
);

export const saved_posts = pgTable(
  'saved_posts',
  {
    user_id: uuid('user_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    post_id: uuid('post_id')
      .notNull()
      .references(() => posts.id, { onDelete: 'cascade' }),
    created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.user_id, table.post_id] }),
    index('saved_posts_post_id_idx').on(table.post_id),
    index('saved_posts_created_at_idx').on(table.created_at),
  ],
);

export const hashtags = pgTable(
  'hashtags',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tag: varchar('tag', { length: 100 }).notNull(),
    created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('hashtags_tag_unique').on(table.tag)],
);

export const post_hashtags = pgTable(
  'post_hashtags',
  {
    post_id: uuid('post_id')
      .notNull()
      .references(() => posts.id, { onDelete: 'cascade' }),
    hashtag_id: uuid('hashtag_id')
      .notNull()
      .references(() => hashtags.id, { onDelete: 'cascade' }),
  },
  (table) => [
    primaryKey({ columns: [table.post_id, table.hashtag_id] }),
    index('post_hashtags_hashtag_id_idx').on(table.hashtag_id),
  ],
);

export const reelyx_videos = pgTable(
  'reelyx_videos',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    post_id: uuid('post_id').references(() => posts.id, { onDelete: 'set null' }),
    creator_id: uuid('creator_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    storage_key: text('storage_key').notNull(),
    poster_key: text('poster_key'),
    caption: text('caption'),
    audio: text('audio'),
    duration_seconds: real('duration_seconds'),
    processing_status: processingStatusEnum('processing_status').notNull().default('pending'),
    visibility: visibilityStatusEnum('visibility').notNull().default('followers'),
    is_featured: boolean('is_featured').notNull().default(false),
    like_count: integer('like_count').notNull().default(0),
    comment_count: integer('comment_count').notNull().default(0),
    view_count: integer('view_count').notNull().default(0),
    share_count: integer('share_count').notNull().default(0),
    save_count: integer('save_count').notNull().default(0),
    created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updated_at: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    deleted_at: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    index('reelyx_videos_creator_id_idx').on(table.creator_id),
    index('reelyx_videos_created_at_idx').on(table.created_at),
    index('reelyx_videos_visibility_idx').on(table.visibility),
    index('reelyx_videos_processing_idx').on(table.processing_status),
    index('reelyx_videos_post_id_idx').on(table.post_id),
    index('reelyx_videos_deleted_at_idx').on(table.deleted_at),
  ],
);

export const reelyx_likes = pgTable(
  'reelyx_likes',
  {
    video_id: uuid('video_id')
      .notNull()
      .references(() => reelyx_videos.id, { onDelete: 'cascade' }),
    user_id: uuid('user_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.video_id, table.user_id] }),
    index('reelyx_likes_user_id_idx').on(table.user_id),
    index('reelyx_likes_created_at_idx').on(table.created_at),
  ],
);

export const reelyx_comments = pgTable(
  'reelyx_comments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    video_id: uuid('video_id')
      .notNull()
      .references(() => reelyx_videos.id, { onDelete: 'cascade' }),
    author_id: uuid('author_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    body: text('body').notNull(),
    created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    deleted_at: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    index('reelyx_comments_video_id_idx').on(table.video_id),
    index('reelyx_comments_author_id_idx').on(table.author_id),
    index('reelyx_comments_created_at_idx').on(table.created_at),
  ],
);

export const reelyx_views = pgTable(
  'reelyx_views',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    video_id: uuid('video_id')
      .notNull()
      .references(() => reelyx_videos.id, { onDelete: 'cascade' }),
    viewer_id: uuid('viewer_id').references(() => profiles.id, { onDelete: 'set null' }),
    session_id: text('session_id').notNull(),
    created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('reelyx_views_video_session_unique').on(table.video_id, table.session_id),
    index('reelyx_views_viewer_id_idx').on(table.viewer_id),
    index('reelyx_views_created_at_idx').on(table.created_at),
  ],
);

export const reelyx_saves = pgTable(
  'reelyx_saves',
  {
    video_id: uuid('video_id')
      .notNull()
      .references(() => reelyx_videos.id, { onDelete: 'cascade' }),
    user_id: uuid('user_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.video_id, table.user_id] }),
    index('reelyx_saves_user_id_idx').on(table.user_id),
    index('reelyx_saves_created_at_idx').on(table.created_at),
  ],
);

export const reelyx_shares = pgTable(
  'reelyx_shares',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    video_id: uuid('video_id')
      .notNull()
      .references(() => reelyx_videos.id, { onDelete: 'cascade' }),
    user_id: uuid('user_id').references(() => profiles.id, { onDelete: 'set null' }),
    platform: varchar('platform', { length: 50 }),
    created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('reelyx_shares_video_id_idx').on(table.video_id),
    index('reelyx_shares_user_id_idx').on(table.user_id),
    index('reelyx_shares_created_at_idx').on(table.created_at),
  ],
);

export const notifications = pgTable(
  'notifications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    user_id: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    type: varchar('type', { length: 100 }).notNull(),
    title: text('title').notNull(),
    body: text('body'),
    data: jsonb('data').notNull().default({}),
    read_at: timestamp('read_at', { withTimezone: true }),
    created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('notifications_user_id_idx').on(table.user_id),
    index('notifications_read_at_idx').on(table.read_at),
    index('notifications_created_at_idx').on(table.created_at),
  ],
);

export const notification_preferences = pgTable(
  'notification_preferences',
  {
    user_id: uuid('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    channels: jsonb('channels').notNull().default({}),
    flags: jsonb('flags').notNull().default({}),
    created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updated_at: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('notification_preferences_updated_at_idx').on(table.updated_at)],
);

export const notification_deliveries = pgTable(
  'notification_deliveries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    notification_id: uuid('notification_id')
      .notNull()
      .references(() => notifications.id, { onDelete: 'cascade' }),
    user_id: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    channel: varchar('channel', { length: 50 }).notNull(),
    status: deliveryStatusEnum('status').notNull().default('pending'),
    delivered_at: timestamp('delivered_at', { withTimezone: true }),
    read_at: timestamp('read_at', { withTimezone: true }),
    fails: integer('fails').notNull().default(0),
    created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('notification_deliveries_notification_id_idx').on(table.notification_id),
    index('notification_deliveries_user_id_idx').on(table.user_id),
    index('notification_deliveries_status_idx').on(table.status),
    index('notification_deliveries_created_at_idx').on(table.created_at),
  ],
);

export const notification_templates = pgTable(
  'notification_templates',
  {
    key: varchar('key', { length: 100 }).primaryKey(),
    title: text('title').notNull(),
    body: text('body'),
    type: varchar('type', { length: 100 }),
    updated_at: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('notification_templates_type_idx').on(table.type)],
);

export const announcements = pgTable(
  'announcements',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    title: text('title').notNull(),
    body: text('body'),
    audience: jsonb('audience').notNull().default({}),
    template_key: varchar('template_key', { length: 100 }).references(
      () => notification_templates.key,
      { onDelete: 'set null' },
    ),
    status: notificationStatusEnum('status').notNull().default('draft'),
    scheduled_for: timestamp('scheduled_for', { withTimezone: true }),
    sent_at: timestamp('sent_at', { withTimezone: true }),
    created_by: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('announcements_status_idx').on(table.status),
    index('announcements_scheduled_for_idx').on(table.scheduled_for),
    index('announcements_created_by_idx').on(table.created_by),
    index('announcements_created_at_idx').on(table.created_at),
  ],
);

export const reports = pgTable(
  'reports',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    reporter_id: uuid('reporter_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    reported_user_id: uuid('reported_user_id').references(() => profiles.id, {
      onDelete: 'set null',
    }),
    post_id: uuid('post_id').references(() => posts.id, { onDelete: 'set null' }),
    reelyx_id: uuid('reelyx_id').references(() => reelyx_videos.id, { onDelete: 'set null' }),
    comment_id: uuid('comment_id').references(() => comments.id, { onDelete: 'set null' }),
    category: reportCategoryEnum('category').notNull().default('other'),
    reason: text('reason').notNull(),
    priority: ticketPriorityEnum('priority').notNull().default('normal'),
    status: reportStatusEnum('status').notNull().default('open'),
    assigned_to: uuid('assigned_to').references(() => users.id, { onDelete: 'set null' }),
    resolution_notes: text('resolution_notes'),
    created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updated_at: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    resolved_at: timestamp('resolved_at', { withTimezone: true }),
  },
  (table) => [
    index('reports_reporter_id_idx').on(table.reporter_id),
    index('reports_reported_user_id_idx').on(table.reported_user_id),
    index('reports_post_id_idx').on(table.post_id),
    index('reports_reelyx_id_idx').on(table.reelyx_id),
    index('reports_comment_id_idx').on(table.comment_id),
    index('reports_status_idx').on(table.status),
    index('reports_assigned_to_idx').on(table.assigned_to),
    index('reports_created_at_idx').on(table.created_at),
  ],
);

export const moderation_actions = pgTable(
  'moderation_actions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    report_id: uuid('report_id').references(() => reports.id, { onDelete: 'set null' }),
    actor_id: uuid('actor_id').references(() => users.id, { onDelete: 'set null' }),
    target_type: varchar('target_type', { length: 50 }).notNull(),
    target_id: varchar('target_id', { length: 100 }).notNull(),
    action: varchar('action', { length: 100 }).notNull(),
    reason: text('reason'),
    created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('moderation_actions_report_id_idx').on(table.report_id),
    index('moderation_actions_actor_id_idx').on(table.actor_id),
    index('moderation_actions_target_idx').on(table.target_type, table.target_id),
    index('moderation_actions_created_at_idx').on(table.created_at),
  ],
);

export const moderation_notes = pgTable(
  'moderation_notes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    report_id: uuid('report_id')
      .notNull()
      .references(() => reports.id, { onDelete: 'cascade' }),
    author_id: uuid('author_id').references(() => users.id, { onDelete: 'set null' }),
    body: text('body').notNull(),
    created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('moderation_notes_report_id_idx').on(table.report_id),
    index('moderation_notes_author_id_idx').on(table.author_id),
  ],
);

export const content_restrictions = pgTable(
  'content_restrictions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    target_type: varchar('target_type', { length: 50 }).notNull(),
    target_id: varchar('target_id', { length: 100 }).notNull(),
    user_id: uuid('user_id').references(() => profiles.id, { onDelete: 'set null' }),
    restriction_type: varchar('restriction_type', { length: 100 }).notNull(),
    reason: text('reason'),
    expires_at: timestamp('expires_at', { withTimezone: true }),
    created_by: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('content_restrictions_user_id_idx').on(table.user_id),
    index('content_restrictions_target_idx').on(table.target_type, table.target_id),
    index('content_restrictions_created_by_idx').on(table.created_by),
    index('content_restrictions_expires_at_idx').on(table.expires_at),
  ],
);

export const support_categories = pgTable(
  'support_categories',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    slug: varchar('slug', { length: 100 }).notNull(),
    name: text('name').notNull(),
    description: text('description'),
    created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('support_categories_slug_unique').on(table.slug)],
);

export const support_tickets = pgTable(
  'support_tickets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    user_id: uuid('user_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    category_id: uuid('category_id').references(() => support_categories.id, {
      onDelete: 'set null',
    }),
    subject: text('subject').notNull(),
    status: ticketStatusEnum('status').notNull().default('open'),
    priority: ticketPriorityEnum('priority').notNull().default('normal'),
    assigned_to: uuid('assigned_to').references(() => users.id, { onDelete: 'set null' }),
    created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updated_at: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    resolved_at: timestamp('resolved_at', { withTimezone: true }),
    closed_at: timestamp('closed_at', { withTimezone: true }),
  },
  (table) => [
    index('support_tickets_user_id_idx').on(table.user_id),
    index('support_tickets_category_id_idx').on(table.category_id),
    index('support_tickets_status_idx').on(table.status),
    index('support_tickets_assigned_to_idx').on(table.assigned_to),
    index('support_tickets_created_at_idx').on(table.created_at),
  ],
);

export const support_messages = pgTable(
  'support_messages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ticket_id: uuid('ticket_id')
      .notNull()
      .references(() => support_tickets.id, { onDelete: 'cascade' }),
    author_id: uuid('author_id').references(() => users.id, { onDelete: 'set null' }),
    author_role: varchar('author_role', { length: 50 }),
    body: text('body').notNull(),
    is_internal: boolean('is_internal').notNull().default(false),
    created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('support_messages_ticket_id_idx').on(table.ticket_id),
    index('support_messages_author_id_idx').on(table.author_id),
    index('support_messages_created_at_idx').on(table.created_at),
  ],
);

export const support_attachments = pgTable(
  'support_attachments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ticket_id: uuid('ticket_id')
      .notNull()
      .references(() => support_tickets.id, { onDelete: 'cascade' }),
    message_id: uuid('message_id').references(() => support_messages.id, {
      onDelete: 'cascade',
    }),
    storage_key: text('storage_key').notNull(),
    file_name: text('file_name').notNull(),
    content_type: text('content_type'),
    byte_size: bigint('byte_size', { mode: 'number' }),
    uploaded_by: uuid('uploaded_by').references(() => users.id, { onDelete: 'set null' }),
    created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('support_attachments_ticket_id_idx').on(table.ticket_id),
    index('support_attachments_message_id_idx').on(table.message_id),
    index('support_attachments_uploaded_by_idx').on(table.uploaded_by),
  ],
);

export const admin_roles = pgTable(
  'admin_roles',
  {
    key: varchar('key', { length: 64 }).primaryKey(),
    label: text('label').notNull(),
    description: text('description'),
    is_system: boolean('is_system').notNull().default(false),
    role: adminRoleEnum('role'),
    created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('admin_roles_role_idx').on(table.role)],
);

export const admin_permissions = pgTable(
  'admin_permissions',
  {
    key: varchar('key', { length: 100 }).primaryKey(),
    description: text('description'),
    module: varchar('module', { length: 50 }),
    created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('admin_permissions_module_idx').on(table.module)],
);

export const admin_role_permissions = pgTable(
  'admin_role_permissions',
  {
    role_key: varchar('role_key', { length: 64 })
      .notNull()
      .references(() => admin_roles.key, { onDelete: 'cascade' }),
    permission_key: varchar('permission_key', { length: 100 })
      .notNull()
      .references(() => admin_permissions.key, { onDelete: 'cascade' }),
  },
  (table) => [
    primaryKey({ columns: [table.role_key, table.permission_key] }),
    index('admin_role_permissions_permission_key_idx').on(table.permission_key),
  ],
);

export const admin_user_roles = pgTable(
  'admin_user_roles',
  {
    user_id: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role_key: varchar('role_key', { length: 64 })
      .notNull()
      .references(() => admin_roles.key, { onDelete: 'cascade' }),
    is_active: boolean('is_active').notNull().default(true),
    assigned_by: uuid('assigned_by').references(() => users.id, { onDelete: 'set null' }),
    created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updated_at: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.user_id, table.role_key] }),
    index('admin_user_roles_role_key_idx').on(table.role_key),
    index('admin_user_roles_assigned_by_idx').on(table.assigned_by),
  ],
);

export const admin_permission_overrides = pgTable(
  'admin_permission_overrides',
  {
    user_id: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    permission_key: varchar('permission_key', { length: 100 })
      .notNull()
      .references(() => admin_permissions.key, { onDelete: 'cascade' }),
    effect: permissionEffectEnum('effect').notNull(),
    granted_by: uuid('granted_by').references(() => users.id, { onDelete: 'set null' }),
    created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.user_id, table.permission_key] }),
    index('admin_permission_overrides_permission_key_idx').on(table.permission_key),
    index('admin_permission_overrides_granted_by_idx').on(table.granted_by),
  ],
);

export const admin_audit_logs = pgTable(
  'admin_audit_logs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    actor_id: uuid('actor_id').references(() => users.id, { onDelete: 'set null' }),
    action: varchar('action', { length: 100 }).notNull(),
    action_kind: auditActionEnum('action_kind'),
    target_type: varchar('target_type', { length: 50 }),
    target_id: varchar('target_id', { length: 100 }),
    changes: jsonb('changes').notNull().default({}),
    metadata: jsonb('metadata').notNull().default({}),
    ip_address: varchar('ip_address', { length: 64 }),
    user_agent: text('user_agent'),
    created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('admin_audit_logs_actor_id_idx').on(table.actor_id),
    index('admin_audit_logs_action_idx').on(table.action),
    index('admin_audit_logs_target_idx').on(table.target_type, table.target_id),
    index('admin_audit_logs_created_at_idx').on(table.created_at),
  ],
);

export const admin_sessions = pgTable(
  'admin_sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    admin_user_id: uuid('admin_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    session_token_hash: text('session_token_hash').notNull(),
    expires_at: timestamp('expires_at', { withTimezone: true }).notNull(),
    ip_address: varchar('ip_address', { length: 64 }),
    user_agent: text('user_agent'),
    revoked_at: timestamp('revoked_at', { withTimezone: true }),
    created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('admin_sessions_token_hash_unique').on(table.session_token_hash),
    index('admin_sessions_admin_user_id_idx').on(table.admin_user_id),
    index('admin_sessions_expires_at_idx').on(table.expires_at),
  ],
);

export const platform_settings = pgTable(
  'platform_settings',
  {
    key: varchar('key', { length: 100 }).primaryKey(),
    value: jsonb('value').notNull().default({}),
    description: text('description'),
    updated_by: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
    updated_at: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('platform_settings_updated_by_idx').on(table.updated_by)],
);

export const feature_flags = pgTable(
  'feature_flags',
  {
    key: varchar('key', { length: 100 }).primaryKey(),
    enabled: boolean('enabled').notNull().default(false),
    rollout: jsonb('rollout').notNull().default({}),
    updated_at: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('feature_flags_updated_at_idx').on(table.updated_at)],
);

export const system_events = pgTable(
  'system_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    event_type: varchar('event_type', { length: 100 }).notNull(),
    severity: varchar('severity', { length: 30 }).notNull(),
    message: text('message'),
    metadata: jsonb('metadata').notNull().default({}),
    created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('system_events_event_type_idx').on(table.event_type),
    index('system_events_severity_idx').on(table.severity),
    index('system_events_created_at_idx').on(table.created_at),
  ],
);

export const background_jobs = pgTable(
  'background_jobs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    job_type: varchar('job_type', { length: 100 }).notNull(),
    payload: jsonb('payload').notNull().default({}),
    status: jobStatusEnum('status').notNull().default('pending'),
    attempts: integer('attempts').notNull().default(0),
    run_at: timestamp('run_at', { withTimezone: true }).notNull().defaultNow(),
    locked_at: timestamp('locked_at', { withTimezone: true }),
    locked_by: varchar('locked_by', { length: 100 }),
    last_error: text('last_error'),
    created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    completed_at: timestamp('completed_at', { withTimezone: true }),
  },
  (table) => [
    index('background_jobs_status_idx').on(table.status),
    index('background_jobs_run_at_idx').on(table.run_at),
    index('background_jobs_created_at_idx').on(table.created_at),
    index('background_jobs_job_type_idx').on(table.job_type),
  ],
);
