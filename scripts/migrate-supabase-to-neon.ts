import 'dotenv/config';
import { createHash } from 'node:crypto';
import pg, { type PoolClient } from 'pg';

type Row = Record<string, unknown>;
type Transform = (value: unknown, row: Row) => unknown;

type ColumnMap = {
  target: string;
  source?: string;
  value?: unknown;
  required?: boolean;
  transform?: Transform;
};

type ImportSpec = {
  name: string;
  source: string | null;
  target: string;
  columns: ColumnMap[];
  extraSources?: string[];
  filter?: string;
  targetFilter?: string;
  distinct?: boolean;
  note?: string;
};

type OrphanCheck = {
  label: string;
  table: string;
  column: string;
  refTable: string;
  refColumn: string;
};

const BATCH_SIZE = 500;
const SUPPORT_CATEGORIES = ['account', 'safety', 'content', 'reelyx', 'other'] as const;

function quote(value: string): string {
  return `"${value.replaceAll('"', '""')}"`;
}

function qualified(table: string): string {
  const parts = table.split('.');
  return parts.length === 2 ? `${quote(parts[0]!)}.${quote(parts[1]!)}` : `${quote('public')}.${quote(table)}`;
}

function fingerprint(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 12);
}

function endpoint(value: string): string | null {
  try {
    const parsed = new URL(value);
    if (!parsed.protocol.startsWith('postgres')) return null;
    const port = parsed.port || (parsed.protocol === 'postgresql:' || parsed.protocol === 'postgres:' ? '5432' : '');
    const database = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
    if (!parsed.hostname || !database) return null;
    return `${parsed.hostname.toLowerCase()}:${port}/${database.toLowerCase()}`;
  } catch {
    return null;
  }
}

function deterministicUuid(value: string): string {
  const hex = createHash('sha256').update(value).digest().subarray(0, 16).toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

function truncate(length: number): Transform {
  return (value) => (typeof value === 'string' ? value.slice(0, length) : value);
}

function audience(value: unknown, row: Row): unknown {
  const selected = Array.isArray(row.target_user_ids) ? row.target_user_ids : [];
  if (value === 'selected') return { selected };
  return { all: true };
}

const SPECS: ImportSpec[] = [
  {
    name: 'auth identity placeholders',
    source: 'public.profiles',
    target: 'users',
    columns: [
      { target: 'id', source: 'id', required: true },
      { target: 'email', source: 'id', transform: (value) => `${String(value)}@migrated.invalid` },
      { target: 'emailVerified', value: false },
      { target: 'name', source: 'display_name' },
      { target: 'username', source: 'username', required: true, transform: truncate(50) },
      { target: 'display_name', source: 'display_name' },
      { target: 'date_of_birth', source: 'date_of_birth' },
      { target: 'is_minor', source: 'is_minor' },
      { target: 'account_status', source: 'account_status' },
      { target: 'profile_visibility', source: 'profile_visibility' },
      { target: 'guardian_consent_status', source: 'guardian_consent_status' },
      { target: 'sensitive_content_opt_in', source: 'sensitive_content_opt_in' },
      { target: 'country', source: 'country_code', transform: truncate(2) },
      { target: 'createdAt', source: 'created_at' },
      { target: 'updatedAt', source: 'updated_at' },
    ],
    note: 'no Supabase auth rows; placeholder email requires manual reconciliation and password reset',
  },
  {
    name: 'profiles',
    source: 'public.profiles',
    target: 'profiles',
    columns: [
      { target: 'id', source: 'id', required: true },
      { target: 'username', source: 'username', required: true, transform: truncate(50) },
      { target: 'display_name', source: 'display_name' },
      { target: 'bio', source: 'bio' },
      { target: 'avatar_url', source: 'avatar_url' },
      { target: 'is_minor', source: 'is_minor' },
      { target: 'account_status', source: 'account_status' },
      { target: 'profile_visibility', source: 'profile_visibility' },
      { target: 'guardian_consent_status', source: 'guardian_consent_status' },
      { target: 'sensitive_content_opt_in', source: 'sensitive_content_opt_in' },
      { target: 'date_of_birth', source: 'date_of_birth' },
      { target: 'country', source: 'country_code', transform: truncate(2) },
      { target: 'followers_count', value: 0 },
      { target: 'following_count', value: 0 },
      { target: 'posts_count', value: 0 },
      { target: 'reelyx_count', value: 0 },
      { target: 'created_at', source: 'created_at' },
      { target: 'updated_at', source: 'updated_at' },
    ],
  },
  {
    name: 'user settings',
    source: 'public.profiles',
    target: 'user_settings',
    columns: [
      { target: 'user_id', source: 'id', required: true },
      { target: 'settings', value: {} },
      { target: 'push_enabled', value: true },
      { target: 'email_enabled', value: true },
      { target: 'in_app_enabled', value: true },
      { target: 'created_at', source: 'created_at' },
      { target: 'updated_at', source: 'updated_at' },
    ],
  },
  {
    name: 'notification preferences',
    source: 'public.profiles',
    target: 'notification_preferences',
    columns: [
      { target: 'user_id', source: 'id', required: true },
      { target: 'channels', value: {} },
      { target: 'flags', value: {} },
      { target: 'created_at', source: 'created_at' },
      { target: 'updated_at', source: 'updated_at' },
    ],
  },
  { name: 'follows', source: 'public.follows', target: 'follows', columns: [
    { target: 'follower_id', source: 'follower_id', required: true },
    { target: 'followed_id', source: 'followed_id', required: true },
    { target: 'status', source: 'status' },
    { target: 'created_at', source: 'created_at' },
  ] },
  { name: 'blocks', source: 'public.blocks', target: 'blocks', columns: [
    { target: 'blocker_id', source: 'blocker_id', required: true },
    { target: 'blocked_id', source: 'blocked_id', required: true },
    { target: 'created_at', source: 'created_at' },
  ] },
  {
    name: 'posts (photo)',
    source: 'public.posts',
    target: 'posts',
    filter: "media_type is distinct from 'video'",
    targetFilter: "media_type <> 'video'",
    columns: [
      { target: 'id', source: 'id', required: true },
      { target: 'author_id', source: 'author_id', required: true },
      { target: 'caption', source: 'caption' },
      { target: 'media_type', value: 'photo' },
      { target: 'media_key', source: 'media_key', required: true },
      { target: 'thumbnail_key', source: 'thumbnail_key' },
      { target: 'topic', source: 'topic' },
      { target: 'visibility', source: 'visibility' },
      { target: 'sensitive_review_status', source: 'sensitive_review_status' },
      { target: 'is_featured', source: 'is_featured' },
      { target: 'like_count', value: 0 },
      { target: 'comment_count', value: 0 },
      { target: 'created_at', source: 'created_at' },
      { target: 'updated_at', source: 'created_at' },
      { target: 'removed_at', source: 'removed_at' },
    ],
    note: 'media_key and thumbnail_key are copied unchanged as R2 object keys',
  },
  { name: 'post media metadata', source: null, target: 'post_media', columns: [], note: 'no source table in the audited Supabase schema; keys live on posts' },
  { name: 'post likes', source: 'public.post_likes', target: 'post_likes', columns: [
    { target: 'post_id', source: 'post_id', required: true },
    { target: 'user_id', source: 'user_id', required: true },
    { target: 'created_at', source: 'created_at' },
  ] },
  { name: 'comments', source: 'public.comments', target: 'comments', columns: [
    { target: 'id', source: 'id', required: true },
    { target: 'post_id', source: 'post_id', required: true },
    { target: 'author_id', source: 'author_id', required: true },
    { target: 'body', source: 'body' },
    { target: 'created_at', source: 'created_at' },
  ] },
  { name: 'comment replies', source: null, target: 'comment_replies', columns: [], note: 'no source table; comments.parent_id was not used' },
  { name: 'saved posts', source: 'public.saved_posts', target: 'saved_posts', columns: [
    { target: 'user_id', source: 'user_id', required: true },
    { target: 'post_id', source: 'post_id', required: true },
    { target: 'created_at', source: 'created_at' },
  ] },
  { name: 'hashtags', source: null, target: 'hashtags', columns: [], note: 'no source table' },
  { name: 'post hashtags', source: null, target: 'post_hashtags', columns: [], note: 'no source table' },
  {
    name: 'Reelyx videos',
    source: 'public.posts',
    target: 'reelyx_videos',
    filter: "media_type = 'video'",
    columns: [
      { target: 'id', source: 'id', required: true },
      { target: 'post_id', value: null },
      { target: 'creator_id', source: 'author_id', required: true },
      { target: 'storage_key', source: 'media_key', required: true },
      { target: 'poster_key', source: 'thumbnail_key' },
      { target: 'caption', source: 'caption' },
      { target: 'audio', value: null },
      { target: 'duration_seconds', value: null },
      { target: 'processing_status', value: 'ready' },
      { target: 'visibility', source: 'visibility' },
      { target: 'is_featured', source: 'is_featured' },
      { target: 'like_count', value: 0 },
      { target: 'comment_count', value: 0 },
      { target: 'view_count', value: 0 },
      { target: 'share_count', value: 0 },
      { target: 'save_count', value: 0 },
      { target: 'created_at', source: 'created_at' },
      { target: 'updated_at', source: 'created_at' },
      { target: 'deleted_at', value: null },
    ],
    note: 'Reelyx was a video post subtype; processing_status=ready is an assumption to verify',
  },
  { name: 'Reelyx likes', source: null, target: 'reelyx_likes', columns: [], note: 'no source table' },
  { name: 'Reelyx comments', source: null, target: 'reelyx_comments', columns: [], note: 'no source table' },
  { name: 'Reelyx views', source: null, target: 'reelyx_views', columns: [], note: 'no source table' },
  { name: 'Reelyx saves', source: null, target: 'reelyx_saves', columns: [], note: 'no source table' },
  { name: 'Reelyx shares', source: null, target: 'reelyx_shares', columns: [], note: 'no source table' },
  { name: 'notifications', source: null, target: 'notifications', columns: [], note: 'Supabase notifications were derived from activity; no rows to import' },
  { name: 'notification deliveries', source: null, target: 'notification_deliveries', columns: [], note: 'depends on imported notifications' },
  {
    name: 'notification templates',
    source: 'public.admin_notification_templates',
    target: 'notification_templates',
    columns: [
      { target: 'key', source: 'key', required: true },
      { target: 'title', source: 'title' },
      { target: 'body', source: 'body' },
      { target: 'type', source: 'type' },
      { target: 'updated_at', source: 'updated_at' },
    ],
  },
  {
    name: 'announcements',
    source: 'public.admin_notifications',
    target: 'announcements',
    columns: [
      { target: 'id', source: 'id', required: true },
      { target: 'title', source: 'title' },
      { target: 'body', source: 'body' },
      { target: 'audience', source: 'audience', transform: audience },
      { target: 'template_key', source: 'template_key' },
      { target: 'status', source: 'status' },
      { target: 'scheduled_for', value: null },
      { target: 'sent_at', source: 'sent_at' },
      { target: 'created_by', source: 'created_by' },
      { target: 'created_at', source: 'created_at' },
    ],
    extraSources: ['target_user_ids'],
  },
  {
    name: 'reports',
    source: 'public.reports',
    target: 'reports',
    columns: [
      { target: 'id', source: 'id', required: true },
      { target: 'reporter_id', source: 'reporter_id', required: true },
      { target: 'reported_user_id', source: 'reported_user_id' },
      { target: 'post_id', source: 'post_id' },
      { target: 'category', value: 'other' },
      { target: 'reason', source: 'reason' },
      { target: 'priority', value: 'normal' },
      { target: 'status', source: 'status' },
      { target: 'resolution_notes', value: null },
      { target: 'created_at', source: 'created_at' },
      { target: 'updated_at', source: 'created_at' },
      { target: 'resolved_at', value: null },
    ],
    note: 'source category/priority are unmapped and use target defaults',
  },
  { name: 'moderation actions', source: null, target: 'moderation_actions', columns: [], note: 'no source table' },
  { name: 'moderation notes', source: null, target: 'moderation_notes', columns: [], note: 'no source table' },
  {
    name: 'content restrictions (warnings)',
    source: 'public.admin_user_warnings',
    target: 'content_restrictions',
    columns: [
      { target: 'target_type', value: 'user' },
      { target: 'target_id', source: 'user_id', transform: (value) => String(value) },
      { target: 'user_id', source: 'user_id' },
      { target: 'restriction_type', value: 'warning' },
      { target: 'reason', source: 'reason' },
      { target: 'expires_at', value: null },
      { target: 'created_by', source: 'issued_by' },
      { target: 'created_at', source: 'created_at' },
    ],
  },
  {
    name: 'support categories',
    source: 'public.support_tickets',
    target: 'support_categories',
    distinct: true,
    columns: [
      { target: 'id', source: 'category', required: true, transform: (value) => deterministicUuid(String(value)) },
      { target: 'slug', source: 'category', transform: (value) => String(value).slice(0, 100) },
      { target: 'name', source: 'category', transform: (value) => String(value).slice(0, 100) },
      { target: 'description', value: null },
      { target: 'created_at', value: new Date() },
    ],
    note: `expected categories: ${SUPPORT_CATEGORIES.join(', ')}`,
  },
  {
    name: 'support tickets',
    source: 'public.support_tickets',
    target: 'support_tickets',
    columns: [
      { target: 'id', source: 'id', required: true },
      { target: 'user_id', source: 'user_id', required: true },
      { target: 'category_id', source: 'category', transform: (value) => deterministicUuid(String(value)) },
      { target: 'subject', source: 'subject' },
      { target: 'status', source: 'status' },
      { target: 'priority', value: 'normal' },
      { target: 'assigned_to', value: null },
      { target: 'created_at', source: 'created_at' },
      { target: 'updated_at', source: 'updated_at' },
      { target: 'resolved_at', value: null },
      { target: 'closed_at', value: null },
    ],
  },
  {
    name: 'support messages',
    source: 'public.support_ticket_messages',
    target: 'support_messages',
    columns: [
      { target: 'id', source: 'id', required: true },
      { target: 'ticket_id', source: 'ticket_id', required: true },
      { target: 'author_id', source: 'author_id' },
      { target: 'author_role', source: 'author_role' },
      { target: 'body', source: 'body' },
      { target: 'is_internal', value: false },
      { target: 'created_at', source: 'created_at' },
    ],
  },
  {
    name: 'support attachments',
    source: 'public.support_ticket_attachments',
    target: 'support_attachments',
    columns: [
      { target: 'id', source: 'id', required: true },
      { target: 'ticket_id', source: 'ticket_id', required: true },
      { target: 'message_id', value: null },
      { target: 'storage_key', source: 'storage_path', required: true },
      { target: 'file_name', source: 'file_name' },
      { target: 'content_type', source: 'content_type' },
      { target: 'byte_size', source: 'byte_size' },
      { target: 'uploaded_by', source: 'user_id' },
      { target: 'created_at', source: 'created_at' },
    ],
    note: 'storage_path becomes storage_key unchanged so R2 object keys stay stable',
  },
  { name: 'support chat history', source: null, target: 'support_messages', columns: [], note: 'skipped: no ticket_id in source; manual remodel required' },
  {
    name: 'custom admin roles',
    source: 'public.admin_custom_roles',
    target: 'admin_roles',
    columns: [
      { target: 'key', source: 'key', required: true },
      { target: 'label', source: 'label' },
      { target: 'description', source: 'description' },
      { target: 'is_system', value: false },
      { target: 'role', value: null },
      { target: 'created_at', source: 'created_at' },
    ],
    note: 'permissions text[] arrays require manual mapping to admin_role_permissions',
  },
  { name: 'admin permissions seed', source: null, target: 'admin_permissions', columns: [], note: 'seeded by server/rbac.ts and scripts/bootstrap-super-admin.ts' },
  { name: 'admin role permissions seed', source: null, target: 'admin_role_permissions', columns: [], note: 'seeded by server/rbac.ts and scripts/bootstrap-super-admin.ts' },
  {
    name: 'admin role assignments',
    source: 'public.admin_roles',
    target: 'admin_user_roles',
    columns: [
      { target: 'user_id', source: 'user_id', required: true },
      { target: 'role_key', source: 'role', required: true, transform: truncate(64) },
      { target: 'is_active', source: 'is_active' },
      { target: 'assigned_by', source: 'created_by' },
      { target: 'created_at', source: 'created_at' },
      { target: 'updated_at', source: 'updated_at' },
    ],
  },
  { name: 'admin permission overrides', source: null, target: 'admin_permission_overrides', columns: [], note: 'no source table' },
  {
    name: 'admin audit logs',
    source: 'public.admin_audit_logs',
    target: 'admin_audit_logs',
    columns: [
      { target: 'id', source: 'id', required: true },
      { target: 'actor_id', source: 'actor_id' },
      { target: 'action', source: 'action', transform: truncate(100) },
      { target: 'target_type', source: 'resource', transform: truncate(50) },
      { target: 'target_id', source: 'resource_id', transform: truncate(100) },
      { target: 'changes', source: 'changes' },
      { target: 'metadata', source: 'metadata' },
      { target: 'created_at', source: 'created_at' },
    ],
  },
  { name: 'admin sessions', source: null, target: 'admin_sessions', columns: [], note: 'sessions are never migrated' },
  {
    name: 'platform settings',
    source: 'public.admin_platform_settings',
    target: 'platform_settings',
    columns: [
      { target: 'key', source: 'key', required: true },
      { target: 'value', source: 'value' },
      { target: 'updated_by', source: 'updated_by' },
      { target: 'updated_at', source: 'updated_at' },
    ],
  },
  { name: 'feature flags', source: null, target: 'feature_flags', columns: [], note: 'no source table' },
  { name: 'system events', source: null, target: 'system_events', columns: [], note: 'no source table' },
  { name: 'background jobs', source: null, target: 'background_jobs', columns: [], note: 'no source table' },
  { name: 'direct messages', source: null, target: '(no target table)', columns: [], note: 'conversations/messages cannot be imported until the Drizzle schema adds them' },
  { name: 'guardian consent requests', source: null, target: '(no target table)', columns: [], note: 'tokens and status history require a manual remodel' },
  { name: 'help center content', source: null, target: '(no target table)', columns: [], note: 'admin help categories/articles/faqs have no target table' },
];

const ORPHAN_CHECKS: OrphanCheck[] = [
  { label: 'accounts.userId', table: 'accounts', column: 'userId', refTable: 'users', refColumn: 'id' },
  { label: 'sessions.userId', table: 'sessions', column: 'userId', refTable: 'users', refColumn: 'id' },
  { label: 'profiles.id', table: 'profiles', column: 'id', refTable: 'users', refColumn: 'id' },
  { label: 'follows.follower_id', table: 'follows', column: 'follower_id', refTable: 'profiles', refColumn: 'id' },
  { label: 'follows.followed_id', table: 'follows', column: 'followed_id', refTable: 'profiles', refColumn: 'id' },
  { label: 'blocks.blocker_id', table: 'blocks', column: 'blocker_id', refTable: 'profiles', refColumn: 'id' },
  { label: 'blocks.blocked_id', table: 'blocks', column: 'blocked_id', refTable: 'profiles', refColumn: 'id' },
  { label: 'posts.author_id', table: 'posts', column: 'author_id', refTable: 'profiles', refColumn: 'id' },
  { label: 'post_media.post_id', table: 'post_media', column: 'post_id', refTable: 'posts', refColumn: 'id' },
  { label: 'post_likes.post_id', table: 'post_likes', column: 'post_id', refTable: 'posts', refColumn: 'id' },
  { label: 'post_likes.user_id', table: 'post_likes', column: 'user_id', refTable: 'profiles', refColumn: 'id' },
  { label: 'comments.post_id', table: 'comments', column: 'post_id', refTable: 'posts', refColumn: 'id' },
  { label: 'comments.author_id', table: 'comments', column: 'author_id', refTable: 'profiles', refColumn: 'id' },
  { label: 'saved_posts.user_id', table: 'saved_posts', column: 'user_id', refTable: 'profiles', refColumn: 'id' },
  { label: 'saved_posts.post_id', table: 'saved_posts', column: 'post_id', refTable: 'posts', refColumn: 'id' },
  { label: 'reelyx_videos.creator_id', table: 'reelyx_videos', column: 'creator_id', refTable: 'profiles', refColumn: 'id' },
  { label: 'reelyx_likes.video_id', table: 'reelyx_likes', column: 'video_id', refTable: 'reelyx_videos', refColumn: 'id' },
  { label: 'reelyx_comments.video_id', table: 'reelyx_comments', column: 'video_id', refTable: 'reelyx_videos', refColumn: 'id' },
  { label: 'reports.reporter_id', table: 'reports', column: 'reporter_id', refTable: 'profiles', refColumn: 'id' },
  { label: 'support_tickets.user_id', table: 'support_tickets', column: 'user_id', refTable: 'profiles', refColumn: 'id' },
  { label: 'support_tickets.category_id', table: 'support_tickets', column: 'category_id', refTable: 'support_categories', refColumn: 'id' },
  { label: 'support_messages.ticket_id', table: 'support_messages', column: 'ticket_id', refTable: 'support_tickets', refColumn: 'id' },
  { label: 'support_attachments.ticket_id', table: 'support_attachments', column: 'ticket_id', refTable: 'support_tickets', refColumn: 'id' },
  { label: 'admin_user_roles.user_id', table: 'admin_user_roles', column: 'user_id', refTable: 'users', refColumn: 'id' },
  { label: 'admin_user_roles.role_key', table: 'admin_user_roles', column: 'role_key', refTable: 'admin_roles', refColumn: 'key' },
  { label: 'admin_audit_logs.actor_id', table: 'admin_audit_logs', column: 'actor_id', refTable: 'users', refColumn: 'id' },
  { label: 'platform_settings.updated_by', table: 'platform_settings', column: 'updated_by', refTable: 'users', refColumn: 'id' },
];

function help(): void {
  console.log(`TachiReel Supabase -> Neon data migration

Usage:
  npx tsx scripts/migrate-supabase-to-neon.ts [--apply] [--verify] [--help]

Modes:
  (default)  Dry run. Prints the import plan, source/target counts and the
             queries it WOULD run. Never writes to either database.
  --apply    Execute imports in dependency order. Each table is inserted in
             its own transaction with ON CONFLICT DO NOTHING.
  --verify   Read-only checks: counts, orphan foreign keys, media keys.
  --help     Show this message.

Environment (server-only; never EXPO_PUBLIC_):
  SUPABASE_DB_URL  PostgreSQL connection string for the Supabase source
  DATABASE_URL     Neon connection string for the target
Credentials are never printed; endpoints are shown as SHA-256 fingerprints only.

Notes:
  - Supabase auth rows are never imported. Users must reset passwords.
  - UUIDs, media_key, storage_key and storage_path values are preserved.
  - Source tables absent from an installation are skipped and reported.`);
}

function parseArgs(argv: string[]): { apply: boolean; verify: boolean; help: boolean } {
  const unknown = argv.filter((arg) => !['--apply', '--verify', '--help'].includes(arg));
  if (unknown.length > 0) {
    throw new Error(`UNKNOWN_ARGUMENT: ${unknown.join(', ')}`);
  }
  const apply = argv.includes('--apply');
  const verify = argv.includes('--verify');
  if (apply && verify) throw new Error('CONFLICTING_MODES');
  return { apply, verify, help: argv.includes('--help') };
}

async function tableExists(client: PoolClient, schemaName: string, tableName: string): Promise<boolean> {
  const result = await client.query<{ exists: boolean }>(
    'select exists(select 1 from information_schema.tables where table_schema = $1 and table_name = $2) as exists',
    [schemaName, tableName],
  );
  return result.rows[0]?.exists === true;
}

async function sourceColumns(client: PoolClient, table: string): Promise<Set<string>> {
  const [schemaName, tableName] = table.split('.');
  const result = await client.query<{ column_name: string }>(
    'select column_name from information_schema.columns where table_schema = $1 and table_name = $2',
    [schemaName ?? 'public', tableName ?? table],
  );
  return new Set(result.rows.map((row) => row.column_name));
}

async function targetColumnTypes(client: PoolClient, table: string): Promise<Map<string, string>> {
  const result = await client.query<{ column_name: string; data_type: string }>(
    'select column_name, data_type from information_schema.columns where table_schema = $1 and table_name = $2',
    ['public', table],
  );
  return new Map(result.rows.map((row) => [row.column_name, row.data_type]));
}

async function countRows(client: PoolClient, table: string, filter?: string): Promise<number> {
  const sql = `select count(*)::bigint as total from ${qualified(table)}${filter ? ` where ${filter}` : ''}`;
  const result = await client.query<{ total: string | number }>(sql);
  return Number(result.rows[0]?.total ?? 0);
}

function buildSelect(spec: ImportSpec, columns: ColumnMap[]): { sql: string; columns: ColumnMap[] } {
  const sourceNames = [...new Set(columns.flatMap((column) => (column.source ? [column.source] : [])))];
  const expressions = sourceNames.map((name) => `${quote(name)}`);
  const distinct = spec.distinct ? 'distinct ' : '';
  const order = spec.distinct ? '' : ' order by 1';
  const sql = `select ${distinct}${expressions.length > 0 ? expressions.join(', ') : 'null'}${order} offset $1 limit $2`;
  return { sql, columns };
}

function buildInsert(
  spec: ImportSpec,
  columns: ColumnMap[],
  types: Map<string, string>,
  batch: Row[],
): { sql: string; values: unknown[] } {
  const names = columns.map((column) => quote(column.target)).join(', ');
  const placeholders = batch
    .map((_, rowIndex) => `(${columns.map((__, columnIndex) => `$${rowIndex * columns.length + columnIndex + 1}`).join(', ')})`)
    .join(', ');
  const values: unknown[] = [];
  for (const row of batch) {
    for (const column of columns) {
      const raw = column.source ? row[column.source] : column.value;
      const value = column.transform ? column.transform(raw, row) : raw;
      const isJson = types.get(column.target) === 'json' || types.get(column.target) === 'jsonb';
      values.push(isJson && value !== null && typeof value === 'object' ? JSON.stringify(value) : value ?? null);
    }
  }
  return {
    sql: `insert into ${qualified(spec.target)} (${names}) values ${placeholders} on conflict do nothing`,
    values,
  };
}

async function importSpec(
  spec: ImportSpec,
  sourceClient: PoolClient,
  targetClient: PoolClient,
  apply: boolean,
): Promise<{ sourceCount: number; targetBefore: number; targetAfter: number; skipped: boolean }> {
  const [sourceSchema, sourceTable] = spec.source ? spec.source.split('.') : [];
  if (!spec.source || !sourceSchema || !sourceTable) {
    console.log(`${spec.name.padEnd(30)} SKIPPED  target=${spec.target} ${spec.note ?? ''}`);
    return { sourceCount: 0, targetBefore: 0, targetAfter: 0, skipped: true };
  }

  if (!(await tableExists(sourceClient, sourceSchema, sourceTable))) {
    console.log(`${spec.name.padEnd(30)} SKIPPED  source=${spec.source} not present ${spec.note ?? ''}`);
    return { sourceCount: 0, targetBefore: 0, targetAfter: 0, skipped: true };
  }

  const available = await sourceColumns(sourceClient, spec.source);
  const usable = spec.columns.filter((column) => column.value !== undefined || (column.source && available.has(column.source)));
  const missing = spec.columns.filter(
    (column) => column.required && column.source && !available.has(column.source),
  );
  if (missing.length > 0 || usable.length === 0) {
    console.log(
      `${spec.name.padEnd(30)} SKIPPED  missing required source columns: ${missing.map((column) => column.source).join(', ') || 'all'}`,
    );
    return { sourceCount: 0, targetBefore: 0, targetAfter: 0, skipped: true };
  }

  const auxiliary = (spec.extraSources ?? []).filter((name) => available.has(name));
  const candidates = [...usable, ...auxiliary.map((source) => ({ target: `__aux_${source}`, source }))];
  const { sql: selectSql, columns } = buildSelect(spec, candidates);
  const insertColumns = usable;
  const sourceCount = await countRows(sourceClient, spec.source, spec.filter);
  const targetBefore = await countRows(targetClient, spec.target, spec.targetFilter);
  const countSql = `select count(*)::bigint as total from ${qualified(spec.source)}${spec.filter ? ` where ${spec.filter}` : ''}`;
  const fullSelect = `select ${columns.map((column) => quote(column.source!)).join(', ')} from ${qualified(spec.source)}${spec.filter ? ` where ${spec.filter}` : ''}`;

  if (!apply) {
    console.log(
      `${spec.name.padEnd(30)} DRY-RUN  source=${spec.source} target=${spec.target} source_rows=${sourceCount} target_rows=${targetBefore}`,
    );
    console.log(`  would run: ${countSql}`);
    console.log(`  would run: ${fullSelect} offset N limit ${BATCH_SIZE}`);
    console.log(`  would run: insert into ${qualified(spec.target)} (${insertColumns.map((column) => quote(column.target)).join(', ')}) values (...) on conflict do nothing`);
    return { sourceCount, targetBefore, targetAfter: targetBefore, skipped: false };
  }

  const types = await targetColumnTypes(targetClient, spec.target);
  try {
    await targetClient.query('BEGIN');
    let offset = 0;
    while (offset < sourceCount) {
      const result = await sourceClient.query<Row>(selectSql, [offset, BATCH_SIZE]);
      if (result.rows.length === 0) break;
      const insert = buildInsert(spec, insertColumns, types, result.rows);
      await targetClient.query(insert.sql, insert.values);
      offset += result.rows.length;
    }
    await targetClient.query('COMMIT');
  } catch (error) {
    try {
      await targetClient.query('ROLLBACK');
    } catch {
      console.error(`Rollback failed for ${spec.target}.`);
    }
    throw error;
  }

  const targetAfter = await countRows(targetClient, spec.target, spec.targetFilter);
  console.log(
    `${spec.name.padEnd(30)} APPLIED   source=${spec.source} target=${spec.target} before=${targetBefore} after=${targetAfter}`,
  );
  return { sourceCount, targetBefore, targetAfter, skipped: false };
}

async function connectTarget(pool: pg.Pool): Promise<PoolClient> {
  return pool.connect();
}

async function verify(sourceClient: PoolClient, targetPool: pg.Pool): Promise<boolean> {
  const client = await connectTarget(targetPool);
  let failed = false;
  try {
    console.log('\nRead-only verification');
    console.log(`${'TABLE'.padEnd(30)} ${'SOURCE'.padEnd(10)} ${'TARGET'.padEnd(10)} NOTE`);
    for (const spec of SPECS) {
      if (!spec.source) continue;
      const sourceCount = await countRows(sourceClient, spec.source, spec.filter);
      const targetCount = await countRows(client, spec.target, spec.targetFilter);
      console.log(
        `${spec.target.padEnd(30)} ${String(sourceCount).padEnd(10)} ${String(targetCount).padEnd(10)} ${spec.note ?? ''}`,
      );
    }

    console.log('\nOrphan foreign keys');
    for (const check of ORPHAN_CHECKS) {
      const sql = `select count(*)::bigint as total from ${qualified(check.table)} c left join ${qualified(check.refTable)} p on p.${quote(check.refColumn)} = c.${quote(check.column)} where c.${quote(check.column)} is not null and p.${quote(check.refColumn)} is null`;
      const result = await client.query<{ total: string | number }>(sql);
      const total = Number(result.rows[0]?.total ?? 0);
      console.log(`${check.label.padEnd(34)} orphans=${total}`);
      if (total > 0) failed = true;
    }

    console.log('\nMedia key integrity (advisory coverage, hard failure on malformed keys)');
    const malformed = [
      ['posts.media_key', 'posts', 'media_key'],
      ['posts.thumbnail_key', 'posts', 'thumbnail_key'],
      ['reelyx_videos.storage_key', 'reelyx_videos', 'storage_key'],
      ['reelyx_videos.poster_key', 'reelyx_videos', 'poster_key'],
      ['support_attachments.storage_key', 'support_attachments', 'storage_key'],
    ] as const;
    for (const [label, table, column] of malformed) {
      const sql = `select count(*)::bigint as total from ${qualified(table)} where ${quote(column)} is not null and (btrim(${quote(column)}) = '' or ${quote(column)} like '/%' or strpos(${quote(column)}, '..') > 0 or strpos(${quote(column)}, E'\\\\') > 0)`;
      const result = await client.query<{ total: string | number }>(sql);
      const total = Number(result.rows[0]?.total ?? 0);
      console.log(`${label.padEnd(34)} malformed=${total}`);
      if (total > 0) failed = true;
    }

    const coverage = [
      [
        'posts without matching post_media key',
        `select count(*)::bigint as total from ${qualified('posts')} p where p.media_key is not null and not exists (select 1 from ${qualified('post_media')} m where m.post_id = p.id and m.storage_key = p.media_key)`,
      ],
      [
        'reelyx_videos without matching post_media key',
        `select count(*)::bigint as total from ${qualified('reelyx_videos')} v where v.storage_key is not null and not exists (select 1 from ${qualified('post_media')} m where m.storage_key = v.storage_key)`,
      ],
    ] as const;
    for (const [label, sql] of coverage) {
      const result = await client.query<{ total: string | number }>(sql);
      console.log(`${label.padEnd(48)} count=${String(result.rows[0]?.total ?? 0)}`);
    }

    console.log('\nSupabase auth rows were not imported. Users must reset passwords.');
    return !failed;
  } finally {
    client.release();
  }
}

async function main(): Promise<void> {
  let options: { apply: boolean; verify: boolean; help: boolean };
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`Invalid arguments: ${error instanceof Error ? error.message : 'unknown'}`);
    help();
    process.exitCode = 1;
    return;
  }

  if (options.help) {
    help();
    return;
  }

  const sourceUrl = process.env.SUPABASE_DB_URL?.trim();
  const targetUrl = process.env.DATABASE_URL?.trim();
  if (!sourceUrl || !targetUrl) {
    console.error('Both SUPABASE_DB_URL (source) and DATABASE_URL (target) are required. Values are never printed.');
    process.exitCode = 1;
    return;
  }

  const sourceEndpoint = endpoint(sourceUrl);
  const targetEndpoint = endpoint(targetUrl);
  if (!sourceEndpoint || !targetEndpoint) {
    console.error('One or both connection strings are not valid Postgres URLs.');
    process.exitCode = 1;
    return;
  }
  if (sourceEndpoint === targetEndpoint || fingerprint(sourceUrl) === fingerprint(targetUrl)) {
    console.error('Refusing to run: source and target resolve to the same database.');
    process.exitCode = 1;
    return;
  }

  console.log(`TachiReel Supabase -> Neon migration (${options.apply ? 'APPLY' : options.verify ? 'VERIFY' : 'DRY-RUN'})`);
  console.log(`source: <redacted> fp=${fingerprint(sourceUrl)}`);
  console.log(`target: <redacted> fp=${fingerprint(targetUrl)}`);

  const sourcePool = new pg.Pool({ connectionString: sourceUrl });
  const targetPool = new pg.Pool({ connectionString: targetUrl });
  let sourceClient: PoolClient | undefined;
  let targetClient: PoolClient | undefined;
  let readOnly = false;

  try {
    sourceClient = await sourcePool.connect();
    await sourceClient.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    readOnly = true;
    if (!options.verify) targetClient = await targetPool.connect();

    if (options.verify) {
      const ok = await verify(sourceClient, targetPool);
      if (!ok) {
        console.error('Verification FAILED: orphan foreign keys or malformed media keys were found.');
        process.exitCode = 1;
      } else {
        console.log('Verification passed (counts are informational; no writes were performed).');
      }
      await sourceClient.query('COMMIT');
      readOnly = false;
      return;
    }

    console.log('\nImport plan (dependency order)');
    for (const spec of SPECS) {
      await importSpec(spec, sourceClient, targetClient!, options.apply);
    }
    await sourceClient.query('COMMIT');
    readOnly = false;
    console.log(options.apply ? '\nApply finished.' : '\nDry run finished. No writes were performed.');
  } catch (error) {
    if (sourceClient && readOnly) {
      try {
        await sourceClient.query('ROLLBACK');
      } catch {
        console.error('Could not roll back the source read-only transaction.');
      }
    }
    console.error(
      `Migration failed (${error instanceof Error ? error.name : 'UnknownError'}). Check connection strings, schema state and server logs.`,
    );
    process.exitCode = 1;
  } finally {
    sourceClient?.release();
    targetClient?.release();
    try {
      await sourcePool.end();
      await targetPool.end();
    } catch {
      console.error('Could not close connection pools cleanly.');
    }
  }
}

void main();
