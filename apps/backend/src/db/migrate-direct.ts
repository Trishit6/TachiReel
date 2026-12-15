/**
 * Direct migration script using drizzle-orm.
 * Creates all tables in the database.
 */

import 'dotenv/config';
import { drizzle } from 'drizzle-orm/mysql2';
import { createPool } from 'mysql2/promise';
import * as schema from '@tachireel/shared/db';
import { config } from '../config';

async function main() {
  console.log('Creating database tables...');

  const pool = createPool({
    host: config.db.host,
    port: config.db.port,
    user: config.db.user,
    password: config.db.password,
    database: config.db.name,
    connectionLimit: 10,
    acquireTimeout: 30000,
    idleTimeout: 300000,
    ssl: config.db.ssl ? { rejectUnauthorized: false } : undefined,
  });

  const db = drizzle(pool, { schema, mode: 'default' });

  try {
    // Create all tables using raw SQL (since drizzle-kit has issues)
    console.log('Creating tables...');
    
    // Users table
    await pool.execute(`
      CREATE TABLE IF NOT EXISTS \`users\` (
        \`id\` VARCHAR(36) PRIMARY KEY,
        \`clerk_user_id\` VARCHAR(255) UNIQUE,
        \`email\` VARCHAR(255),
        \`username\` VARCHAR(50) UNIQUE,
        \`display_name\` VARCHAR(100),
        \`avatar_url\` TEXT,
        \`avatar_storage_id\` VARCHAR(255),
        \`bio\` TEXT,
        \`date_of_birth\` VARCHAR(10),
        \`is_minor\` BOOLEAN DEFAULT FALSE,
        \`guardian_consent_status\` VARCHAR(20) DEFAULT 'not_required',
        \`account_status\` VARCHAR(20) DEFAULT 'active',
        \`profile_visibility\` VARCHAR(20) DEFAULT 'public',
        \`sensitive_content_opt_in\` BOOLEAN DEFAULT FALSE,
        \`sensitive_content_reviewed\` BOOLEAN DEFAULT FALSE,
        \`is_staff\` BOOLEAN DEFAULT FALSE,
        \`admin_role\` VARCHAR(50),
        \`last_seen_at\` BIGINT,
        \`show_activity_status\` BOOLEAN DEFAULT TRUE,
        \`created_at\` BIGINT NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
        \`updated_at\` BIGINT NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000) ON UPDATE (UNIX_TIMESTAMP() * 1000),
        INDEX \`users_by_clerk_user_id\` (\`clerk_user_id\`),
        INDEX \`users_by_username\` (\`username\`),
        INDEX \`users_by_account_status\` (\`account_status\`),
        INDEX \`users_by_display_name\` (\`display_name\`),
        INDEX \`users_by_avatar_storage_id\` (\`avatar_storage_id\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    console.log('✓ users table created');

    // Posts table
    await pool.execute(`
      CREATE TABLE IF NOT EXISTS \`posts\` (
        \`id\` VARCHAR(36) PRIMARY KEY,
        \`author_id\` VARCHAR(36) NOT NULL,
        \`caption\` TEXT NOT NULL,
        \`topic\` VARCHAR(100),
        \`media_type\` VARCHAR(10) NOT NULL,
        \`media_storage_id\` VARCHAR(500) NOT NULL,
        \`thumbnail_storage_id\` VARCHAR(500),
        \`sensitive_review_status\` VARCHAR(20) DEFAULT 'pending',
        \`view_count\` INT DEFAULT 0,
        \`share_count\` INT DEFAULT 0,
        \`featured\` BOOLEAN DEFAULT FALSE,
        \`visibility\` VARCHAR(20) DEFAULT 'public',
        \`publish_status\` VARCHAR(20) DEFAULT 'published',
        \`scheduled_for\` BIGINT,
        \`published_at\` BIGINT,
        \`is_pinned\` BOOLEAN DEFAULT FALSE,
        \`pinned_at\` BIGINT,
        \`created_at\` BIGINT NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
        \`updated_at\` BIGINT NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000) ON UPDATE (UNIX_TIMESTAMP() * 1000),
        INDEX \`posts_by_author\` (\`author_id\`),
        INDEX \`posts_by_sensitive_review_status\` (\`sensitive_review_status\`),
        INDEX \`posts_by_media_type\` (\`media_type\`, \`sensitive_review_status\`),
        INDEX \`posts_by_media_storage_id\` (\`media_storage_id\`),
        INDEX \`posts_by_thumbnail_storage_id\` (\`thumbnail_storage_id\`),
        INDEX \`posts_by_created_at\` (\`created_at\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    console.log('✓ posts table created');

    // Comments table
    await pool.execute(`
      CREATE TABLE IF NOT EXISTS \`comments\` (
        \`id\` VARCHAR(36) PRIMARY KEY,
        \`post_id\` VARCHAR(36) NOT NULL,
        \`author_id\` VARCHAR(36) NOT NULL,
        \`body\` TEXT NOT NULL,
        \`reply_to\` VARCHAR(36),
        \`created_at\` BIGINT NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
        \`updated_at\` BIGINT NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000) ON UPDATE (UNIX_TIMESTAMP() * 1000),
        INDEX \`comments_by_post\` (\`post_id\`),
        INDEX \`comments_by_author\` (\`author_id\`),
        INDEX \`comments_by_reply_to\` (\`reply_to\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    console.log('✓ comments table created');

    // Follows table
    await pool.execute(`
      CREATE TABLE IF NOT EXISTS \`follows\` (
        \`id\` VARCHAR(36) PRIMARY KEY,
        \`follower_id\` VARCHAR(36) NOT NULL,
        \`followed_id\` VARCHAR(36) NOT NULL,
        \`status\` VARCHAR(20) DEFAULT 'pending',
        \`created_at\` BIGINT NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
        UNIQUE INDEX \`follows_by_follower\` (\`follower_id\`, \`followed_id\`),
        INDEX \`follows_by_followed\` (\`followed_id\`, \`status\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    console.log('✓ follows table created');

    // Blocks table
    await pool.execute(`
      CREATE TABLE IF NOT EXISTS \`blocks\` (
        \`id\` VARCHAR(36) PRIMARY KEY,
        \`blocker_id\` VARCHAR(36) NOT NULL,
        \`blocked_id\` VARCHAR(36) NOT NULL,
        \`created_at\` BIGINT NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
        UNIQUE INDEX \`blocks_by_blocker\` (\`blocker_id\`, \`blocked_id\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    console.log('✓ blocks table created');

    // Conversations table
    await pool.execute(`
      CREATE TABLE IF NOT EXISTS \`conversations\` (
        \`id\` VARCHAR(36) PRIMARY KEY,
        \`member_ids\` JSON NOT NULL,
        \`last_message_preview\` TEXT,
        \`updated_at\` BIGINT NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
        \`created_at\` BIGINT NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
        INDEX \`conversations_by_members\` (\`member_ids\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    console.log('✓ conversations table created');

    // Messages table
    await pool.execute(`
      CREATE TABLE IF NOT EXISTS \`messages\` (
        \`id\` VARCHAR(36) PRIMARY KEY,
        \`conversation_id\` VARCHAR(36) NOT NULL,
        \`sender_id\` VARCHAR(36) NOT NULL,
        \`body\` TEXT NOT NULL,
        \`client_message_id\` VARCHAR(100),
        \`kind\` VARCHAR(20),
        \`post_id\` VARCHAR(36),
        \`unsent_at\` BIGINT,
        \`edited_at\` BIGINT,
        \`reply_to\` JSON,
        \`created_at\` BIGINT NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
        \`updated_at\` BIGINT NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000) ON UPDATE (UNIX_TIMESTAMP() * 1000),
        INDEX \`messages_by_conversation\` (\`conversation_id\`),
        UNIQUE INDEX \`messages_by_sender_client_id\` (\`conversation_id\`, \`sender_id\`, \`client_message_id\`),
        INDEX \`messages_by_created_at\` (\`created_at\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    console.log('✓ messages table created');

    // Message hidden table
    await pool.execute(`
      CREATE TABLE IF NOT EXISTS \`message_hidden\` (
        \`id\` VARCHAR(36) PRIMARY KEY,
        \`message_id\` VARCHAR(36) NOT NULL,
        \`user_id\` VARCHAR(36) NOT NULL,
        \`created_at\` BIGINT NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
        UNIQUE INDEX \`message_hidden_by_user_message\` (\`user_id\`, \`message_id\`),
        INDEX \`message_hidden_by_message\` (\`message_id\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    console.log('✓ message_hidden table created');

    // Existing databases predate message editing, so add the column in place.
    await pool.execute('ALTER TABLE `messages` ADD COLUMN IF NOT EXISTS `edited_at` BIGINT');

    // Message reactions table
    await pool.execute(`
      CREATE TABLE IF NOT EXISTS \`message_reactions\` (
        \`id\` VARCHAR(36) PRIMARY KEY,
        \`message_id\` VARCHAR(36) NOT NULL,
        \`user_id\` VARCHAR(36) NOT NULL,
        \`emoji\` VARCHAR(16) NOT NULL,
        \`created_at\` BIGINT NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
        UNIQUE INDEX \`message_reactions_by_message_user\` (\`message_id\`, \`user_id\`),
        INDEX \`message_reactions_by_message\` (\`message_id\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    console.log('✓ message_reactions table created');

    // Conversation reads table
    await pool.execute(`
      CREATE TABLE IF NOT EXISTS \`conversation_reads\` (
        \`id\` VARCHAR(36) PRIMARY KEY,
        \`conversation_id\` VARCHAR(36) NOT NULL,
        \`user_id\` VARCHAR(36) NOT NULL,
        \`read_at\` BIGINT NOT NULL,
        \`unread_count\` INT DEFAULT 0,
        UNIQUE INDEX \`conversation_reads_by_conversation_user\` (\`conversation_id\`, \`user_id\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    console.log('✓ conversation_reads table created');

    // Typing state table
    await pool.execute(`
      CREATE TABLE IF NOT EXISTS \`typing_state\` (
        \`id\` VARCHAR(36) PRIMARY KEY,
        \`conversation_id\` VARCHAR(36) NOT NULL,
        \`user_id\` VARCHAR(36) NOT NULL,
        \`updated_at\` BIGINT NOT NULL,
        UNIQUE INDEX \`typing_state_by_conversation_user\` (\`conversation_id\`, \`user_id\`),
        INDEX \`typing_state_by_conversation\` (\`conversation_id\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    console.log('✓ typing_state table created');

    // Notifications table
    await pool.execute(`
      CREATE TABLE IF NOT EXISTS \`notifications\` (
        \`id\` VARCHAR(36) PRIMARY KEY,
        \`user_id\` VARCHAR(36) NOT NULL,
        \`type\` VARCHAR(50) NOT NULL,
        \`body\` TEXT,
        \`actor_id\` VARCHAR(36),
        \`target_id\` VARCHAR(255),
        \`read\` BOOLEAN DEFAULT FALSE,
        \`dedupe_key\` VARCHAR(255),
        \`created_at\` BIGINT NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
        INDEX \`notifications_by_user\` (\`user_id\`),
        INDEX \`notifications_by_user_dedupe_key\` (\`user_id\`, \`dedupe_key\`),
        INDEX \`notifications_by_user_type_actor\` (\`user_id\`, \`type\`, \`actor_id\`),
        INDEX \`notifications_by_created_at\` (\`created_at\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    console.log('✓ notifications table created');

    // Push tokens table
    await pool.execute(`
      CREATE TABLE IF NOT EXISTS \`push_tokens\` (
        \`id\` VARCHAR(36) PRIMARY KEY,
        \`user_id\` VARCHAR(36) NOT NULL,
        \`token\` VARCHAR(500) NOT NULL,
        \`platform\` VARCHAR(10) NOT NULL,
        \`device_id\` VARCHAR(255),
        \`updated_at\` BIGINT NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
        INDEX \`push_tokens_by_user\` (\`user_id\`),
        UNIQUE INDEX \`push_tokens_by_token\` (\`token\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    console.log('✓ push_tokens table created');

    // Reports table
    await pool.execute(`
      CREATE TABLE IF NOT EXISTS \`reports\` (
        \`id\` VARCHAR(36) PRIMARY KEY,
        \`reporter_id\` VARCHAR(36) NOT NULL,
        \`kind\` VARCHAR(20) NOT NULL,
        \`target_id\` VARCHAR(36) NOT NULL,
        \`category\` VARCHAR(50) NOT NULL,
        \`details\` TEXT,
        \`status\` VARCHAR(20) DEFAULT 'open',
        \`priority\` VARCHAR(20),
        \`assigned_to\` VARCHAR(36),
        \`created_at\` BIGINT NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
        \`updated_at\` BIGINT NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000) ON UPDATE (UNIX_TIMESTAMP() * 1000),
        INDEX \`reports_by_status\` (\`status\`),
        INDEX \`reports_by_reporter\` (\`reporter_id\`),
        INDEX \`reports_by_target\` (\`target_id\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    console.log('✓ reports table created');

    // Guardian consent requests table
    await pool.execute(`
      CREATE TABLE IF NOT EXISTS \`guardian_consent_requests\` (
        \`id\` VARCHAR(36) PRIMARY KEY,
        \`minor_id\` VARCHAR(36) NOT NULL,
        \`token\` VARCHAR(255) NOT NULL,
        \`status\` VARCHAR(20) DEFAULT 'pending',
        \`guardian_email\` VARCHAR(255),
        \`expires_at\` BIGINT NOT NULL,
        \`created_at\` BIGINT NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
        INDEX \`guardian_consent_by_minor\` (\`minor_id\`),
        UNIQUE INDEX \`guardian_consent_by_token\` (\`token\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    console.log('✓ guardian_consent_requests table created');

    // User settings table
    await pool.execute(`
      CREATE TABLE IF NOT EXISTS \`user_settings\` (
        \`id\` VARCHAR(36) PRIMARY KEY,
        \`user_id\` VARCHAR(36) NOT NULL UNIQUE,
        \`playback_prefs\` TEXT,
        INDEX \`user_settings_by_user\` (\`user_id\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    console.log('✓ user_settings table created');

    // Support tickets table
    await pool.execute(`
      CREATE TABLE IF NOT EXISTS \`support_tickets\` (
        \`id\` VARCHAR(36) PRIMARY KEY,
        \`user_id\` VARCHAR(36) NOT NULL,
        \`subject\` VARCHAR(255) NOT NULL,
        \`category\` VARCHAR(50),
        \`status\` VARCHAR(20) DEFAULT 'open',
        \`resolved_at\` BIGINT,
        \`assigned_to\` VARCHAR(36),
        \`priority\` VARCHAR(20),
        \`created_at\` BIGINT NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
        \`updated_at\` BIGINT NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000) ON UPDATE (UNIX_TIMESTAMP() * 1000),
        INDEX \`support_tickets_by_user\` (\`user_id\`),
        INDEX \`support_tickets_by_status\` (\`status\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    console.log('✓ support_tickets table created');

    // Support ticket messages table
    await pool.execute(`
      CREATE TABLE IF NOT EXISTS \`support_ticket_messages\` (
        \`id\` VARCHAR(36) PRIMARY KEY,
        \`ticket_id\` VARCHAR(36) NOT NULL,
        \`author_id\` VARCHAR(36) NOT NULL,
        \`author_role\` VARCHAR(10) NOT NULL,
        \`body\` TEXT NOT NULL,
        \`is_internal\` BOOLEAN DEFAULT FALSE,
        \`created_at\` BIGINT NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
        INDEX \`support_ticket_messages_by_ticket\` (\`ticket_id\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    console.log('✓ support_ticket_messages table created');

    // Support ticket attachments table
    await pool.execute(`
      CREATE TABLE IF NOT EXISTS \`support_ticket_attachments\` (
        \`id\` VARCHAR(36) PRIMARY KEY,
        \`ticket_id\` VARCHAR(36) NOT NULL,
        \`message_id\` VARCHAR(36),
        \`storage_id\` VARCHAR(255) NOT NULL,
        \`name\` VARCHAR(255),
        \`content_type\` VARCHAR(100),
        \`size\` INT,
        \`created_at\` BIGINT NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
        INDEX \`support_ticket_attachments_by_ticket\` (\`ticket_id\`),
        INDEX \`support_ticket_attachments_by_storage_id\` (\`storage_id\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    console.log('✓ support_ticket_attachments table created');

    // Help articles table
    await pool.execute(`
      CREATE TABLE IF NOT EXISTS \`help_articles\` (
        \`id\` VARCHAR(36) PRIMARY KEY,
        \`slug\` VARCHAR(100) NOT NULL UNIQUE,
        \`title\` VARCHAR(255) NOT NULL,
        \`body\` TEXT NOT NULL,
        \`category\` VARCHAR(50),
        \`published\` BOOLEAN DEFAULT FALSE,
        \`created_at\` BIGINT NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
        \`updated_at\` BIGINT NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000) ON UPDATE (UNIX_TIMESTAMP() * 1000),
        INDEX \`help_articles_by_slug\` (\`slug\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    console.log('✓ help_articles table created');

    // Account notices table
    await pool.execute(`
      CREATE TABLE IF NOT EXISTS \`account_notices\` (
        \`id\` VARCHAR(36) PRIMARY KEY,
        \`user_id\` VARCHAR(36) NOT NULL,
        \`title\` VARCHAR(255) NOT NULL,
        \`body\` TEXT NOT NULL,
        \`read\` BOOLEAN DEFAULT FALSE,
        \`created_at\` BIGINT NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
        INDEX \`account_notices_by_user\` (\`user_id\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    console.log('✓ account_notices table created');

    // Deletion requests table
    await pool.execute(`
      CREATE TABLE IF NOT EXISTS \`deletion_requests\` (
        \`id\` VARCHAR(36) PRIMARY KEY,
        \`user_id\` VARCHAR(36) NOT NULL,
        \`reason\` TEXT,
        \`due_at\` BIGINT NOT NULL,
        \`cancelled\` BOOLEAN DEFAULT FALSE,
        \`created_at\` BIGINT NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
        INDEX \`deletion_requests_by_user\` (\`user_id\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    console.log('✓ deletion_requests table created');

    // Audit log table
    await pool.execute(`
      CREATE TABLE IF NOT EXISTS \`audit_log\` (
        \`id\` VARCHAR(36) PRIMARY KEY,
        \`actor_id\` VARCHAR(36),
        \`event\` VARCHAR(100) NOT NULL,
        \`data\` TEXT,
        \`created_at\` BIGINT NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
        INDEX \`audit_log_by_actor\` (\`actor_id\`),
        INDEX \`audit_log_by_event\` (\`event\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    console.log('✓ audit_log table created');

    // Admin notes table
    await pool.execute(`
      CREATE TABLE IF NOT EXISTS \`admin_notes\` (
        \`id\` VARCHAR(36) PRIMARY KEY,
        \`user_id\` VARCHAR(36) NOT NULL,
        \`author_id\` VARCHAR(36) NOT NULL,
        \`body\` TEXT NOT NULL,
        \`created_at\` BIGINT NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
        INDEX \`admin_notes_by_user\` (\`user_id\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    console.log('✓ admin_notes table created');

    // Email throttle table
    await pool.execute(`
      CREATE TABLE IF NOT EXISTS \`email_throttle\` (
        \`id\` VARCHAR(36) PRIMARY KEY,
        \`key\` VARCHAR(255) NOT NULL,
        \`window_start\` BIGINT NOT NULL,
        \`count\` INT DEFAULT 0,
        UNIQUE INDEX \`email_throttle_by_key\` (\`key\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    console.log('✓ email_throttle table created');

    // Media uploads table
    await pool.execute(`
      CREATE TABLE IF NOT EXISTS \`media_uploads\` (
        \`id\` VARCHAR(36) PRIMARY KEY,
        \`user_id\` VARCHAR(36) NOT NULL,
        \`bucket\` VARCHAR(20) NOT NULL,
        \`content_type\` VARCHAR(100) NOT NULL,
        \`expires_at\` BIGINT NOT NULL,
        \`storage_id\` VARCHAR(36),
        \`provider\` VARCHAR(20) DEFAULT 'local',
        \`object_key\` VARCHAR(500),
        \`size\` INT,
        \`confirmed_at\` BIGINT,
        \`created_at\` BIGINT NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
        INDEX \`media_uploads_by_storage_id\` (\`storage_id\`),
        INDEX \`media_uploads_by_object_key\` (\`object_key\`),
        INDEX \`media_uploads_by_user\` (\`user_id\`),
        INDEX \`media_uploads_by_expires_at\` (\`expires_at\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    console.log('✓ media_uploads table created');

    // Saved posts table
    await pool.execute(`
      CREATE TABLE IF NOT EXISTS \`saved_posts\` (
        \`id\` VARCHAR(36) PRIMARY KEY,
        \`post_id\` VARCHAR(36) NOT NULL,
        \`user_id\` VARCHAR(36) NOT NULL,
        \`created_at\` BIGINT NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
        INDEX \`saved_posts_by_user\` (\`user_id\`),
        INDEX \`saved_posts_by_post\` (\`post_id\`),
        UNIQUE INDEX \`saved_posts_unique_user_post\` (\`user_id\`, \`post_id\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    console.log('✓ saved_posts table created');

    // Post views table
    await pool.execute(`
      CREATE TABLE IF NOT EXISTS \`post_views\` (
        \`id\` VARCHAR(36) PRIMARY KEY,
        \`post_id\` VARCHAR(36) NOT NULL,
        \`user_id\` VARCHAR(36) NOT NULL,
        \`day\` VARCHAR(10) NOT NULL,
        \`created_at\` BIGINT NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
        UNIQUE INDEX \`post_views_by_post_user_day\` (\`post_id\`, \`user_id\`, \`day\`),
        INDEX \`post_views_by_user\` (\`user_id\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    console.log('✓ post_views table created');

    // Post likes table
    await pool.execute(`
      CREATE TABLE IF NOT EXISTS \`post_likes\` (
        \`id\` VARCHAR(36) PRIMARY KEY,
        \`post_id\` VARCHAR(36) NOT NULL,
        \`user_id\` VARCHAR(36) NOT NULL,
        \`created_at\` BIGINT NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
        INDEX \`post_likes_by_post\` (\`post_id\`),
        UNIQUE INDEX \`post_likes_by_user_post\` (\`user_id\`, \`post_id\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    console.log('✓ post_likes table created');

    // Comment likes table
    await pool.execute(`
      CREATE TABLE IF NOT EXISTS \`comment_likes\` (
        \`id\` VARCHAR(36) PRIMARY KEY,
        \`comment_id\` VARCHAR(36) NOT NULL,
        \`user_id\` VARCHAR(36) NOT NULL,
        \`created_at\` BIGINT NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
        INDEX \`comment_likes_by_comment\` (\`comment_id\`),
        UNIQUE INDEX \`comment_likes_by_user_comment\` (\`user_id\`, \`comment_id\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    console.log('✓ comment_likes table created');

    // Calls table
    await pool.execute(`
      CREATE TABLE IF NOT EXISTS \`calls\` (
        \`id\` VARCHAR(36) PRIMARY KEY,
        \`caller_id\` VARCHAR(36) NOT NULL,
        \`callee_id\` VARCHAR(36) NOT NULL,
        \`type\` VARCHAR(10) NOT NULL,
        \`status\` VARCHAR(20) DEFAULT 'ringing',
        \`started_at\` BIGINT,
        \`ended_at\` BIGINT,
        \`created_at\` BIGINT NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
        \`updated_at\` BIGINT NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000) ON UPDATE (UNIX_TIMESTAMP() * 1000),
        INDEX \`calls_by_caller\` (\`caller_id\`),
        INDEX \`calls_by_callee\` (\`callee_id\`),
        INDEX \`calls_by_status\` (\`status\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    console.log('✓ calls table created');

    // Call signals table
    await pool.execute(`
      CREATE TABLE IF NOT EXISTS \`call_signals\` (
        \`id\` VARCHAR(36) PRIMARY KEY,
        \`call_id\` VARCHAR(36) NOT NULL,
        \`sender_id\` VARCHAR(36) NOT NULL,
        \`type\` VARCHAR(20) NOT NULL,
        \`payload\` TEXT NOT NULL,
        \`created_at\` BIGINT NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
        INDEX \`call_signals_by_call\` (\`call_id\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    console.log('✓ call_signals table created');

    console.log('\n✅ All tables created successfully!');

  } catch (error) {
    console.error('Error creating tables:', error);
    throw error;
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error('Fatal error:', error);
  process.exit(1);
});