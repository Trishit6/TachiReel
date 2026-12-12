/**
 * Socket.IO types and event definitions.
 * Re-exported from main index for convenience.
 */

export type {
  ServerToClientEvents,
  ClientToServerEvents,
  InterServerEvents,
  SocketData,
} from './index';

// ============================================
// SOCKET ROOM NAMES
// ============================================

export const SOCKET_ROOMS = {
  // User-specific rooms
  user: (userId: string) => `user:${userId}`,

  // Conversation rooms
  conversation: (conversationId: string) => `conversation:${conversationId}`,

  // Global rooms
  notifications: 'notifications',
  reelyx: 'reelyx',
  calls: 'calls',

  // Admin rooms
  admin: 'admin',
  adminReports: 'admin:reports',
  adminSupport: 'admin:support',
} as const;

// ============================================
// SOCKET EVENT NAMES (serialized for debugging)
// ============================================

export const SOCKET_EVENTS = {
  // Auth
  AUTH_TOKEN: 'auth:token',
  AUTH_REQUIRED: 'auth:required',
  AUTH_SUCCESS: 'auth:success',
  AUTH_ERROR: 'auth:error',

  // Presence
  PRESENCE_HEARTBEAT: 'presence:heartbeat',
  PRESENCE_SET_STATUS: 'presence:set-status',
  PRESENCE_ONLINE: 'presence:online',
  PRESENCE_OFFLINE: 'presence:offline',
  PRESENCE_TYPING: 'presence:typing',
  PRESENCE_STOP_TYPING: 'presence:stop-typing',

  // Messages
  MESSAGE_SEND: 'message:send',
  MESSAGE_EDIT: 'message:edit',
  MESSAGE_UNSEND: 'message:unsend',
  MESSAGE_READ: 'message:read',
  MESSAGE_NEW: 'message:new',
  MESSAGE_UPDATED: 'message:updated',
  MESSAGE_DELETED: 'message:deleted',

  // Conversations
  CONVERSATION_CREATE: 'conversation:create',
  CONVERSATION_JOIN: 'conversation:join',
  CONVERSATION_LEAVE: 'conversation:leave',
  CONVERSATION_CREATED: 'conversation:created',
  CONVERSATION_UPDATED: 'conversation:updated',

  // Notifications
  NOTIFICATION_NEW: 'notification:new',
  NOTIFICATION_READ: 'notification:read',
  NOTIFICATION_MARK_READ: 'notification:mark-read',

  // Posts/Reelyx
  POST_CREATED: 'post:created',
  POST_UPDATED: 'post:updated',
  POST_DELETED: 'post:deleted',
  POST_LIKED: 'post:liked',
  POST_UNLIKED: 'post:unliked',
  REELYX_NEW: 'reelyx:new',
  REELYX_VIEW: 'reelyx:view',
  REELYX_LIKE: 'reelyx:like',
  REELYX_UNLIKE: 'reelyx:unlike',
  REELYX_SAVE: 'reelyx:save',
  REELYX_UNSAVE: 'reelyx:unsave',
  REELYX_FOLLOW: 'reelyx:follow',
  REELYX_UNFOLLOW: 'reelyx:unfollow',

  // Follows
  FOLLOW_REQUESTED: 'follow:requested',
  FOLLOW_ACCEPTED: 'follow:accepted',
  FOLLOW_REMOVED: 'follow:removed',

  // Calls
  CALL_INITIATE: 'call:initiate',
  CALL_ACCEPT: 'call:accept',
  CALL_REJECT: 'call:reject',
  CALL_HANGUP: 'call:hangup',
  CALL_SIGNAL: 'call:signal',
  CALL_INCOMING: 'call:incoming',
  CALL_ACCEPTED: 'call:accepted',
  CALL_ENDED: 'call:ended',

  // Typing
  TYPING_START: 'typing:start',
  TYPING_STOP: 'typing:stop',

  // Errors
  ERROR: 'error',
} as const;

// ============================================
// SOCKET MIDDLEWARE TYPES
// ============================================

export interface SocketAuthPayload {
  userId: string;
  clerkUserId: string;
  sessionId: string;
  exp: number;
}

// These are defined in the backend, not shared
// export interface AuthenticatedSocket extends TypedSocket { ... }