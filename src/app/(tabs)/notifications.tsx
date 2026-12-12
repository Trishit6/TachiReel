import { privatePageMetadata } from '../../lib/seo';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useQuery } from 'convex/react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { router } from 'expo-router';
import Feather from '@expo/vector-icons/Feather';
import { Avatar, Badge, ClayButton, ClayCard, Chip, EmptyState, ErrorState, LoadingState, PageHeader } from '../../components/ui';
import { DEMO_NOTIFICATIONS, isDemoMode, type DemoNotification } from '../../lib/demo-data';
import { formatRelativeTime } from '../../lib/format';
import { useSession } from '../../lib/session';
import type { Id } from '../../../convex/_generated/dataModel';
import { api, backend } from '../../lib/convex';
import { fetchMyNotices, markNoticeRead } from '../../lib/lifecycle';
import { useToast } from '../../components/ui';
import { ROUTES } from '../../lib/routes';
import { useTheme } from '../../theme/theme';

type Category = 'All' | 'Likes' | 'Comments' | 'Followers' | 'Announcements' | 'Mentions';
type NotificationType = 'like' | 'comment' | 'follow' | 'follow_request' | 'follow_accepted' | 'follow_rejected' | 'shared_reel' | 'shared_post' | 'announcement';
type Notification = {
  id: string;
  type: NotificationType;
  /** Profile id of the actor, used to accept or decline a follow request. */
  actorId: string | null;
  actorName: string;
  actorUsername: string | null;
  actorAvatar: string | null;
  title: string | null;
  body: string | null;
  postId: string | null;
  postCaption: string | null;
  postMediaUrl?: string;
  createdAt: string;
  read: boolean;
};

type ServerNotification = {
  id: string;
  type: string;
  body: string | null;
  actor: {
    id: string;
    username: string | null;
    display_name: string | null;
    avatar_url: string | null;
  } | null;
  target_id: string | null;
  read: boolean;
  created_at: string;
};

const CATEGORIES: Category[] = ['All', 'Likes', 'Comments', 'Followers', 'Announcements', 'Mentions'];

function mapServerRows(rows: ServerNotification[]): Notification[] {
  return rows.map((row) => ({
    id: row.id,
    type: row.type as NotificationType,
    actorId: row.actor?.id ?? null,
    actorName: row.actor?.display_name ?? 'TachiReel',
    actorUsername: row.actor?.username ?? null,
    actorAvatar: row.actor?.avatar_url ?? null,
    title: null,
    body: row.body,
    postId: row.target_id,
    postCaption: null,
    createdAt: row.created_at,
    read: row.read,
  }));
}

export default function NotificationsScreen() {
  const { colors, type, radii } = useTheme();
  const { userId, isDemo } = useSession();
  const { show: showToast } = useToast();
  const [demoItems, setDemoItems] = useState<Notification[]>([]);
  const [noticeItems, setNoticeItems] = useState<Notification[]>([]);
  const [category, setCategory] = useState<Category>('All');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Accept/Decline only show for requests that are still pending. The row and
  // the request are removed together, so a handled request stays gone.
  const [pendingRequesters, setPendingRequesters] = useState<Set<string>>(new Set());
  const [requestsLoaded, setRequestsLoaded] = useState(false);
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  const [requestBusyId, setRequestBusyId] = useState<string | null>(null);
  const liveResult = useQuery(api.notifications.get_my_notifications, isDemoMode || !userId ? 'skip' : {});
  const liveItems = useMemo(() => mapServerRows(liveResult?.notifications ?? []), [liveResult]);
  const items = useMemo(
    () => isDemoMode ? demoItems : [...noticeItems, ...liveItems],
    [demoItems, liveItems, noticeItems],
  );

  const deleteNotification = useCallback(async (notificationId: string) => {
    if (isDemoMode) return;
    if (!backend) return;
    try {
      await backend.mutation(api.notifications.delete_notifications, {
        notification_ids: [notificationId as any],
      });
      showToast('Notification removed', 'success');
    } catch (err) {
      showToast('Could not remove notification', 'error');
    }
  }, [backend, showToast]);

  const load = useCallback(async () => {
    if (isDemoMode) {
      setDemoItems(DEMO_NOTIFICATIONS.map((item: DemoNotification) => ({
        id: item.id,
        type: item.type,
        actorId: null,
        actorName: item.actor.display_name,
        actorUsername: item.actor.username,
        actorAvatar: item.actor.avatar_url,
        title: null,
        body: item.post_caption ?? null,
        postId: null,
        postCaption: item.post_caption ?? null,
        createdAt: item.created_at,
        read: item.read,
      })));
      setError(null);
      return;
    }
    const client = backend;
    if (!client) throw new Error('Connect your Convex project to see notifications.');
    if (!userId) throw new Error('Log in to see notifications.');

    // Pending follow requests decide whether Accept/Decline are shown on a
    // follow_request notification.
    try {
      const requests = (await client.query(api.follows.myRequests, {})) as { follower_id: string }[];
      setPendingRequesters(new Set(requests.map((request) => String(request.follower_id))));
    } catch {
      setPendingRequesters(new Set());
    } finally {
      setRequestsLoaded(true);
    }

    // Account and moderation notices are delivered separately from activity
    // notifications. Missing lifecycle_v9 simply yields no notices.
    const notices = (await fetchMyNotices(client, 20, 0)).map((notice) => ({
        id: `notice:${notice.id}`,
        type: 'announcement' as const,
        actorId: null,
        actorName: 'TachiReel',
        actorUsername: null,
        actorAvatar: null,
        title: notice.title,
        body: notice.body,
        postId: null,
        postCaption: null,
        createdAt: notice.created_at,
        read: Boolean(notice.read_at),
      }));
    setNoticeItems(notices);
    setError(null);
  }, [userId]);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        await load();
      } catch (loadError) {
        if (active) setError(loadError instanceof Error ? loadError.message : 'Could not load notifications.');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [load]);

  const isUnread = (item: Notification) => {
    return !item.read;
  };

  const markOne = (item: Notification) => {
    if (item.read) return;
    if (isDemoMode) {
      setDemoItems((current) => current.map((currentItem) => currentItem.id === item.id ? { ...currentItem, read: true } : currentItem));
      return;
    }
    if (backend && item.id.startsWith('notice:')) {
      void markNoticeRead(backend, item.id.slice('notice:'.length)).catch((readError) => {
        setError(readError instanceof Error ? readError.message : 'Could not mark this notice as read.');
      });
      return;
    }
    if (backend) {
      void backend
        .mutation(api.notifications.mark_notifications_read, {
          notification_ids: [item.id as Id<'notifications'>],
        })
        .catch((readError) => setError(readError instanceof Error ? readError.message : 'Could not mark this notification as read.'));
    }
  };

  const markAll = () => {
    if (!isDemoMode && backend) {
      void Promise.all(items.filter((item) => item.id.startsWith('notice:') && !item.read)
        .map((item) => markNoticeRead(backend, item.id.slice('notice:'.length))))
        .catch((readError: unknown) => setError(readError instanceof Error ? readError.message : 'Could not mark notices as read.'));
    }
    if (isDemoMode) {
      setDemoItems((current) => current.map((item) => ({ ...item, read: true })));
    } else {
      setNoticeItems((current) => current.map((item) => ({ ...item, read: true })));
    }
    if (!isDemoMode && backend) {
      void backend
        .mutation(api.notifications.mark_notifications_read, {})
        .catch((readError) => setError(readError instanceof Error ? readError.message : 'Could not mark notifications as read.'));
    }
  };

  const respondToRequest = useCallback(async (item: Notification, accept: boolean) => {
    const actorId = item.actorId;
    if (!actorId || isDemoMode || !backend || requestBusyId) return;
    setRequestBusyId(actorId);
    // Optimistic: the row disappears at once and stays gone after refresh,
    // because the mutation removes the request and its notification.
    setDismissed((current) => new Set(current).add(item.id));
    setPendingRequesters((current) => {
      const next = new Set(current);
      next.delete(actorId);
      return next;
    });
    try {
      await backend.mutation(api.follows.respond, {
        followerId: actorId as Id<'users'>,
        accept,
      });
      showToast(accept ? 'Follow request accepted.' : 'Follow request declined.', 'success');
    } catch (respondError) {
      setDismissed((current) => {
        const next = new Set(current);
        next.delete(item.id);
        return next;
      });
      setPendingRequesters((current) => new Set(current).add(actorId));
      showToast(respondError instanceof Error ? respondError.message : 'Could not update that request.', 'error');
    } finally {
      setRequestBusyId(null);
    }
  }, [requestBusyId, showToast]);

  const visibleItems = useMemo(
    () => items
      .filter((item) => !dismissed.has(item.id))
      .filter((item) => {
        if (item.type !== 'follow_request') return true;
        if (!requestsLoaded) return true;
        const actorId = item.actorId;
        return Boolean(actorId && pendingRequesters.has(actorId));
      }),
    [dismissed, items, pendingRequesters, requestsLoaded],
  );

  const filtered = useMemo(() => {
    const map: Record<Exclude<Category, 'All' | 'Mentions' | 'Followers'>, Notification['type']> = {
      Likes: 'like',
      Comments: 'comment',
      Announcements: 'announcement',
    };
    if (category === 'All') return visibleItems;
    if (category === 'Mentions') return [];
    if (category === 'Followers') return visibleItems.filter((item) => item.type.startsWith('follow'));
    return visibleItems.filter((item) => item.type === map[category]);
  }, [category, visibleItems]);

  const unreadCount = visibleItems.filter(isUnread).length;

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.background }}
      contentContainerStyle={{ width: '100%', maxWidth: 880, alignSelf: 'center', paddingHorizontal: 20, paddingTop: 24, paddingBottom: 80, gap: 18 }}
      showsVerticalScrollIndicator={false}
    >
      <PageHeader
        eyebrow="A little attention"
        title="Notifications."
        subtitle="The kind things happening around your corner."
        actions={
          <>
            <Badge label={`${unreadCount} unread`} tone={unreadCount > 0 ? 'sage' : 'muted'} />
            <ClayButton label="Mark all read" size="sm" variant="secondary" icon="check-circle" disabled={unreadCount === 0} onPress={markAll} />
          </>
        }
      />

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
        {CATEGORIES.map((item) => <Chip key={item} label={item} active={category === item} onPress={() => setCategory(item)} />)}
      </ScrollView>

      {category === 'Mentions' ? (
        <ClayCard style={{ padding: 8 }}>
          <EmptyState
            icon="at-sign"
            title="Mentions are not switched on yet."
            description="Mentions need a mentions table and a notification pipeline. Likes, comments and follows are fully live."
          />
        </ClayCard>
      ) : loading || (!isDemoMode && Boolean(userId) && liveResult === undefined) ? (
        <LoadingState label="Gathering the good stuff…" />
      ) : error ? (
        <ClayCard><ErrorState message={error} onRetry={() => { setLoading(true); void load().finally(() => setLoading(false)); }} /></ClayCard>
      ) : filtered.length === 0 ? (
        <ClayCard style={{ padding: 8 }}>
          <EmptyState icon="bell" title="Nothing here yet." description={isDemo ? 'Sample notifications will show here once there is activity.' : 'Likes, comments and new followers will show up here.'} />
        </ClayCard>
      ) : (
        <View style={{ gap: 9 }}>
          {filtered.map((item) => {
            const unread = isUnread(item);
            const announcement = item.type === 'announcement';
            const icon = announcement
              ? 'bell'
              : item.type === 'like'
                ? 'heart'
                : item.type === 'comment'
                  ? 'message-circle'
                  : item.type === 'follow_request'
                    ? 'user-plus'
                    : item.type === 'follow_accepted'
                      ? 'user-check'
                      : item.type === 'follow_rejected'
                        ? 'user-x'
                        : 'user-plus';
            const tone = announcement ? '#C8341D' : item.type === 'like' ? colors.peach             : item.type === 'comment' ? colors.accent : colors.success;
            const toneBg = announcement ? colors.dangerSoft : item.type === 'like' ? colors.peachSoft : item.type === 'comment' ? colors.accentSoft : colors.mintSoft;
            const text =
              item.type === 'like'
                ? 'liked your moment.'
                : item.type === 'comment'
                  ? 'commented on your moment.'
                  : item.type === 'follow_request'
                    ? 'requested to follow you.'
                    : item.type === 'follow_accepted'
                      ? 'accepted your follow request.'
                      : item.type === 'shared_reel'
                        ? 'shared a post with you.'
                      : item.type === 'follow_rejected'
                        ? 'declined your follow request.'
                          : 'followed you.';
            const actorLabel = item.type.startsWith('follow') && item.actorUsername
              ? `@${item.actorUsername}`
              : item.actorName;
            return (
              <Pressable
                key={item.id}
                onPress={() => {
                  markOne(item);
                  if (announcement) return;
                  if (item.type === 'follow_request') router.push(ROUTES.followRequests);
                  else if (item.type === 'shared_reel' && item.postId) router.push({ pathname: '/(tabs)/reelyx', params: { id: item.postId } });
                  else if (item.type === 'shared_post' && item.postId) router.push({ pathname: '/(tabs)/post/[postId]', params: { postId: item.postId } });
                  else if (item.type.startsWith('follow') && item.actorUsername) router.push({ pathname: '/(tabs)/user/[username]', params: { username: item.actorUsername } });
                  else if (item.postId) router.push({ pathname: '/(tabs)/post/[postId]', params: { postId: item.postId } });
                }}
                accessibilityLabel={announcement ? item.title ?? 'Announcement' : `${item.actorName} ${text}`}
                style={({ pressed }) => ({
                  backgroundColor: unread ? colors.accentSoft : colors.surface,
                  borderRadius: radii.card,
                  borderWidth: 1,
                  borderColor: unread ? colors.accentSoft : colors.line,
                  padding: 13,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 11,
                  opacity: pressed && !announcement ? 0.9 : 1,
                })}
              >
                <View style={{ position: 'relative' }}>
                  {announcement ? (
                    <View style={{ width: 44, height: 44, borderRadius: radii.card, backgroundColor: toneBg, alignItems: 'center', justifyContent: 'center' }}>
                      <Feather name="bell" size={19} color={tone} />
                    </View>
                  ) : (
                    <>
                      <Avatar uri={item.actorAvatar} name={item.actorName} size={44} />
                      <View style={{ position: 'absolute', right: -3, bottom: -3, width: 21, height: 21, borderRadius: 8, backgroundColor: toneBg, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: unread ? colors.accentSoft : colors.surface }}>
                        <Feather name={icon} size={10} color={tone} />
                      </View>
                    </>
                  )}
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  {announcement ? (
                    <>
                      <Text style={[type.smallMedium, { color: colors.ink }]} numberOfLines={1}>{item.title ?? 'Announcement'}</Text>
                      <Text style={[type.small, { color: colors.inkSoft }]} numberOfLines={3}>{item.body ?? ''}</Text>
                    </>
                  ) : (
                    <Text style={[type.small, { color: colors.inkSoft }]}>
                      <Text style={[type.smallMedium, { color: colors.ink }]}>{actorLabel}</Text> {text}
                    </Text>
                  )}
                  {item.postCaption ? (
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 }}>
                      {item.postMediaUrl ? (
                        <View style={{ width: 24, height: 24, borderRadius: 7, overflow: 'hidden', backgroundColor: colors.surfaceDeep }}>
                          <Feather name="image" size={10} color={colors.muted} style={{ alignSelf: 'center', marginTop: 7 }} />
                        </View>
                      ) : null}
                      <Text numberOfLines={1} style={[type.small, { color: colors.muted, fontSize: 10, flex: 1 }]}>{item.postCaption}</Text>
                    </View>
                  ) : null}
                  <Text style={[type.small, { color: colors.mutedLight, fontSize: 9, marginTop: 4 }]}>{formatRelativeTime(item.createdAt)}</Text>
                </View>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  {item.type === 'follow_request' && item.actorId && pendingRequesters.has(item.actorId) ? (
                    <View style={{ flexDirection: 'row', gap: 6 }}>
                      <Pressable
                        onPress={(e) => {
                          e.stopPropagation();
                          e.preventDefault();
                          void respondToRequest(item, true);
                        }}
                        disabled={requestBusyId === item.actorId}
                        accessibilityRole="button"
                        accessibilityLabel={`Accept follow request from ${item.actorName}`}
                        style={({ pressed }) => ({
                          minHeight: 34,
                          justifyContent: 'center',
                          paddingHorizontal: 12,
                          borderRadius: 10,
                          backgroundColor: colors.success,
                          opacity: pressed || requestBusyId === item.actorId ? 0.7 : 1,
                        })}
                      >
                        <Text style={[type.smallMedium, { color: colors.accentContrast, fontSize: 11 }]}>Accept</Text>
                      </Pressable>
                      <Pressable
                        onPress={(e) => {
                          e.stopPropagation();
                          e.preventDefault();
                          void respondToRequest(item, false);
                        }}
                        disabled={requestBusyId === item.actorId}
                        accessibilityRole="button"
                        accessibilityLabel={`Decline follow request from ${item.actorName}`}
                        style={({ pressed }) => ({
                          minHeight: 34,
                          justifyContent: 'center',
                          paddingHorizontal: 12,
                          borderRadius: 10,
                          borderWidth: 1,
                          borderColor: colors.line,
                          backgroundColor: colors.surface,
                          opacity: pressed || requestBusyId === item.actorId ? 0.7 : 1,
                        })}
                      >
                        <Text style={[type.smallMedium, { color: colors.muted, fontSize: 11 }]}>Decline</Text>
                      </Pressable>
                    </View>
                  ) : unread ? (
                    <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: colors.accent }} />
                  ) : announcement ? null : (
                    <Feather name="chevron-right" size={15} color={colors.mutedLight} />
                  )}
                  {!announcement && !isDemoMode && (
                    <Pressable
                      onPress={(e) => {
                        e.stopPropagation();
                        e.preventDefault();
                        deleteNotification(item.id);
                      }}
                      accessibilityLabel="Delete notification"
                      style={{ padding: 6, borderRadius: 8 }}
                    >
                      <Feather name="trash-2" size={16} color={colors.muted} />
                    </Pressable>
                  )}
                </View>
              </Pressable>
            );
          })}
        </View>
      )}

      {isDemo ? <Text style={[type.small, { color: colors.mutedLight, fontSize: 9, textAlign: 'center' }]}>Preview notifications. Connect Convex for live activity.</Text> : null}
    </ScrollView>
  );
}

export function generateMetadata() {
  return privatePageMetadata({
    title: "Notifications",
    description: "Your TachiReel notifications.",
    path: "/notifications",
  });
}
