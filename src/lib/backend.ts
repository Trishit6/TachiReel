/**
 * Client for the TachiReel Express backend (apps/backend).
 *
 * This replaces the former Convex client. Screens keep calling
 * `useQuery(api.posts.feed, args)` and `backend.mutation(api.x.y, args)`; each
 * `api.*` entry is a named reference that maps to one REST endpoint in STORE
 * below. Add an entry there when you port another feature.
 */

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { authStorage } from './storage';
import { getActiveLocalAccount, localProfile, setActiveLocalAccount } from './local-accounts';

const API_BASE = (process.env.EXPO_PUBLIC_API_URL ?? '').trim().replace(/\/+$/, '');
const API_PREFIX = '/api/v1';

/** True when EXPO_PUBLIC_API_URL points at a running backend. */
export const isBackendConfigured = Boolean(API_BASE);
/** Old name kept for screens that still import it. */
export const isConvexConfigured = isBackendConfigured;
/** Preview data is used only when no backend is configured. */
export const isDemoMode = !isBackendConfigured;

export class BackendError extends Error {
  constructor(
    message: string,
    readonly code: string = 'BACKEND_ERROR',
    readonly status: number = 0,
  ) {
    super(message);
    this.name = 'BackendError';
  }
}

// ============================================
// SESSION TOKEN STORE
// ============================================

const TOKEN_KEY = 'tachireel.session';

type AuthState = { token: string | null; userId: string | null; ready: boolean };

let authState: AuthState = { token: null, userId: null, ready: false };
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function setAuthState(next: Partial<AuthState>) {
  authState = { ...authState, ...next };
  emit();
}

function userIdFromToken(token: string | null): string | null {
  if (!token) return null;
  const payload = token.split('.')[1];
  if (!payload) return null;
  try {
    const json = JSON.parse(decodeBase64Url(payload)) as { sub?: string };
    return typeof json.sub === 'string' ? json.sub : null;
  } catch {
    return null;
  }
}

function decodeBase64Url(value: string): string {
  const normalised = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalised.padEnd(Math.ceil(normalised.length / 4) * 4, '=');
  if (typeof atob === 'function') return atob(padded);
  const globalBuffer = (globalThis as { Buffer?: { from: (input: string, enc: string) => { toString: (enc: string) => string } } }).Buffer;
  if (globalBuffer) return globalBuffer.from(padded, 'base64').toString('utf8');
  throw new Error('No base64 decoder available');
}

export async function hydrateSession(): Promise<void> {
  const token = await authStorage.getItem(TOKEN_KEY);
  setAuthState({ token, userId: userIdFromToken(token), ready: true });
}

export function currentToken(): string | null {
  return authState.token;
}

export async function saveSession(token: string): Promise<void> {
  await authStorage.setItem(TOKEN_KEY, token);
  setAuthState({ token, userId: userIdFromToken(token), ready: true });
}

export async function clearSession(): Promise<void> {
  await authStorage.removeItem(TOKEN_KEY);
  await setActiveLocalAccount(null);
  setAuthState({ token: null, userId: null, ready: true });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function snapshot(): AuthState {
  return authState;
}

/** Session state of the manual (email + password) auth flow. */
export function useAuthState(): AuthState {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

/** Drop-in replacement for the former Clerk hook. */
export function useAuth() {
  const state = useAuthState();
  return {
    isLoaded: state.ready,
    isSignedIn: Boolean(state.token),
    sessionId: state.userId,
    userId: state.userId,
    getToken: async (_options?: { template?: string; skipCache?: boolean }) => state.token,
    signOut: clearSession,
  };
}

/** Drop-in for the former Convex auth hook. */
export function useConvexAuth() {
  const state = useAuthState();
  return { isLoading: !state.ready, isAuthenticated: Boolean(state.token) };
}

// ============================================
// FUNCTION REFERENCES
// ============================================

export type FunctionRef = { readonly __name: string };
export type Id<T extends string = string> = T | string;

/**
 * Named references used by screens. Any depth resolves to a dotted name, for
 * example `api.calls.mutations.startCall` becomes "calls.mutations.startCall".
 * The name is looked up in ROUTES below; unknown names fail with a clear error
 * instead of crashing the screen.
 */
function makeRef(parts: string[]): any {
  return new Proxy({} as Record<string, unknown>, {
    get: (_target, property: string | symbol) => {
      if (typeof property !== 'string') return undefined;
      if (property === '__name') return parts.join('.');
      return makeRef([...parts, property]);
    },
  });
}

export const api: any = makeRef([]);

// ============================================
// REST MAPPING
// ============================================

type HttpMethod = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

type RequestOptions = {
  body?: unknown;
  query?: Record<string, unknown>;
};

const REQUEST_TIMEOUT_MS = 15_000;

async function request(method: HttpMethod, path: string, options: RequestOptions = {}): Promise<any> {
  if (!API_BASE) {
    throw new BackendError('Set EXPO_PUBLIC_API_URL to reach the TachiReel backend.', 'NO_BACKEND');
  }

  let url = `${API_BASE}${API_PREFIX}${path}`;
  if (options.query) {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(options.query)) {
      if (value !== undefined && value !== null && value !== '') params.set(key, String(value));
    }
    const query = params.toString();
    if (query) url += `?${query}`;
  }

  const init: RequestInit = { method, headers: {} as Record<string, string> };
  const headers = init.headers as Record<string, string>;
  headers.Accept = 'application/json';
  if (authState.token) headers.Authorization = `Bearer ${authState.token}`;
  if (method !== 'GET' && method !== 'DELETE') {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(options.body ?? {});
  }

  // A phone on the wrong network must fail fast instead of hanging on a
  // screen that says "Loading your session".
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetch(url, { ...init, signal: controller.signal });
  } catch (error) {
    const aborted = error instanceof Error && error.name === 'AbortError';
    throw new BackendError(
      aborted
        ? `The server did not answer in ${Math.round(REQUEST_TIMEOUT_MS / 1000)} seconds. Check that the backend is running and the phone is on the same Wi-Fi.`
        : error instanceof Error
          ? `Could not reach the server: ${error.message}`
          : 'Could not reach the server.',
      'NETWORK_ERROR',
    );
  } finally {
    clearTimeout(timeout);
  }

  const text = await response.text();
  let payload: unknown = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
  }

  // A rejected token must never keep the app signed in: drop the stored token
  // so the auth router sends the user back to the sign-in screen. A 401 on a
  // request that carried no token (sign-in with a wrong password) keeps the
  // server message.
  const envelope = payload as { success?: boolean; data?: unknown; error?: { message?: string; code?: string } } | null;
  if (response.status === 401 && authState.token) {
    await clearSession();
    throw new BackendError('Your session has ended. Please sign in again.', 'UNAUTHORIZED', 401);
  }
  if (!response.ok || envelope?.success === false) {
    throw new BackendError(
      envelope?.error?.message ?? `Request failed with status ${response.status}.`,
      envelope?.error?.code ?? 'REQUEST_FAILED',
      response.status,
    );
  }

  return envelope && 'data' in envelope ? envelope.data : payload;
}

// --------------------------------------------
// SHAPE HELPERS
// The REST backend uses camelCase drizzle rows; screens were written against
// the old snake_case documents, so responses are normalised here once.
// --------------------------------------------

function iso(value: number | string | null | undefined): string {
  if (value === null || value === undefined) return new Date(0).toISOString();
  const numeric = typeof value === 'string' ? Number(value) : value;
  return new Date(Number.isNaN(numeric) ? Date.now() : numeric).toISOString();
}

function authorOf(user: any) {
  if (!user) return null;
  return {
    id: String(user.id ?? ''),
    username: user.username ?? '',
    display_name: user.displayName ?? user.display_name ?? user.username ?? '',
    avatar_url: user.avatarUrl ?? user.avatar_url ?? null,
  };
}

function postRow(row: any) {
  if (!row) return null;
  return {
    id: String(row.id),
    caption: row.caption ?? '',
    topic: row.topic ?? null,
    media_type: row.mediaType ?? row.media_type ?? 'image',
    media_storage_id: row.mediaStorageId ?? row.media_storage_id ?? '',
    thumbnail_storage_id: row.thumbnailStorageId ?? row.thumbnail_storage_id ?? null,
    created_at: iso(row.createdAt ?? row.created_at),
    author: authorOf(row.author),
    like_count: row.likeCount ?? row.like_count ?? 0,
    comment_count: row.commentCount ?? row.comment_count ?? 0,
    liked: Boolean(row.isLiked ?? row.liked),
    saved: Boolean(row.isSaved ?? row.saved),
  };
}

function commentRow(row: any) {
  return {
    id: String(row.id),
    body: row.body ?? '',
    created_at: iso(row.createdAt ?? row.created_at),
    reply_to: row.replyTo ?? row.reply_to ?? null,
    author: authorOf(row.author),
  };
}

function conversationRow(row: any) {
  const members = Array.isArray(row.members) ? row.members : [];
  const peer = members[0] ?? null;
  const last = row.lastMessage ?? null;
  return {
    conversation_id: String(row.id),
    peer_id: peer?.id ?? null,
    peer_display_name: peer?.displayName ?? peer?.display_name ?? null,
    peer_username: peer?.username ?? null,
    peer_avatar_url: peer?.avatarUrl ?? peer?.avatar_url ?? null,
    peer_online: false,
    peer_last_seen_at: null,
    peer_activity_visible: true,
    peer_typing_at: null,
    last_message: last?.body ?? row.lastMessagePreview ?? null,
    last_message_sender_id: last?.senderId ?? null,
    last_message_at: last ? iso(last.createdAt) : null,
    conversation_created_at: iso(row.createdAt),
    unread_count: row.unreadCount ?? 0,
  };
}

function messageRow(row: any) {
  const rawReply = row.replyTo ?? row.reply_to ?? null;
  const reply = rawReply
    ? {
        message_id: String(rawReply.messageId ?? rawReply.message_id ?? ''),
        sender_id: String(rawReply.senderId ?? rawReply.sender_id ?? ''),
        sender_name: rawReply.senderName ?? rawReply.sender_name ?? '',
        snippet: rawReply.snippet ?? '',
        kind: rawReply.kind ?? 'text',
        available: (rawReply.kind ?? 'text') !== 'unsent',
      }
    : null;
  const editedAt = row.editedAt ?? row.edited_at ?? null;
  return {
    id: String(row.id),
    sender_id: String(row.senderId ?? row.sender_id ?? ''),
    body: row.body ?? '',
    created_at: iso(row.createdAt ?? row.created_at),
    kind: row.kind ?? 'text',
    edited_at: editedAt ? iso(editedAt) : null,
    reply,
    reactions: Array.isArray(row.reactions)
      ? row.reactions.map((reaction: any) => ({
          emoji: String(reaction.emoji ?? ''),
          count: Number(reaction.count ?? 1),
          mine: Boolean(reaction.mine),
        }))
      : [],
  };
}

/**
 * The web call stack expects its own view of a call (session id, offer/answer,
 * peer). The REST route returns that shape; this keeps the camelCase
 * normalisation in one place.
 */
function callViewRow(row: any) {
  const status = row?.status === 'active' ? 'active' : row?.status === 'ringing' ? 'ringing' : 'ended';
  return {
    id: String(row.id),
    sessionId: String(row.sessionId ?? row.id),
    conversationId: row.conversationId ?? null,
    callerId: String(row.callerId ?? ''),
    calleeId: String(row.calleeId ?? ''),
    callType: row.callType === 'video' || row.type === 'video' ? 'video' : 'audio',
    status,
    offer: row.offer ?? null,
    answer: row.answer ?? null,
    createdAt: Number(row.createdAt ?? 0),
    acceptedAt: row.acceptedAt ?? null,
    endedAt: row.endedAt ?? null,
    endReason: row.endReason ?? null,
    isCaller: Boolean(row.isCaller),
    peer: {
      displayName: row.peer?.displayName ?? row.peer?.display_name ?? 'Unknown',
      username: row.peer?.username ?? '',
      avatarUrl: row.peer?.avatarUrl ?? row.peer?.avatar_url ?? null,
    },
  };
}

function userRow(row: any) {
  if (!row) return null;
  return {
    id: String(row.id),
    username: row.username ?? '',
    display_name: row.displayName ?? row.display_name ?? row.username ?? '',
    email: row.email ?? null,
    avatar_url: row.avatarUrl ?? row.avatar_url ?? null,
    bio: row.bio ?? '',
    is_minor: Boolean(row.isMinor ?? row.is_minor),
    account_status: row.accountStatus ?? row.account_status ?? 'active',
    profile_visibility: row.profileVisibility ?? row.profile_visibility ?? 'public',
    sensitive_content_opt_in: Boolean(row.sensitiveContentOptIn ?? row.sensitive_content_opt_in),
    show_activity_status: row.showActivityStatus !== false,
    guardian_consent_status: row.guardianConsentStatus ?? row.guardian_consent_status ?? 'not_required',
    is_staff: Boolean(row.isStaff ?? row.is_staff),
    admin_role: row.adminRole ?? row.admin_role ?? null,
    created_at: row.createdAt ? iso(row.createdAt) : undefined,
  };
}

function pendingRequestRow(row: any) {
  return {
    follower_id: String(row.followerId ?? row.follower_id ?? ''),
    display_name: row.follower?.displayName ?? row.display_name ?? '',
    username: row.follower?.username ?? row.username ?? '',
    avatar_url: row.follower?.avatarUrl ?? row.avatar_url ?? null,
    created_at: iso(row.createdAt ?? row.created_at),
  };
}

const str = (value: unknown): string => (value === undefined || value === null ? '' : String(value));
const num = (value: unknown, fallback = 0): number => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

// --------------------------------------------
// HANDLERS
// Each legacy dotted name maps to one REST call plus its shape adapter.
// --------------------------------------------

type Handler = (args: Record<string, any>) => Promise<any>;

/**
 * A token starting with "local." belongs to an account stored on this device.
 * The server cannot verify it, so the device answers its own profile.
 */
async function deviceProfileForLocalToken(): Promise<any | null> {
  if (!authState.token?.startsWith('local.')) return null;
  const account = await getActiveLocalAccount();
  return account ? localProfile(account) : null;
}

const HANDLERS: Record<string, Handler> = {
  // ---- Session / users ----
  'users.me': async () => (await deviceProfileForLocalToken()) ?? userRow(await request('GET', '/auth/me')),
  'users.authCheck': async () => (await deviceProfileForLocalToken()) ?? userRow(await request('GET', '/auth/me')),
  'users.usernameAvailable': async (args) => request('GET', '/auth/username-available', { query: { username: args.username } }),

  // ---- Posts ----
  'posts.feed': async (args) => {
    const rows = await request('GET', '/posts', {
      query: {
        type: args.mode === 'Following' ? 'following' : 'for-you',
        limit: args.limit ?? 30,
        cursor: args.before,
        authorId: args.authorId,
      },
    });
    return (rows ?? []).map(postRow);
  },
  'posts.byId': async (args) => postRow(await request('GET', `/posts/${encodeURIComponent(str(args.id ?? args.postId))}`)),
  'posts.create': async (args) => postRow(await request('POST', '/posts', {
    body: {
      caption: args.caption,
      topic: args.topic,
      mediaType: args.media_type ?? 'image',
      mediaStorageId: args.media_storage_id,
      thumbnailStorageId: args.thumbnail_storage_id,
      visibility: args.visibility,
    },
  })),
  'posts.updateMine': async (args) => postRow(await request('PATCH', `/posts/${encodeURIComponent(str(args.postId))}`, {
    body: { caption: args.caption, topic: args.topic, visibility: args.visibility, isPinned: args.isPinned },
  })),
  'posts.deleteMine': async (args) => request('DELETE', `/posts/${encodeURIComponent(str(args.postId))}`),
  'posts.toggleLike': async (args) => {
    const id = encodeURIComponent(str(args.postId));
    const result = await request('POST', `/posts/${id}/${args.liked ? 'like' : 'unlike'}`);
    return { liked: Boolean(result?.liked), likeCount: num(result?.likeCount) };
  },
  'posts.likedIds': async (args) => {
    const ids: string[] = args.postIds ?? [];
    if (ids.length === 0) return [];
    return request('GET', '/posts/liked-ids', { query: { postIds: ids.join(',') } });
  },
  'posts.savedIds': async (args) => {
    const ids: string[] = args.postIds ?? [];
    return request('GET', '/posts/saved-ids', { query: ids.length ? { postIds: ids.join(',') } : {} });
  },
  'posts.saved': async () => (await request('GET', '/users/me/saved-posts', { query: { limit: 100 } }) ?? []).map(postRow),
  'posts.toggleSave': async (args) => {
    const id = encodeURIComponent(str(args.postId));
    await request('POST', `/posts/${id}/${args.saved ? 'save' : 'unsave'}`);
    return { saved: Boolean(args.saved) };
  },
  'posts.myPosts': async (args) => (await request('GET', '/posts/mine', { query: { limit: args.limit ?? 50 } }) ?? []).map(postRow),
  'posts.myStats': async () => request('GET', '/posts/my-stats'),

  // ---- Comments ----
  'comments.list': async (args) => {
    const rows = await request('GET', `/posts/${encodeURIComponent(str(args.postId))}/comments`, {
      query: { limit: args.limit ?? 50 },
    });
    return (rows ?? []).map(commentRow);
  },
  'comments.create': async (args) => {
    const created = await request('POST', '/comments', {
      body: { postId: args.postId, body: args.body, replyTo: args.replyTo },
    });
    return String(created?.id ?? '');
  },
  'comments.remove': async (args) => request('DELETE', `/comments/${encodeURIComponent(str(args.commentId))}`),

  // ---- Follows ----
  'follows.getFollowingIds': async () => request('GET', '/follows/following-ids'),
  'follows.states': async (args) => {
    const ids: string[] = args.ids ?? [];
    if (ids.length === 0) return {};
    return request('GET', '/follows/states', { query: { ids: ids.join(',') } });
  },
  'follows.state': async (args) => request('GET', '/follows/state', { query: { userId: args.userId } }),
  'follows.isFollowing': async (args) => {
    const states = await request('GET', '/follows/states', { query: { ids: str(args.followedId) } });
    return states?.[str(args.followedId)] === 'following';
  },
  'follows.myRequests': async () => (await request('GET', '/follows/requests') ?? []).map(pendingRequestRow),
  'follows.respond': async (args) => {
    const rows = await request('GET', '/follows/requests');
    const match = (rows ?? []).find((row: any) => String(row.followerId ?? row.follower_id) === str(args.followerId));
    if (!match) throw new BackendError('That follow request is no longer pending.', 'NOT_FOUND', 404);
    return request('POST', `/follows/requests/${match.id}/${args.accept ? 'accept' : 'reject'}`);
  },
  'follows.follow': async (args) => {
    const result = await request('POST', `/users/${encodeURIComponent(str(args.followedId))}/follow`);
    return result?.status === 'accepted' ? 'following' : 'requested';
  },
  'follows.unfollow': async (args) => request('DELETE', `/users/${encodeURIComponent(str(args.followedId))}/follow`),
  'follows.cancelRequest': async (args) => request('DELETE', `/users/${encodeURIComponent(str(args.followedId))}/follow`),
  'follows.suggested': async (args) => {
    const rows = await request('GET', '/follows/suggested', { query: { limit: args.limit ?? 4 } });
    return (rows ?? []).map((row: any) => ({ ...authorOf(row), bio: row.bio ?? null }));
  },
  'follows.creatorStats': async (args) => {
    const ids: string[] = args.ids ?? [];
    if (ids.length === 0) return {};
    return request('GET', '/follows/creator-stats', { query: { ids: ids.join(',') } });
  },
  'follows.profileFollowing': async (args) => {
    const rows = await request('GET', `/users/${encodeURIComponent(str(args.profileId))}/following`, {
      query: { limit: args.limit ?? 30, cursor: args.offset ? undefined : undefined },
    });
    return (rows ?? []).map((row: any) => ({
      user_id: String(row.id),
      ...authorOf(row),
      bio: row.bio ?? null,
      followed_at: iso(row.createdAt),
      total_count: 0,
    }));
  },
  'follows.profileFollowers': async (args) => {
    const rows = await request('GET', `/users/${encodeURIComponent(str(args.profileId))}/followers`, {
      query: { limit: args.limit ?? 30 },
    });
    return (rows ?? []).map((row: any) => ({
      user_id: String(row.id),
      ...authorOf(row),
      bio: row.bio ?? null,
      followed_at: iso(row.createdAt),
      total_count: 0,
    }));
  },
  'follows.myFollowers': async (args) => {
    const rows = await request('GET', '/users/me/followers', { query: { limit: args?.limit ?? 100 } });
    return (rows ?? []).map((row: any) => ({
      follower_id: String(row.id),
      display_name: row.displayName ?? row.display_name ?? '',
      username: row.username ?? '',
      avatar_url: row.avatarUrl ?? row.avatar_url ?? null,
      followed_at: iso(row.createdAt),
    }));
  },
  'follows.removeFollower': async (args) => request('DELETE', `/users/me/followers/${encodeURIComponent(str(args.followerId))}`),

  // ---- Profiles / settings ----
  'profiles.getByUsername': async (args) => userRow(await request('GET', `/users/${encodeURIComponent(str(args.username))}`)),
  'profiles.update': async (args) => userRow(await request('PATCH', '/users/me', {
    body: {
      displayName: args.display_name ?? args.displayName,
      username: args.username,
      bio: args.bio,
      profileVisibility: args.profile_visibility ?? args.profileVisibility,
      sensitiveContentOptIn: args.sensitive_content_opt_in,
      showActivityStatus: args.show_activity_status,
    },
  })),
  'profiles.setAvatar': async (args) => userRow(await request('PATCH', '/users/me/avatar', { body: { key: args.key } })),
  'settings.get_playback_prefs': async () => request('GET', '/users/me/playback-prefs'),
  'settings.set_playback_prefs': async (args) => request('PATCH', '/users/me/playback-prefs', {
    body: args.prefs ?? args,
  }),

  // ---- Media ----
  'media.getUrl': async (args) => {
    const ids: string[] = args.storageIds ?? [];
    if (ids.length === 0) return {};
    return request('POST', '/media/urls', { body: { storageIds: ids } });
  },
  'b2.createUpload': async (args) => request('POST', '/media/upload-url', {
    body: { bucket: args.bucket, contentType: args.contentType, size: args.size },
  }),
  'b2.confirmUpload': async (args) => request('POST', '/media/confirm', { body: { uploadId: args.uploadId } }),
  'b2.deleteUpload': async (args) => request('DELETE', `/media/${encodeURIComponent(str(args.objectKey))}`),
  'media.deleteLegacyStorage': async (args) => request('DELETE', `/media/${encodeURIComponent(str(args.storageId))}`),

  // ---- Notifications ----
  'notifications.get_my_notifications': async (args) => {
    const rows = await request('GET', '/notifications', { query: { limit: args.limit ?? 30 } });
    const notifications = (Array.isArray(rows) ? rows : []).map((row: any) => ({
      id: String(row.id),
      type: row.type,
      body: row.body ?? '',
      actor_id: row.actorId ?? null,
      actor: authorOf(row.actor),
      target_id: row.targetId ?? null,
      read: Boolean(row.read),
      created_at: iso(row.createdAt),
    }));
    return {
      notifications,
      unread_count: notifications.filter((row) => !row.read).length,
    };
  },
  'notifications.delete_notifications': async (args) => request('POST', '/notifications/delete', {
    body: { notificationIds: args.notification_ids },
  }),
  'notifications.mark_notifications_read': async (args) => {
    const ids = args.notification_ids ?? args.notificationIds;
    const notificationIds = Array.isArray(ids) ? ids : [];
    return request('POST', '/notifications/read', {
      body: { notificationIds, readAll: args.readAll ?? notificationIds.length === 0 },
    });
  },

  // ---- Search ----
  'search.people': async (args) => {
    const rows = await request('GET', '/search/users', { query: { q: args.query, limit: args.limit ?? 5 } });
    return (rows ?? []).map((row: any) => authorOf(row.user ?? row));
  },
  'search.posts': async (args) => {
    const rows = await request('GET', '/search/posts', { query: { q: args.query, limit: args.limit ?? 5 } });
    return (rows ?? []).map((row: any) => ({
      ...postRow(row),
      media_storage_id: row.mediaStorageId ?? row.media_storage_id ?? '',
      thumbnail_storage_id: row.thumbnailStorageId ?? row.thumbnail_storage_id ?? null,
      author_username: row.author?.username ?? null,
    }));
  },

  // ---- Reelyx ----
  'reelyx.videos': async (args) => {
    const limit = num(args.limit, 4);
    const rows = await request('GET', '/reelyx/feed', {
      query: { limit, excludeIds: (args.excludeIds ?? []).join(',') },
    });
    const items = (rows ?? []).map((row: any) => ({
      ...postRow(row),
      view_count: row.viewCount ?? 0,
      share_count: row.shareCount ?? 0,
    }));
    return { items, nextOffset: items.length === limit ? num(args.offset) + items.length : null };
  },
  'reelyx.videoById': async (args) => {
    const row = await request('GET', `/reelyx/${encodeURIComponent(str(args.id))}`);
    return row ? { ...postRow(row), view_count: row.viewCount ?? 0, share_count: row.shareCount ?? 0 } : null;
  },
  'reelyx.metrics': async () => ({}),
  'reelyx.recordView': async (args) => request('POST', `/reelyx/${encodeURIComponent(str(args.postId))}/view`),
  'reelyx.recordShare': async (args) => request('POST', `/reelyx/${encodeURIComponent(str(args.postId))}/share`),

  // ---- Messages ----
  'messages.get_my_conversations': async () => {
    const rows = await request('GET', '/conversations', { query: { limit: 50 } });
    return (rows ?? []).map(conversationRow);
  },
  'messages.fetch_messages': async (args) => {
    const rows = await request('GET', `/conversations/${encodeURIComponent(str(args.conversation_id))}/messages`, {
      query: { limit: args.limit ?? 300 },
    });
    return {
      messages: (rows ?? []).map(messageRow),
      next_cursor: null,
      peer: { online: false, last_seen_at: null, activity_visible: true },
      peer_read_at: null,
      peer_typing_at: null,
    };
  },
  'messages.send_message': async (args) => messageRow(await request('POST', '/messages', {
    body: {
      conversationId: args.conversation_id,
      body: args.body,
      clientMessageId: args.client_message_id,
      replyTo: args.reply_to_message_id ? { messageId: args.reply_to_message_id } : undefined,
    },
  })),
  'messages.start_conversation': async (args) => {
    const created = await request('POST', '/conversations', { body: { memberIds: [args.peer_profile_id] } });
    return String(created?.id ?? '');
  },
  'messages.mark_read': async (args) => request('POST', `/conversations/${encodeURIComponent(str(args.conversation_id))}/read`),
  'messages.set_typing': async (args) => {
    if (!args.typing) return { typing: false };
    return request('POST', `/conversations/${encodeURIComponent(str(args.conversation_id))}/typing`);
  },
  'messages.delete_message_for_me': async (args) => request('POST', `/messages/${encodeURIComponent(str(args.message_id))}/hide`),
  'messages.unsend_message': async (args) => request('POST', `/messages/${encodeURIComponent(str(args.message_id))}/unsend`),
  'messages.edit_message': async (args) => messageRow(await request('PATCH', `/messages/${encodeURIComponent(str(args.message_id))}`, {
    body: { body: args.body },
  })),
  'messages.toggle_reaction': async (args) => {
    const result = await request('POST', `/messages/${encodeURIComponent(str(args.message_id))}/reactions`, {
      body: { emoji: args.emoji },
    });
    return (result?.reactions ?? []).map((reaction: any) => ({
      emoji: String(reaction.emoji ?? ''),
      count: Number(reaction.count ?? 1),
      mine: Boolean(reaction.mine),
    }));
  },
  'messages.heartbeat': async () => ({ ok: true }),
  'messages.set_activity_status': async (args) => request('PATCH', '/users/me', { body: { showActivityStatus: Boolean(args.visible) } }),
  'messages.share_recipients': async (args) => {
    const rows = await request('GET', '/search/users', { query: { q: args.q ?? '', limit: 20 } });
    return (rows ?? []).map((row: any) => {
      const person = row.user ?? row;
      return { ...authorOf(person), relationship: row.relationship ?? 'following' };
    });
  },

  // ---- Calls (web-only WebRTC signaling) ----
  'calls.queries.getActiveCall': async () => {
    const row = await request('GET', '/calls/active');
    return row ? callViewRow(row) : null;
  },
  'calls.queries.getUnprocessedSignals': async (args) => {
    if (!args.callId) return [];
    const rows = await request('GET', `/calls/${encodeURIComponent(str(args.callId))}/signals`, {
      query: { sessionId: args.sessionId },
    });
    return (rows ?? []).map((row: any) => ({
      _id: String(row.id ?? row._id ?? ''),
      type: row.type,
      payload: row.payload,
      senderId: row.senderId ?? null,
      createdAt: Number(row.createdAt ?? 0),
    }));
  },
  'calls.mutations.startCall': async (args) => {
    const conversation = await request('GET', `/conversations/${encodeURIComponent(str(args.conversationId))}`);
    const peerId = conversation?.members?.[0]?.id;
    if (!peerId) {
      throw new BackendError('Could not find the other person in this conversation.', 'NOT_FOUND', 404);
    }
    const call = await request('POST', '/calls', {
      body: { calleeId: String(peerId), type: args.callType, offer: args.offer },
    });
    const callId = String(call?.id ?? '');
    return { callId, sessionId: callId };
  },
  'calls.mutations.acceptCall': async (args) => request('POST', `/calls/${encodeURIComponent(str(args.callId))}/accept`, {
    body: { answer: args.answer },
  }),
  'calls.mutations.rejectCall': async (args) => request('POST', `/calls/${encodeURIComponent(str(args.callId))}/reject`),
  'calls.mutations.cancelCall': async (args) => request('POST', `/calls/${encodeURIComponent(str(args.callId))}/cancel`),
  'calls.mutations.endCall': async (args) => request('POST', `/calls/${encodeURIComponent(str(args.callId))}/hangup`, {
    body: { endReason: args.endReason },
  }),
  'calls.mutations.sendIceCandidate': async (args) => request('POST', `/calls/${encodeURIComponent(str(args.callId))}/signal`, {
    body: { type: 'ice-candidate', payload: args.candidate },
  }),
  'calls.mutations.heartbeat': async (args) => request('POST', `/calls/${encodeURIComponent(str(args.callId))}/heartbeat`, {
    body: { sessionId: args.sessionId },
  }),
  'calls.mutations.acknowledgeSignals': async (args) => request('POST', `/calls/${encodeURIComponent(str(args.callId))}/signals/ack`, {
    body: { signalIds: args.signalIds ?? [] },
  }),

  // ---- Moderation ----
  'moderation.get_block_state': async (args) => {
    const rows = await request('GET', '/blocks');
    return (rows ?? []).some((row: any) => String(row.blockedId ?? row.blocked_id) === str(args.user_id)) ? 'blocked' : 'none';
  },
  'moderation.block_user': async (args) => request('POST', `/users/${encodeURIComponent(str(args.user_id))}/block`),
  'moderation.unblock_user': async (args) => request('DELETE', `/users/${encodeURIComponent(str(args.user_id))}/block`),
  'moderation.report_user': async (args) => {
    const created = await request('POST', `/users/${encodeURIComponent(str(args.target_id))}/report`, {
      body: { kind: args.kind ?? 'user', category: args.category ?? 'other', details: args.details ?? '' },
    });
    return String(created?.id ?? '');
  },
  'moderation.get_my_blocked_users': async () => {
    const rows = await request('GET', '/blocks');
    return (rows ?? []).map((row: any) => ({
      user_id: String(row.blockedId ?? row.blocked_id),
      display_name: row.blockedUser?.displayName ?? '',
      username: row.blockedUser?.username ?? '',
      avatar_url: row.blockedUser?.avatarUrl ?? null,
      created_at: iso(row.createdAt),
    }));
  },

  // ---- Lifecycle ----
  'lifecycle.request_my_account_deletion': async (args) => request('POST', '/users/me/deletion-request', { body: { reason: args.reason ?? '' } }),
  'lifecycle.cancel_my_account_deletion': async () => request('DELETE', '/users/me/deletion-request'),
  'lifecycle.get_my_deletion_request': async () => request('GET', '/users/me/deletion-request'),
  'lifecycle.deactivate_my_account': async () => request('POST', '/users/me/deactivate'),
  'lifecycle.reactivate_my_account': async () => request('POST', '/users/me/reactivate'),
  'lifecycle.get_my_notices': async () => [],
  'lifecycle.mark_my_notice_read': async () => ({ ok: true }),

  // ---- Support ----
  'support.myTickets': async () => {
    const rows = await request('GET', '/support/tickets');
    return (rows ?? []).map((row: any) => ({
      id: String(row.id),
      subject: row.subject ?? '',
      status: row.status ?? 'open',
      category: row.category ?? 'general',
      created_at: iso(row.createdAt),
      updated_at: iso(row.updatedAt),
    }));
  },
  'support.myStats': async () => {
    const rows = await request('GET', '/support/tickets');
    const list = rows ?? [];
    return {
      total: list.length,
      open: list.filter((row: any) => row.status !== 'closed' && row.status !== 'resolved').length,
      resolved: list.filter((row: any) => row.status === 'resolved').length,
      closed: list.filter((row: any) => row.status === 'closed').length,
    };
  },
  'support.createTicket': async (args) => {
    const created = await request('POST', '/support/tickets', { body: args });
    return String(created?.id ?? '');
  },
  'support.ticketDetail': async (args) => request('GET', `/support/tickets/${encodeURIComponent(str(args.ticketId))}`),
  'support.addReply': async (args) => request('POST', `/support/tickets/${encodeURIComponent(str(args.ticketId))}/messages`, {
    body: { body: args.body },
  }),
  'support.setStatus': async (args) => request('PATCH', `/support/tickets/${encodeURIComponent(str(args.ticketId))}`, {
    body: { status: args.status },
  }),
  'support.addAttachment': async (args) => request('POST', `/support/tickets/${encodeURIComponent(str(args.ticketId))}/attachments`, {
    body: { storageId: args.storageId ?? args.key },
  }),
  'support.articles': async () => {
    const rows = await request('GET', '/support/articles');
    return rows ?? [];
  },

  // ---- Push tokens (best effort) ----
  'pushTokens.registerPushToken': async () => ({ ok: true }),
  'pushTokens.removePushToken': async () => ({ ok: true }),
};

async function callByName(name: string, args?: unknown): Promise<any> {
  const values = (args ?? {}) as Record<string, any>;

  const handler = HANDLERS[name];
  if (!handler) {
    throw new BackendError(
      `This feature is not connected to the backend yet (${name}).`,
      'NOT_MIGRATED',
    );
  }
  return handler(values);
}

// ============================================
// IMPERATIVE CLIENT
// ============================================

export type BackendClient = {
  query: (fn: FunctionRef, args?: unknown) => Promise<any>;
  mutation: (fn: FunctionRef, args?: unknown) => Promise<any>;
  action: (fn: FunctionRef, args?: unknown) => Promise<any>;
  watchQuery: (fn: FunctionRef, args?: unknown) => {
    onUpdate: (callback: () => void) => () => void;
    localQueryResult: () => any;
    unsubscribe: () => void;
  };
};

function makeWatcher(fn: FunctionRef, args?: unknown) {
  let result: unknown = undefined;
  let stopped = false;
  const callbacks = new Set<() => void>();

  const run = async () => {
    try {
      result = await callByName(fn.__name, args);
    } catch (error) {
      result = undefined;
      console.warn(`[backend] ${fn.__name}: ${(error as Error).message}`);
    }
    for (const callback of callbacks) callback();
  };

  void run();
  const timer = setInterval(() => {
    if (!stopped) void run();
  }, 15_000);

  const unsubscribe = () => {
    stopped = true;
    clearInterval(timer);
    callbacks.clear();
  };

  return {
    onUpdate: (callback: () => void) => {
      callbacks.add(callback);
      if (result !== undefined) callback();
      return unsubscribe;
    },
    localQueryResult: () => result,
    unsubscribe,
  };
}

export const backend: BackendClient | null = API_BASE
  ? {
      query: (fn, args) => callByName(fn.__name, args),
      mutation: (fn, args) => callByName(fn.__name, args),
      action: (fn, args) => callByName(fn.__name, args),
      watchQuery: (fn, args) => makeWatcher(fn, args),
    }
  : null;

export function requireBackend(client: BackendClient | null): BackendClient {
  if (!client) throw new BackendError('Set EXPO_PUBLIC_API_URL in .env to use this feature.', 'NO_BACKEND');
  return client;
}

// ============================================
// REACT HOOKS
// ============================================

/** Reads one backend endpoint once per argument change. */
export function useQuery(fn: FunctionRef, args?: unknown): any {
  const skip = args === 'skip';
  const key = useMemo(() => (skip ? 'skip' : JSON.stringify(args ?? {})), [skip, args]);
  const [state, setState] = useState<{ key: string; value: unknown } | null>(null);
  const name = fn?.__name ?? '';

  useEffect(() => {
    if (skip) return;
    let active = true;
    void callByName(name, args)
      .then((value) => {
        if (active) setState({ key, value });
      })
      .catch((error: Error) => {
        if (active) {
          console.warn(`[backend] ${name}: ${error.message}`);
          setState({ key, value: undefined });
        }
      });
    return () => {
      active = false;
    };
    // `key` already encodes the arguments.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name, key, skip]);

  if (skip) return undefined;
  return state && state.key === key ? state.value : undefined;
}

/** Returns an async caller for one backend endpoint. */
export function useMutation(fn: FunctionRef) {
  const name = fn?.__name ?? '';
  return useCallback((args?: unknown) => callByName(name, args), [name]);
}

export const useAction = useMutation;

/** Small helper for screens that need the raw client. */
export function useBackend(): BackendClient | null {
  return backend;
}

// ============================================
// AGE / PRIVACY HELPERS (moved from convex.ts)
// ============================================

export function isTeen(dateOfBirth: string, now = new Date()): boolean {
  const birthDate = new Date(`${dateOfBirth}T00:00:00`);
  if (Number.isNaN(birthDate.getTime()) || birthDate > now) return true;

  let age = now.getFullYear() - birthDate.getFullYear();
  const monthDifference = now.getMonth() - birthDate.getMonth();
  if (monthDifference < 0 || (monthDifference === 0 && now.getDate() < birthDate.getDate())) age -= 1;
  return age < 18;
}

export function canViewSensitiveContent(dateOfBirth: string, sensitiveContentReviewed: boolean): boolean {
  return !isTeen(dateOfBirth) && sensitiveContentReviewed;
}
