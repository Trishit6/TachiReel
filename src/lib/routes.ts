import type { Href } from 'expo-router';

/**
 * Canonical in-app destinations. Keep hardcoded paths out of screens so a
 * route change only has to happen here.
 */
export const ROUTES = {
  home: '/(tabs)/home',
  discover: '/(tabs)/discover',
  reelyx: '/(tabs)/reelyx',
  create: '/(tabs)/create',
  inbox: '/(tabs)/inbox',
  notifications: '/(tabs)/notifications',
  profile: '/(tabs)/profile',
  editProfile: '/(tabs)/edit-profile',
  settings: '/(tabs)/settings',
  support: '/(tabs)/support',
  creatorStudio: '/(tabs)/creator-studio',
  call: '/(tabs)/call',
  followRequests: '/follow-requests',
  auth: '/auth',
  admin: '/admin',
} as const satisfies Record<string, Href> as Record<string, Href>;

export function profileHref(username: string): Href {
  return { pathname: '/(tabs)/user/[username]', params: { username } };
}

export function editProfileHref(pickAvatar = false): Href {
  return pickAvatar
    ? ({ pathname: ROUTES.editProfile, params: { pickAvatar: '1' } } as Href)
    : ROUTES.editProfile;
}

export function followersHref(profileId: string, username?: string): Href {
  return username
    ? { pathname: '/(tabs)/user/[username]/followers', params: { username, profileId } }
    : { pathname: '/(tabs)/user/[username]/followers', params: { username: profileId, profileId } };
}

export function followingHref(profileId: string, username?: string): Href {
  return username
    ? { pathname: '/(tabs)/user/[username]/following', params: { username, profileId } }
    : { pathname: '/(tabs)/user/[username]/following', params: { username: profileId, profileId } };
}

export function postHref(postId: string): Href {
  return { pathname: '/(tabs)/post/[postId]', params: { postId } };
}

export function commentsHref(postId: string): Href {
  return { pathname: '/(tabs)/comments/[postId]', params: { postId } };
}

export function reelyxHref(id?: string | null): Href {
  return id ? { pathname: '/(tabs)/reelyx', params: { id } } : ROUTES.reelyx;
}

/** One-to-one conversation route, used by Inbox and notification taps. */
export function chatHref(conversationId: string): Href {
  return { pathname: '/(tabs)/chat/[id]', params: { id: conversationId } };
}

/**
 * Demo media can be addressed as `demo/post-7`; the stored content id is
 * `demo-post-7`. Live UUIDs pass through unchanged.
 */
export function normalizeReelyxId(value: string | string[] | undefined): string | undefined {
  const id = Array.isArray(value) ? value[0] : value;
  if (!id) return undefined;
  return id.startsWith('demo/') ? `demo-${id.slice('demo/'.length)}` : id;
}

/** The public, human-readable form used in shared Reelyx links. */
export function publicReelyxId(id: string): string {
  // `demo-post-7` is shared as `demo/post-7`; both normalize to the same id.
  return id.startsWith('demo-post-') ? id.replace('demo-post-', 'demo/post-') : id;
}

export function callHref(conversationId: string, type: 'audio' | 'video'): Href {
  return { pathname: '/(tabs)/call', params: { conversationId, type } } as Href;
}
