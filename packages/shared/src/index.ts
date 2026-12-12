/**
 * Shared types between Expo app and Express backend.
 * Mirrors the Convex schema (convex/schema.ts) and API contracts.
 */

// ============================================
// ENUMS & CONSTANTS
// ============================================

export const ACCOUNT_STATUS = [
  'pending_guardian',
  'active',
  'suspended',
  'deactivated',
  'banned',
] as const;

export type AccountStatus = (typeof ACCOUNT_STATUS)[number];

export const PROFILE_VISIBILITY = ['public', 'followers', 'private'] as const;
export type ProfileVisibility = (typeof PROFILE_VISIBILITY)[number];

export const GUARDIAN_CONSENT_STATUS = [
  'required',
  'pending',
  'verified',
  'rejected',
  'not_required',
] as const;
export type GuardianConsentStatus = (typeof GUARDIAN_CONSENT_STATUS)[number];

export const SENSITIVE_REVIEW_STATUS = [
  'pending',
  'safe',
  'flagged',
  'rejected',
] as const;
export type SensitiveReviewStatus = (typeof SENSITIVE_REVIEW_STATUS)[number];

export const POST_VISIBILITY = ['public', 'followers', 'private'] as const;
export type PostVisibility = (typeof POST_VISIBILITY)[number];

export const PUBLISH_STATUS = ['draft', 'scheduled', 'published', 'failed'] as const;
export type PublishStatus = (typeof PUBLISH_STATUS)[number];

export const FOLLOW_STATUS = ['pending', 'accepted'] as const;
export type FollowStatus = (typeof FOLLOW_STATUS)[number];

export const MEDIA_BUCKETS = ['avatars', 'post-media', 'support-attachments'] as const;
export type MediaBucket = (typeof MEDIA_BUCKETS)[number];

export const MEDIA_PROVIDERS = ['convex', 'b2', 'local'] as const;
export type MediaProvider = (typeof MEDIA_PROVIDERS)[number];

export const MESSAGE_KINDS = ['text', 'shared_post', 'shared_reel', 'unsent'] as const;
export type MessageKind = (typeof MESSAGE_KINDS)[number];

export const REPORT_KINDS = ['user', 'post', 'comment'] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];

export const REPORT_STATUS = ['open', 'reviewing', 'resolved', 'dismissed'] as const;
export type ReportStatus = (typeof REPORT_STATUS)[number];

export const TICKET_STATUS = ['open', 'pending', 'resolved', 'closed'] as const;
export type TicketStatus = (typeof TICKET_STATUS)[number];

export const TICKET_AUTHOR_ROLE = ['user', 'admin'] as const;
export type TicketAuthorRole = (typeof TICKET_AUTHOR_ROLE)[number];

export const CALL_STATUSES = ['ringing', 'active', 'ended', 'missed', 'declined', 'failed'] as const;
export type CallStatus = (typeof CALL_STATUSES)[number];

// ============================================
// CORE ENTITY TYPES
// ============================================

export interface User {
  id: string;
  clerkUserId: string | null;
  email: string | null;
  username: string | null;
  displayName: string | null;
  avatarUrl: string | null;
  avatarStorageId: string | null;
  bio: string | null;
  dateOfBirth: string | null;
  isMinor: boolean | null;
  guardianConsentStatus: GuardianConsentStatus;
  accountStatus: AccountStatus;
  profileVisibility: ProfileVisibility;
  sensitiveContentOptIn: boolean | null;
  sensitiveContentReviewed: boolean | null;
  isStaff: boolean | null;
  adminRole: string | null;
  lastSeenAt: number | null;
  showActivityStatus: boolean | null;
  createdAt: number;
  updatedAt: number;
}

export interface Post {
  id: string;
  authorId: string;
  caption: string;
  topic: string | null;
  mediaType: 'image' | 'video';
  mediaStorageId: string;
  thumbnailStorageId: string | null;
  sensitiveReviewStatus: SensitiveReviewStatus;
  viewCount: number;
  shareCount: number;
  featured: boolean | null;
  visibility: PostVisibility | null;
  publishStatus: PublishStatus | null;
  scheduledFor: number | null;
  publishedAt: number | null;
  isPinned: boolean | null;
  pinnedAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface Comment {
  id: string;
  postId: string;
  authorId: string;
  body: string;
  replyTo: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface Follow {
  id: string;
  followerId: string;
  followedId: string;
  status: FollowStatus;
  createdAt: number;
}

export interface Block {
  id: string;
  blockerId: string;
  blockedId: string;
  createdAt: number;
}

export interface Conversation {
  id: string;
  memberIds: string[];
  lastMessagePreview: string | null;
  updatedAt: number;
  createdAt: number;
}

export interface Message {
  id: string;
  conversationId: string;
  senderId: string;
  body: string;
  clientMessageId: string | null;
  kind: MessageKind | null;
  postId: string | null;
  unsentAt: number | null;
  replyTo: MessageReply | null;
  createdAt: number;
  updatedAt: number;
}

export interface MessageReply {
  messageId: string;
  senderId: string;
  snippet: string;
  kind: string;
}

export interface Notification {
  id: string;
  userId: string;
  type: string;
  body: string | null;
  actorId: string | null;
  targetId: string | null;
  read: boolean;
  dedupeKey: string | null;
  createdAt: number;
}

export interface PushToken {
  id: string;
  userId: string;
  token: string;
  platform: 'ios' | 'android';
  deviceId: string | null;
  updatedAt: number;
}

export interface Report {
  id: string;
  reporterId: string;
  kind: ReportKind;
  targetId: string;
  category: string;
  details: string | null;
  status: ReportStatus;
  priority: string | null;
  assignedTo: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface GuardianConsentRequest {
  id: string;
  minorId: string;
  token: string;
  status: 'pending' | 'verified' | 'rejected' | 'expired';
  guardianEmail: string | null;
  expiresAt: number;
  createdAt: number;
}

export interface UserSettings {
  id: string;
  userId: string;
  playbackPrefs: string | null;
}

export interface SupportTicket {
  id: string;
  userId: string;
  subject: string;
  category: string | null;
  status: TicketStatus;
  resolvedAt: number | null;
  assignedTo: string | null;
  priority: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface SupportTicketMessage {
  id: string;
  ticketId: string;
  authorId: string;
  authorRole: TicketAuthorRole;
  body: string;
  isInternal: boolean | null;
  createdAt: number;
}

export interface SupportTicketAttachment {
  id: string;
  ticketId: string;
  messageId: string | null;
  storageId: string;
  name: string | null;
  contentType: string | null;
  size: number | null;
  createdAt: number;
}

export interface HelpArticle {
  id: string;
  slug: string;
  title: string;
  body: string;
  category: string | null;
  published: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface AccountNotice {
  id: string;
  userId: string;
  title: string;
  body: string;
  read: boolean;
  createdAt: number;
}

export interface DeletionRequest {
  id: string;
  userId: string;
  reason: string | null;
  dueAt: number;
  cancelled: boolean | null;
  createdAt: number;
}

export interface AuditLog {
  id: string;
  actorId: string | null;
  event: string;
  data: string | null;
  createdAt: number;
}

export interface AdminNote {
  id: string;
  userId: string;
  authorId: string;
  body: string;
  createdAt: number;
}

export interface EmailThrottle {
  id: string;
  key: string;
  windowStart: number;
  count: number;
}

export interface Call {
  id: string;
  callerId: string;
  calleeId: string;
  type: 'audio' | 'video';
  status: CallStatus;
  startedAt: number | null;
  endedAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface CallSignal {
  id: string;
  callId: string;
  senderId: string;
  type: 'offer' | 'answer' | 'ice-candidate' | 'hangup' | 'reject' | 'busy';
  payload: string;
  createdAt: number;
}

export interface MediaUpload {
  id: string;
  userId: string;
  bucket: MediaBucket;
  contentType: string;
  expiresAt: number;
  storageId: string | null;
  provider: MediaProvider;
  objectKey: string | null;
  size: number | null;
  confirmedAt: number | null;
  createdAt: number;
}

export interface SavedPost {
  id: string;
  postId: string;
  userId: string;
  createdAt: number;
}

export interface PostView {
  id: string;
  postId: string;
  userId: string;
  day: string;
  createdAt: number;
}

export interface PostLike {
  id: string;
  postId: string;
  userId: string;
  createdAt: number;
}

export interface CommentLike {
  id: string;
  commentId: string;
  userId: string;
  createdAt: number;
}

export interface MessageHidden {
  id: string;
  messageId: string;
  userId: string;
  createdAt: number;
}

export interface ConversationRead {
  id: string;
  conversationId: string;
  userId: string;
  readAt: number;
  unreadCount: number;
}

export interface TypingState {
  id: string;
  conversationId: string;
  userId: string;
  updatedAt: number;
}

// ============================================
// API REQUEST/RESPONSE TYPES
// ============================================

export interface ApiResponse<T = unknown> {
  success: boolean;
  data?: T;
  error?: {
    code: string;
    message: string;
    details?: Record<string, unknown>;
  };
  meta?: {
    pagination?: PaginationMeta;
  };
}

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNext: boolean;
  hasPrev: boolean;
}

export interface PaginatedResponse<T> extends ApiResponse<T[]> {
  meta: {
    pagination: PaginationMeta;
  };
}

// Auth
export interface AuthMeResponse {
  user: User;
  session: {
    clerkSessionId: string;
    expiresAt: number;
  };
}

export interface RefreshTokenResponse {
  accessToken: string;
  expiresIn: number;
}

// Users/Profiles
export interface UpdateProfileInput {
  displayName?: string;
  username?: string;
  bio?: string;
  profileVisibility?: ProfileVisibility;
  sensitiveContentOptIn?: boolean;
  showActivityStatus?: boolean;
}

export interface UserProfileResponse extends User {
  isFollowing: boolean;
  isFollowedBy: boolean;
  isBlocked: boolean;
  followerCount: number;
  followingCount: number;
  postCount: number;
}

// Posts
export interface CreatePostInput {
  caption: string;
  topic?: string;
  mediaType: 'image' | 'video';
  mediaStorageId: string;
  thumbnailStorageId?: string;
  visibility?: PostVisibility;
  publishStatus?: PublishStatus;
  scheduledFor?: number;
}

export interface UpdatePostInput {
  caption?: string;
  topic?: string;
  visibility?: PostVisibility;
  isPinned?: boolean;
}

export interface PostWithAuthor extends Post {
  author: Pick<User, 'id' | 'username' | 'displayName' | 'avatarUrl' | 'isStaff' | 'adminRole'>;
  isLiked: boolean;
  isSaved: boolean;
  likeCount: number;
  commentCount: number;
  hasViewed: boolean;
}

export interface FeedQueryParams {
  cursor?: string;
  limit?: number;
  type?: 'following' | 'for-you' | 'topic';
  topic?: string;
}

// Comments
export interface CreateCommentInput {
  postId: string;
  body: string;
  replyTo?: string;
}

export interface CommentWithAuthor extends Comment {
  author: Pick<User, 'id' | 'username' | 'displayName' | 'avatarUrl'>;
  isLiked: boolean;
  likeCount: number;
  replyCount: number;
}

// Follows
export interface FollowUserInput {
  userId: string;
}

export interface FollowResponse {
  status: FollowStatus;
  followerCount: number;
}

// Blocks
export interface BlockUserInput {
  userId: string;
}

// Conversations & Messages
export interface CreateConversationInput {
  memberIds: string[];
}

export interface SendMessageInput {
  conversationId: string;
  body: string;
  clientMessageId: string;
  kind?: MessageKind;
  postId?: string;
  replyTo?: {
    messageId: string;
  };
}

export interface ConversationWithMembers extends Conversation {
  members: Pick<User, 'id' | 'username' | 'displayName' | 'avatarUrl'>[];
  lastMessage: (Message & { sender: Pick<User, 'id' | 'username' | 'displayName' | 'avatarUrl'> }) | null;
  unreadCount: number;
}

export interface MessageWithSender extends Message {
  sender: Pick<User, 'id' | 'username' | 'displayName' | 'avatarUrl'>;
}

// Notifications
export interface NotificationQueryParams {
  cursor?: string;
  limit?: number;
  unreadOnly?: boolean;
}

export interface MarkNotificationsReadInput {
  notificationIds?: string[];
  readAll?: boolean;
}

// Media
export interface CreateUploadUrlInput {
  bucket: MediaBucket;
  contentType: string;
  size: number;
}

export interface CreateUploadUrlResponse {
  uploadUrl: string;
  uploadId: string;
  objectKey: string;
  expiresAt: number;
}

export interface ConfirmUploadInput {
  uploadId: string;
}

export interface ConfirmUploadResponse {
  objectKey: string;
  contentType: string;
  size: number;
}

export interface MediaUrlResponse {
  url: string;
  expiresAt: number;
}

// Search
export interface SearchQueryParams {
  q: string;
  type?: 'users' | 'posts' | 'reelyx';
  limit?: number;
  cursor?: string;
}

// Admin
export interface AdminStatsResponse {
  userCount: number;
  postCount: number;
  reportCount: number;
  ticketCount: number;
  activeUsers24h: number;
  activeUsers7d: number;
}

export interface AdminUserListParams {
  page: number;
  limit: number;
  search?: string;
  status?: AccountStatus;
  isStaff?: boolean;
}

export interface AdminPostListParams {
  page: number;
  limit: number;
  status?: SensitiveReviewStatus;
  authorId?: string;
}

// Calls
export interface InitiateCallInput {
  calleeId: string;
  type: 'audio' | 'video';
  offer: string; // SDP
}

export interface CallResponseInput {
  callId: string;
  answer: string; // SDP
}

export interface CallSignalInput {
  callId: string;
  type: 'offer' | 'answer' | 'ice-candidate' | 'hangup' | 'reject' | 'busy';
  payload: string;
}

export interface CallWithParticipants extends Call {
  caller: Pick<User, 'id' | 'username' | 'displayName' | 'avatarUrl'>;
  callee: Pick<User, 'id' | 'username' | 'displayName' | 'avatarUrl'>;
}

// Reelyx
export interface ReelyxVideo extends Post {
  author: Pick<User, 'id' | 'username' | 'displayName' | 'avatarUrl' | 'isStaff' | 'adminRole'>;
  isLiked: boolean;
  isSaved: boolean;
  isFollowed: boolean;
  isRequested: boolean;
  likeCount: number;
  commentCount: number;
  shareCount: number;
  viewCount: number;
  followerCount: number;
}

export interface ReelyxFeedParams {
  cursor?: string;
  limit?: number;
  excludeIds?: string[];
}

// Settings
export interface PlaybackPrefs {
  autoplay: boolean;
  muted: boolean;
  volume: number;
  dataSaver: boolean;
  quality: 'auto' | 'high' | 'medium' | 'low';
}

export interface UpdatePlaybackPrefsInput extends Partial<PlaybackPrefs> {}

// Upload/Files
export interface UploadedFile {
  fieldname: string;
  originalname: string;
  encoding: string;
  mimetype: string;
  size: number;
  destination: string;
  filename: string;
  path: string;
}

// Webhooks
export interface ClerkWebhookEvent {
  type: string;
  data: Record<string, unknown>;
  object: 'user' | 'session' | 'organization' | 'membership';
}

// ============================================
// SOCKET.IO EVENT TYPES
// ============================================

export interface ServerToClientEvents {
  // Connection
  'auth:required': () => void;
  'auth:success': (data: { userId: string }) => void;
  'auth:error': (error: { code: string; message: string }) => void;

  // Presence
  'presence:online': (data: { userId: string; lastSeenAt: number }) => void;
  'presence:offline': (data: { userId: string; lastSeenAt: number }) => void;
  'presence:typing': (data: { conversationId: string; userId: string; username: string }) => void;
  'presence:stop-typing': (data: { conversationId: string; userId: string }) => void;

  // Messages
  'message:new': (message: MessageWithSender) => void;
  'message:updated': (message: MessageWithSender) => void;
  'message:deleted': (data: { messageId: string; conversationId: string }) => void;
  'message:read': (data: { conversationId: string; userId: string; readAt: number }) => void;

  // Conversations
  'conversation:created': (conversation: ConversationWithMembers) => void;
  'conversation:updated': (conversation: ConversationWithMembers) => void;

  // Notifications
  'notification:new': (notification: Notification) => void;
  'notification:read': (data: { notificationIds: string[] }) => void;

  // Posts/Reelyx
  'post:created': (post: PostWithAuthor) => void;
  'post:updated': (post: PostWithAuthor) => void;
  'post:deleted': (data: { postId: string }) => void;
  'post:liked': (data: { postId: string; userId: string; likeCount: number }) => void;
  'post:unliked': (data: { postId: string; userId: string; likeCount: number }) => void;
  'reelyx:new': (video: ReelyxVideo) => void;

  // Follows
  'follow:requested': (data: { followerId: string; followedId: string }) => void;
  'follow:accepted': (data: { followerId: string; followedId: string }) => void;
  'follow:removed': (data: { followerId: string; followedId: string }) => void;

  // Calls
  'call:incoming': (call: CallWithParticipants) => void;
  'call:accepted': (call: CallWithParticipants) => void;
  'call:ended': (data: { callId: string; endedAt: number }) => void;
  'call:signal': (data: { callId: string; senderId: string; type: string; payload: string }) => void;

  // Typing
  'typing:start': (data: { conversationId: string; userId: string; username: string }) => void;
  'typing:stop': (data: { conversationId: string; userId: string }) => void;

  // Errors
  'error': (error: { code: string; message: string }) => void;
}

export interface ClientToServerEvents {
  // Auth
  'auth:token': (token: string) => void;

  // Presence
  'presence:heartbeat': () => void;
  'presence:set-status': (data: { showActivityStatus: boolean }) => void;

  // Messages
  'message:send': (data: SendMessageInput) => void;
  'message:edit': (data: { messageId: string; body: string }) => void;
  'message:unsend': (data: { messageId: string }) => void;
  'message:read': (data: { conversationId: string }) => void;

  // Conversations
  'conversation:create': (data: CreateConversationInput) => void;
  'conversation:join': (conversationId: string) => void;
  'conversation:leave': (conversationId: string) => void;

  // Typing
  'typing:start': (conversationId: string) => void;
  'typing:stop': (conversationId: string) => void;

  // Notifications
  'notification:mark-read': (data: { notificationIds?: string[]; readAll?: boolean }) => void;

  // Calls
  'call:initiate': (data: InitiateCallInput) => void;
  'call:accept': (data: CallResponseInput) => void;
  'call:reject': (callId: string) => void;
  'call:hangup': (callId: string) => void;
  'call:signal': (data: CallSignalInput) => void;

  // Reelyx
  'reelyx:view': (data: { videoId: string }) => void;
  'reelyx:like': (videoId: string) => void;
  'reelyx:unlike': (videoId: string) => void;
  'reelyx:save': (videoId: string) => void;
  'reelyx:unsave': (videoId: string) => void;
  'reelyx:follow': (authorId: string) => void;
  'reelyx:unfollow': (authorId: string) => void;

  // Posts
  'post:like': (postId: string) => void;
  'post:unlike': (postId: string) => void;
  'post:save': (postId: string) => void;
  'post:unsave': (postId: string) => void;
}

export interface InterServerEvents {
  ping: () => void;
}

export interface SocketData {
  userId: string;
  clerkUserId: string;
  isAuthenticated: boolean;
  joinedConversations: Set<string>;
}