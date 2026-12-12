/**
 * REST API route definitions and helpers.
 * Mirrors the Convex API surface for easy migration.
 */

import type {
  ApiResponse,
  PaginatedResponse,
  PaginationMeta,
  User,
  Post,
  Comment,
  Follow,
  Conversation,
  Message,
  Notification,
  PostWithAuthor,
  CommentWithAuthor,
  ConversationWithMembers,
  MessageWithSender,
  ReelyxVideo,
  PlaybackPrefs,
  AdminStatsResponse,
  AdminUserListParams,
  AdminPostListParams,
  CreatePostInput,
  UpdatePostInput,
  CreateCommentInput,
  CreateConversationInput,
  SendMessageInput,
  UpdateProfileInput,
  FollowUserInput,
  BlockUserInput,
  FeedQueryParams,
  NotificationQueryParams,
  SearchQueryParams,
  CreateUploadUrlInput,
  CreateUploadUrlResponse,
  ConfirmUploadInput,
  ConfirmUploadResponse,
  MediaUrlResponse,
  AuthMeResponse,
  RefreshTokenResponse,
  UserProfileResponse,
  PostWithAuthor as PostWithAuthorType,
  FollowResponse,
  NotificationQueryParams as NotificationQueryParamsType,
  ReelyxFeedParams,
  UpdatePlaybackPrefsInput,
  UploadedFile,
  InitiateCallInput,
  CallResponseInput,
  CallSignalInput,
  CallWithParticipants,
  AdminNote,
  Report,
  SupportTicket,
  SupportTicketMessage,
  GuardianConsentRequest,
  DeletionRequest,
  HelpArticle,
  Block,
  SupportTicketAttachment,
  ClerkWebhookEvent,
} from './index';

// ============================================
// API ROUTE PATHS
// ============================================

export const API_PREFIX = '/api/v1';

export const ROUTES = {
  // Auth
  auth: {
    me: `${API_PREFIX}/auth/me`,
    refresh: `${API_PREFIX}/auth/refresh`,
    clerkWebhook: `${API_PREFIX}/auth/clerk-webhook`,
  },

  // Users/Profiles
  users: {
    me: `${API_PREFIX}/users/me`,
    update: `${API_PREFIX}/users/me`,
    profile: (username: string) => `${API_PREFIX}/users/${username}`,
    search: `${API_PREFIX}/users/search`,
    avatar: `${API_PREFIX}/users/me/avatar`,
    deleteAccount: `${API_PREFIX}/users/me`,
    settings: `${API_PREFIX}/users/me/settings`,
    playbackPrefs: `${API_PREFIX}/users/me/playback-prefs`,
    follow: (userId: string) => `${API_PREFIX}/users/${userId}/follow`,
    unfollow: (userId: string) => `${API_PREFIX}/users/${userId}/unfollow`,
    block: (userId: string) => `${API_PREFIX}/users/${userId}/block`,
    unblock: (userId: string) => `${API_PREFIX}/users/${userId}/unblock`,
    followers: (userId: string) => `${API_PREFIX}/users/${userId}/followers`,
    following: (userId: string) => `${API_PREFIX}/users/${userId}/following`,
    savedPosts: `${API_PREFIX}/users/me/saved-posts`,
    notifications: `${API_PREFIX}/users/me/notifications`,
    notificationsRead: `${API_PREFIX}/users/me/notifications/read`,
    reports: `${API_PREFIX}/users/me/reports`,
    deletionRequest: `${API_PREFIX}/users/me/deletion-request`,
  },

  // Posts
  posts: {
    list: `${API_PREFIX}/posts`,
    create: `${API_PREFIX}/posts`,
    get: (postId: string) => `${API_PREFIX}/posts/${postId}`,
    update: (postId: string) => `${API_PREFIX}/posts/${postId}`,
    delete: (postId: string) => `${API_PREFIX}/posts/${postId}`,
    like: (postId: string) => `${API_PREFIX}/posts/${postId}/like`,
    unlike: (postId: string) => `${API_PREFIX}/posts/${postId}/unlike`,
    save: (postId: string) => `${API_PREFIX}/posts/${postId}/save`,
    unsave: (postId: string) => `${API_PREFIX}/posts/${postId}/unsave`,
    view: (postId: string) => `${API_PREFIX}/posts/${postId}/view`,
    comments: (postId: string) => `${API_PREFIX}/posts/${postId}/comments`,
    share: (postId: string) => `${API_PREFIX}/posts/${postId}/share`,
  },

  // Comments
  comments: {
    create: `${API_PREFIX}/comments`,
    get: (commentId: string) => `${API_PREFIX}/comments/${commentId}`,
    update: (commentId: string) => `${API_PREFIX}/comments/${commentId}`,
    delete: (commentId: string) => `${API_PREFIX}/comments/${commentId}`,
    like: (commentId: string) => `${API_PREFIX}/comments/${commentId}/like`,
    unlike: (commentId: string) => `${API_PREFIX}/comments/${commentId}/unlike`,
    replies: (commentId: string) => `${API_PREFIX}/comments/${commentId}/replies`,
  },

  // Conversations/Messages
  conversations: {
    list: `${API_PREFIX}/conversations`,
    create: `${API_PREFIX}/conversations`,
    get: (conversationId: string) => `${API_PREFIX}/conversations/${conversationId}`,
    update: (conversationId: string) => `${API_PREFIX}/conversations/${conversationId}`,
    delete: (conversationId: string) => `${API_PREFIX}/conversations/${conversationId}`,
    messages: (conversationId: string) => `${API_PREFIX}/conversations/${conversationId}/messages`,
    markRead: (conversationId: string) => `${API_PREFIX}/conversations/${conversationId}/read`,
    typing: (conversationId: string) => `${API_PREFIX}/conversations/${conversationId}/typing`,
  },

  // Messages
  messages: {
    send: `${API_PREFIX}/messages`,
    edit: (messageId: string) => `${API_PREFIX}/messages/${messageId}`,
    unsend: (messageId: string) => `${API_PREFIX}/messages/${messageId}/unsend`,
    hide: (messageId: string) => `${API_PREFIX}/messages/${messageId}/hide`,
  },

  // Notifications
  notifications: {
    list: `${API_PREFIX}/notifications`,
    markRead: `${API_PREFIX}/notifications/read`,
    markAllRead: `${API_PREFIX}/notifications/read-all`,
  },

  // Media/Uploads
  media: {
    createUploadUrl: `${API_PREFIX}/media/upload-url`,
    confirmUpload: `${API_PREFIX}/media/confirm`,
    getUrl: (storageId: string) => `${API_PREFIX}/media/${storageId}`,
    delete: (storageId: string) => `${API_PREFIX}/media/${storageId}`,
    serve: (storageId: string) => `${API_PREFIX}/media/serve/${storageId}`,
  },

  // Search
  search: {
    global: `${API_PREFIX}/search`,
    users: `${API_PREFIX}/search/users`,
    posts: `${API_PREFIX}/search/posts`,
    reelyx: `${API_PREFIX}/search/reelyx`,
  },

  // Reelyx
  reelyx: {
    feed: `${API_PREFIX}/reelyx/feed`,
    get: (videoId: string) => `${API_PREFIX}/reelyx/${videoId}`,
    create: `${API_PREFIX}/reelyx`,
    like: (videoId: string) => `${API_PREFIX}/reelyx/${videoId}/like`,
    unlike: (videoId: string) => `${API_PREFIX}/reelyx/${videoId}/unlike`,
    save: (videoId: string) => `${API_PREFIX}/reelyx/${videoId}/save`,
    unsave: (videoId: string) => `${API_PREFIX}/reelyx/${videoId}/unsave`,
    share: (videoId: string) => `${API_PREFIX}/reelyx/${videoId}/share`,
    view: (videoId: string) => `${API_PREFIX}/reelyx/${videoId}/view`,
    followAuthor: (videoId: string) => `${API_PREFIX}/reelyx/${videoId}/follow-author`,
    unfollowAuthor: (videoId: string) => `${API_PREFIX}/reelyx/${videoId}/unfollow-author`,
    comments: (videoId: string) => `${API_PREFIX}/reelyx/${videoId}/comments`,
  },

  // Follows
  follows: {
    list: `${API_PREFIX}/follows`,
    requests: `${API_PREFIX}/follows/requests`,
    accept: (requestId: string) => `${API_PREFIX}/follows/requests/${requestId}/accept`,
    reject: (requestId: string) => `${API_PREFIX}/follows/requests/${requestId}/reject`,
    cancel: (requestId: string) => `${API_PREFIX}/follows/requests/${requestId}/cancel`,
  },

  // Blocks
  blocks: {
    list: `${API_PREFIX}/blocks`,
    block: `${API_PREFIX}/blocks`,
    unblock: (userId: string) => `${API_PREFIX}/blocks/${userId}`,
  },

  // Calls
  calls: {
    initiate: `${API_PREFIX}/calls`,
    accept: (callId: string) => `${API_PREFIX}/calls/${callId}/accept`,
    reject: (callId: string) => `${API_PREFIX}/calls/${callId}/reject`,
    hangup: (callId: string) => `${API_PREFIX}/calls/${callId}/hangup`,
    signal: (callId: string) => `${API_PREFIX}/calls/${callId}/signal`,
    get: (callId: string) => `${API_PREFIX}/calls/${callId}`,
    history: `${API_PREFIX}/calls/history`,
  },

  // Support
  support: {
    tickets: {
      list: `${API_PREFIX}/support/tickets`,
      create: `${API_PREFIX}/support/tickets`,
      get: (ticketId: string) => `${API_PREFIX}/support/tickets/${ticketId}`,
      update: (ticketId: string) => `${API_PREFIX}/support/tickets/${ticketId}`,
      messages: (ticketId: string) => `${API_PREFIX}/support/tickets/${ticketId}/messages`,
      addMessage: (ticketId: string) => `${API_PREFIX}/support/tickets/${ticketId}/messages`,
      attachments: (ticketId: string) => `${API_PREFIX}/support/tickets/${ticketId}/attachments`,
      uploadAttachment: (ticketId: string) => `${API_PREFIX}/support/tickets/${ticketId}/attachments`,
    },
    articles: {
      list: `${API_PREFIX}/support/articles`,
      get: (slug: string) => `${API_PREFIX}/support/articles/${slug}`,
      categories: `${API_PREFIX}/support/articles/categories`,
    },
  },

  // Admin
  admin: {
    stats: `${API_PREFIX}/admin/stats`,
    users: {
      list: `${API_PREFIX}/admin/users`,
      get: (userId: string) => `${API_PREFIX}/admin/users/${userId}`,
      update: (userId: string) => `${API_PREFIX}/admin/users/${userId}`,
      suspend: (userId: string) => `${API_PREFIX}/admin/users/${userId}/suspend`,
      ban: (userId: string) => `${API_PREFIX}/admin/users/${userId}/ban`,
      makeStaff: (userId: string) => `${API_PREFIX}/admin/users/${userId}/make-staff`,
      notes: (userId: string) => `${API_PREFIX}/admin/users/${userId}/notes`,
      addNote: (userId: string) => `${API_PREFIX}/admin/users/${userId}/notes`,
    },
    posts: {
      list: `${API_PREFIX}/admin/posts`,
      get: (postId: string) => `${API_PREFIX}/admin/posts/${postId}`,
      flag: (postId: string) => `${API_PREFIX}/admin/posts/${postId}/flag`,
      unflag: (postId: string) => `${API_PREFIX}/admin/posts/${postId}/unflag`,
      delete: (postId: string) => `${API_PREFIX}/admin/posts/${postId}`,
    },
    reports: {
      list: `${API_PREFIX}/admin/reports`,
      get: (reportId: string) => `${API_PREFIX}/admin/reports/${reportId}`,
      update: (reportId: string) => `${API_PREFIX}/admin/reports/${reportId}`,
      assign: (reportId: string) => `${API_PREFIX}/admin/reports/${reportId}/assign`,
    },
    support: {
      tickets: `${API_PREFIX}/admin/support/tickets`,
      getTicket: (ticketId: string) => `${API_PREFIX}/admin/support/tickets/${ticketId}`,
      updateTicket: (ticketId: string) => `${API_PREFIX}/admin/support/tickets/${ticketId}`,
      assignTicket: (ticketId: string) => `${API_PREFIX}/admin/support/tickets/${ticketId}/assign`,
    },
    analytics: `${API_PREFIX}/admin/analytics`,
    auditLog: `${API_PREFIX}/admin/audit-log`,
  },

  // Health
  health: `${API_PREFIX}/health`,
} as const;

// ============================================
// REQUEST/RESPONSE TYPE MAPS
// ============================================

// These map route paths to their request/response types for type-safe clients

export interface RouteRequestMap {
  // Auth
  'POST /api/v1/auth/refresh': { refreshToken: string };
  'POST /api/v1/auth/clerk-webhook': ClerkWebhookEvent;

  // Users
  'PATCH /api/v1/users/me': UpdateProfileInput;
  'POST /api/v1/users/me/avatar': FormData; // multipart/form-data
  'DELETE /api/v1/users/me': { password?: string; confirmation: string };
  'PATCH /api/v1/users/me/settings': { key: string; value: unknown };
  'PATCH /api/v1/users/me/playback-prefs': UpdatePlaybackPrefsInput;
  'POST /api/v1/users/:userId/follow': FollowUserInput;
  'DELETE /api/v1/users/:userId/follow': void;
  'POST /api/v1/users/:userId/block': BlockUserInput;
  'DELETE /api/v1/users/:userId/block': void;
  'POST /api/v1/users/me/notifications/read': { notificationIds?: string[]; readAll?: boolean };

  // Posts
  'POST /api/v1/posts': CreatePostInput;
  'PATCH /api/v1/posts/:postId': UpdatePostInput;
  'GET /api/v1/posts': FeedQueryParams;
  'GET /api/v1/posts/:postId/comments': { cursor?: string; limit?: number };

  // Comments
  'POST /api/v1/comments': CreateCommentInput;
  'PATCH /api/v1/comments/:commentId': { body: string };

  // Conversations
  'POST /api/v1/conversations': CreateConversationInput;
  'GET /api/v1/conversations/:conversationId/messages': { cursor?: string; limit?: number; before?: string };
  'POST /api/v1/conversations/:conversationId/read': void;

  // Messages
  'POST /api/v1/messages': SendMessageInput;
  'PATCH /api/v1/messages/:messageId': { body: string };
  'POST /api/v1/messages/:messageId/unsend': void;
  'POST /api/v1/messages/:messageId/hide': void;

  // Notifications
  'GET /api/v1/notifications': NotificationQueryParamsType;

  // Media
  'POST /api/v1/media/upload-url': CreateUploadUrlInput;
  'POST /api/v1/media/confirm': ConfirmUploadInput;

  // Search
  'GET /api/v1/search': SearchQueryParams;

  // Reelyx
  'GET /api/v1/reelyx/feed': ReelyxFeedParams;
  'POST /api/v1/reelyx': CreatePostInput & { mediaType: 'video' };
  'GET /api/v1/reelyx/:videoId/comments': { cursor?: string; limit?: number };

  // Follows
  'POST /api/v1/follows/requests/:requestId/accept': void;
  'POST /api/v1/follows/requests/:requestId/reject': void;
  'POST /api/v1/follows/requests/:requestId/cancel': void;

  // Calls
  'POST /api/v1/calls': InitiateCallInput;
  'POST /api/v1/calls/:callId/accept': CallResponseInput;
  'POST /api/v1/calls/:callId/signal': CallSignalInput;

  // Support
  'POST /api/v1/support/tickets': { subject: string; category?: string; body: string };
  'POST /api/v1/support/tickets/:ticketId/messages': { body: string; isInternal?: boolean };
  'POST /api/v1/support/tickets/:ticketId/attachments': FormData;

  // Admin
  'GET /api/v1/admin/users': AdminUserListParams;
  'PATCH /api/v1/admin/users/:userId': { accountStatus?: string; isStaff?: boolean; adminRole?: string };
  'POST /api/v1/admin/users/:userId/suspend': { reason?: string };
  'POST /api/v1/admin/users/:userId/ban': { reason?: string };
  'POST /api/v1/admin/users/:userId/make-staff': { adminRole?: string };
  'POST /api/v1/admin/users/:userId/notes': { body: string };
  'GET /api/v1/admin/posts': AdminPostListParams;
  'POST /api/v1/admin/posts/:postId/flag': { reason: string };
  'POST /api/v1/admin/posts/:postId/unflag': void;
  'PATCH /api/v1/admin/reports/:reportId': { status: string; priority?: string; assignedTo?: string };
  'POST /api/v1/admin/reports/:reportId/assign': { assignedTo: string };
  'PATCH /api/v1/admin/support/tickets/:ticketId': { status?: string; assignedTo?: string; priority?: string };
  'POST /api/v1/admin/support/tickets/:ticketId/assign': { assignedTo: string };
}

export interface RouteResponseMap {
  // Auth
  'GET /api/v1/auth/me': ApiResponse<AuthMeResponse>;
  'POST /api/v1/auth/refresh': ApiResponse<RefreshTokenResponse>;
  'POST /api/v1/auth/clerk-webhook': ApiResponse<{ received: boolean }>;

  // Users
  'GET /api/v1/users/me': ApiResponse<User>;
  'PATCH /api/v1/users/me': ApiResponse<User>;
  'GET /api/v1/users/:username': ApiResponse<UserProfileResponse>;
  'GET /api/v1/users/search': PaginatedResponse<Pick<User, 'id' | 'username' | 'displayName' | 'avatarUrl'>>;
  'POST /api/v1/users/me/avatar': ApiResponse<{ avatarUrl: string }>;
  'DELETE /api/v1/users/me': ApiResponse<{ deleted: boolean }>;
  'GET /api/v1/users/me/settings': ApiResponse<Record<string, unknown>>;
  'PATCH /api/v1/users/me/playback-prefs': ApiResponse<PlaybackPrefs>;
  'POST /api/v1/users/:userId/follow': ApiResponse<FollowResponse>;
  'DELETE /api/v1/users/:userId/follow': ApiResponse<FollowResponse>;
  'POST /api/v1/users/:userId/block': ApiResponse<{ blocked: boolean }>;
  'DELETE /api/v1/users/:userId/block': ApiResponse<{ unblocked: boolean }>;
  'GET /api/v1/users/:userId/followers': PaginatedResponse<UserProfileResponse>;
  'GET /api/v1/users/:userId/following': PaginatedResponse<UserProfileResponse>;
  'GET /api/v1/users/me/saved-posts': PaginatedResponse<PostWithAuthor>;
  'GET /api/v1/users/me/notifications': PaginatedResponse<Notification>;
  'POST /api/v1/users/me/notifications/read': ApiResponse<{ readCount: number }>;
  'GET /api/v1/users/me/reports': PaginatedResponse<Report>;
  'POST /api/v1/users/me/deletion-request': ApiResponse<DeletionRequest>;
  'DELETE /api/v1/users/me/deletion-request': ApiResponse<{ cancelled: boolean }>;

  // Posts
  'GET /api/v1/posts': PaginatedResponse<PostWithAuthor>;
  'POST /api/v1/posts': ApiResponse<PostWithAuthor>;
  'GET /api/v1/posts/:postId': ApiResponse<PostWithAuthor>;
  'PATCH /api/v1/posts/:postId': ApiResponse<PostWithAuthor>;
  'DELETE /api/v1/posts/:postId': ApiResponse<{ deleted: boolean }>;
  'POST /api/v1/posts/:postId/like': ApiResponse<{ liked: boolean; likeCount: number }>;
  'POST /api/v1/posts/:postId/unlike': ApiResponse<{ liked: boolean; likeCount: number }>;
  'POST /api/v1/posts/:postId/save': ApiResponse<{ saved: boolean }>;
  'POST /api/v1/posts/:postId/unsave': ApiResponse<{ saved: boolean }>;
  'POST /api/v1/posts/:postId/view': ApiResponse<{ viewed: boolean }>;
  'GET /api/v1/posts/:postId/comments': PaginatedResponse<CommentWithAuthor>;
  'POST /api/v1/posts/:postId/share': ApiResponse<{ shared: boolean; shareCount: number }>;

  // Comments
  'POST /api/v1/comments': ApiResponse<CommentWithAuthor>;
  'GET /api/v1/comments/:commentId': ApiResponse<CommentWithAuthor>;
  'PATCH /api/v1/comments/:commentId': ApiResponse<CommentWithAuthor>;
  'DELETE /api/v1/comments/:commentId': ApiResponse<{ deleted: boolean }>;
  'POST /api/v1/comments/:commentId/like': ApiResponse<{ liked: boolean; likeCount: number }>;
  'POST /api/v1/comments/:commentId/unlike': ApiResponse<{ liked: boolean; likeCount: number }>;
  'GET /api/v1/comments/:commentId/replies': PaginatedResponse<CommentWithAuthor>;

  // Conversations
  'GET /api/v1/conversations': PaginatedResponse<ConversationWithMembers>;
  'POST /api/v1/conversations': ApiResponse<ConversationWithMembers>;
  'GET /api/v1/conversations/:conversationId': ApiResponse<ConversationWithMembers>;
  'PATCH /api/v1/conversations/:conversationId': ApiResponse<ConversationWithMembers>;
  'DELETE /api/v1/conversations/:conversationId': ApiResponse<{ deleted: boolean }>;
  'GET /api/v1/conversations/:conversationId/messages': PaginatedResponse<MessageWithSender>;
  'POST /api/v1/conversations/:conversationId/read': ApiResponse<{ read: boolean }>;
  'POST /api/v1/conversations/:conversationId/typing': ApiResponse<{ typing: boolean }>;

  // Messages
  'POST /api/v1/messages': ApiResponse<MessageWithSender>;
  'PATCH /api/v1/messages/:messageId': ApiResponse<MessageWithSender>;
  'POST /api/v1/messages/:messageId/unsend': ApiResponse<{ unsent: boolean }>;
  'POST /api/v1/messages/:messageId/hide': ApiResponse<{ hidden: boolean }>;

  // Notifications
  'GET /api/v1/notifications': PaginatedResponse<Notification>;
  'POST /api/v1/notifications/read': ApiResponse<{ readCount: number }>;
  'POST /api/v1/notifications/read-all': ApiResponse<{ readCount: number }>;

  // Media
  'POST /api/v1/media/upload-url': ApiResponse<CreateUploadUrlResponse>;
  'POST /api/v1/media/confirm': ApiResponse<ConfirmUploadResponse>;
  'GET /api/v1/media/:storageId': ApiResponse<MediaUrlResponse>;

  // Search
  'GET /api/v1/search': ApiResponse<{ users: User[]; posts: Post[]; reelyx: ReelyxVideo[] }>;
  'GET /api/v1/search/users': PaginatedResponse<User>;
  'GET /api/v1/search/posts': PaginatedResponse<PostWithAuthor>;
  'GET /api/v1/search/reelyx': PaginatedResponse<ReelyxVideo>;

  // Reelyx
  'GET /api/v1/reelyx/feed': PaginatedResponse<ReelyxVideo>;
  'GET /api/v1/reelyx/:videoId': ApiResponse<ReelyxVideo>;
  'POST /api/v1/reelyx': ApiResponse<ReelyxVideo>;
  'POST /api/v1/reelyx/:videoId/like': ApiResponse<{ liked: boolean; likeCount: number }>;
  'POST /api/v1/reelyx/:videoId/unlike': ApiResponse<{ liked: boolean; likeCount: number }>;
  'POST /api/v1/reelyx/:videoId/save': ApiResponse<{ saved: boolean }>;
  'POST /api/v1/reelyx/:videoId/unsave': ApiResponse<{ saved: boolean }>;
  'POST /api/v1/reelyx/:videoId/share': ApiResponse<{ shared: boolean; shareCount: number }>;
  'POST /api/v1/reelyx/:videoId/view': ApiResponse<{ viewed: boolean }>;
  'POST /api/v1/reelyx/:videoId/follow-author': ApiResponse<FollowResponse>;
  'POST /api/v1/reelyx/:videoId/unfollow-author': ApiResponse<FollowResponse>;
  'GET /api/v1/reelyx/:videoId/comments': PaginatedResponse<CommentWithAuthor>;

  // Follows
  'GET /api/v1/follows': PaginatedResponse<Follow>;
  'GET /api/v1/follows/requests': PaginatedResponse<Follow>;
  'POST /api/v1/follows/requests/:requestId/accept': ApiResponse<FollowResponse>;
  'POST /api/v1/follows/requests/:requestId/reject': ApiResponse<FollowResponse>;
  'POST /api/v1/follows/requests/:requestId/cancel': ApiResponse<{ cancelled: boolean }>;

  // Blocks
  'GET /api/v1/blocks': PaginatedResponse<Block>;
  'POST /api/v1/blocks': ApiResponse<Block>;
  'DELETE /api/v1/blocks/:userId': ApiResponse<{ unblocked: boolean }>;

  // Calls
  'POST /api/v1/calls': ApiResponse<CallWithParticipants>;
  'POST /api/v1/calls/:callId/accept': ApiResponse<CallWithParticipants>;
  'POST /api/v1/calls/:callId/reject': ApiResponse<{ rejected: boolean }>;
  'POST /api/v1/calls/:callId/hangup': ApiResponse<{ ended: boolean }>;
  'POST /api/v1/calls/:callId/signal': ApiResponse<{ sent: boolean }>;
  'GET /api/v1/calls/:callId': ApiResponse<CallWithParticipants>;
  'GET /api/v1/calls/history': PaginatedResponse<CallWithParticipants>;

  // Support
  'GET /api/v1/support/tickets': PaginatedResponse<SupportTicket>;
  'POST /api/v1/support/tickets': ApiResponse<SupportTicket>;
  'GET /api/v1/support/tickets/:ticketId': ApiResponse<SupportTicket & { messages: SupportTicketMessage[] }>;
  'PATCH /api/v1/support/tickets/:ticketId': ApiResponse<SupportTicket>;
  'GET /api/v1/support/tickets/:ticketId/messages': PaginatedResponse<SupportTicketMessage>;
  'POST /api/v1/support/tickets/:ticketId/messages': ApiResponse<SupportTicketMessage>;
  'GET /api/v1/support/tickets/:ticketId/attachments': PaginatedResponse<SupportTicketAttachment>;
  'POST /api/v1/support/tickets/:ticketId/attachments': ApiResponse<SupportTicketAttachment>;
  'GET /api/v1/support/articles': PaginatedResponse<HelpArticle>;
  'GET /api/v1/support/articles/:slug': ApiResponse<HelpArticle>;
  'GET /api/v1/support/articles/categories': ApiResponse<string[]>;

  // Admin
  'GET /api/v1/admin/stats': ApiResponse<AdminStatsResponse>;
  'GET /api/v1/admin/users': PaginatedResponse<User & { noteCount: number }>;
  'GET /api/v1/admin/users/:userId': ApiResponse<User & { notes: AdminNote[] }>;
  'PATCH /api/v1/admin/users/:userId': ApiResponse<User>;
  'POST /api/v1/admin/users/:userId/suspend': ApiResponse<User>;
  'POST /api/v1/admin/users/:userId/ban': ApiResponse<User>;
  'POST /api/v1/admin/users/:userId/make-staff': ApiResponse<User>;
  'GET /api/v1/admin/users/:userId/notes': PaginatedResponse<AdminNote>;
  'POST /api/v1/admin/users/:userId/notes': ApiResponse<AdminNote>;
  'GET /api/v1/admin/posts': PaginatedResponse<PostWithAuthor>;
  'GET /api/v1/admin/posts/:postId': ApiResponse<PostWithAuthor>;
  'POST /api/v1/admin/posts/:postId/flag': ApiResponse<Post>;
  'POST /api/v1/admin/posts/:postId/unflag': ApiResponse<Post>;
  'DELETE /api/v1/admin/posts/:postId': ApiResponse<{ deleted: boolean }>;
  'GET /api/v1/admin/reports': PaginatedResponse<Report>;
  'GET /api/v1/admin/reports/:reportId': ApiResponse<Report>;
  'PATCH /api/v1/admin/reports/:reportId': ApiResponse<Report>;
  'POST /api/v1/admin/reports/:reportId/assign': ApiResponse<Report>;
  'GET /api/v1/admin/support/tickets': PaginatedResponse<SupportTicket>;
  'GET /api/v1/admin/support/tickets/:ticketId': ApiResponse<SupportTicket & { messages: SupportTicketMessage[] }>;
  'PATCH /api/v1/admin/support/tickets/:ticketId': ApiResponse<SupportTicket>;
  'POST /api/v1/admin/support/tickets/:ticketId/assign': ApiResponse<SupportTicket>;
  'GET /api/v1/admin/analytics': ApiResponse<Record<string, unknown>>;
  'GET /api/v1/admin/audit-log': PaginatedResponse<{ id: string; actorId: string | null; event: string; data: string | null; createdAt: number }>;

  // Health
  'GET /api/v1/health': ApiResponse<{ status: 'ok'; timestamp: number; uptime: number }>;
}