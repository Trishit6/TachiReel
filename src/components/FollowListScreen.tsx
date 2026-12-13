import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { SemanticHeading } from './SemanticHeading';
import { Avatar, Badge, ClayButton, ClayCard, EmptyState, ErrorState, PageHeader, Skeleton, SkeletonAvatar, type IconName } from './ui';
import { DEMO_PEOPLE, DEMO_PROFILE, isDemoMode } from '../lib/demo-data';
import {
  cancelFollowRequest,
  fetchProfileFollowers,
  fetchProfileFollowing,
  followUser,
  unfollowUser,
  type FollowListPerson,
  type FollowState,
} from '../lib/posts';
import { backend } from '../lib/backend';
import { profileHref } from '../lib/routes';
import { useSession } from '../lib/session';
import { useTheme } from '../theme/theme';

type Mode = 'followers' | 'following';
const PAGE = 30;

function demoRows(mode: Mode, profileId: string): FollowListPerson[] {
  const people = DEMO_PEOPLE.filter((p) => p.id !== profileId);
  return people.map((p, i) => ({
    user_id: p.id,
    display_name: p.display_name,
    username: p.username,
    avatar_url: p.avatar_url,
    bio: p.bio ?? null,
    profile_visibility: 'public',
    is_minor: false,
    followed_at: new Date(Date.now() - i * 3600_000).toISOString(),
    viewer_follow_state: (i % 3 === 0 ? 'following' : 'none') as FollowState,
    total_count: people.length,
  }));
}

export function FollowListScreen({ mode }: { mode: Mode }) {
  const { colors, type } = useTheme();
  const { userId } = useSession();
  const params = useLocalSearchParams<{ username?: string; profileId?: string }>();
  const username = typeof params.username === 'string' ? params.username : '';
  const profileId = typeof params.profileId === 'string' ? params.profileId : '';

  const [rows, setRows] = useState<FollowListPerson[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [total, setTotal] = useState<number | null>(null);

  const title = mode === 'followers' ? 'Followers' : 'Following';
  const subtitle = mode === 'followers'
    ? `People who follow @${username || 'this account'}.`
    : `Accounts @${username || 'this account'} follows.`;

  const load = useCallback(async (opts?: { reset?: boolean; offset?: number }) => {
    const offset = opts?.offset ?? 0;
    if (isDemoMode) {
      const next = demoRows(mode, profileId || DEMO_PROFILE.id);
      setRows(next);
      setTotal(next.length);
      setError(null);
      return;
    }
    if (!backend) throw new Error('Connect the TachiReel backend to view this list.');
    if (!userId) throw new Error('Log in to view this list.');
    if (!profileId) throw new Error('Missing profile.');
    const next = mode === 'followers'
      ? await fetchProfileFollowers(backend, profileId, { limit: PAGE, offset })
      : await fetchProfileFollowing(backend, profileId, { limit: PAGE, offset });
    setTotal((prev) => next[0]?.total_count ?? (offset === 0 ? 0 : prev ?? 0));
    setRows((current) => (offset === 0 || opts?.reset ? next : mergeRows(current, next)));
    setError(null);
  }, [mode, profileId, userId]);

  useEffect(() => {
    let active = true;
    const run = async () => {
      try {
        await load({ reset: true, offset: 0 });
      } catch (e) {
        if (active) setError(e instanceof Error ? e.message : 'Could not load this list.');
      } finally {
        if (active) setLoading(false);
      }
    };
    void run();
    return () => { active = false; };
  }, [load]);

  const onRefresh = async () => {
    setRefreshing(true);
    try {
      await load({ reset: true, offset: 0 });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not refresh this list.');
    } finally {
      setRefreshing(false);
    }
  };

  const hasMore = rows.length < (total ?? rows.length);

  const loadMore = async () => {
    if (loadingMore || loading || !hasMore) return;
    setLoadingMore(true);
    try {
      await load({ offset: rows.length });
    } catch (e) {
      setNotice(e instanceof Error ? e.message : 'Could not load more people.');
    } finally {
      setLoadingMore(false);
    }
  };

  const toggleFollow = async (person: FollowListPerson) => {
    if (!person.user_id || person.viewer_follow_state === 'self' || busyId) return;
    if (isDemoMode) {
      setRows((current) => current.map((row) => row.user_id !== person.user_id ? row : {
        ...row,
        viewer_follow_state: row.viewer_follow_state === 'following' ? 'none' : row.viewer_follow_state === 'requested' ? 'none' : row.profile_visibility === 'public' ? 'following' : 'requested',
      }));
      return;
    }
    if (!backend) return;
    const before = person.viewer_follow_state;
    const optimistic: FollowState = before === 'following' ? 'none' : before === 'requested' ? 'none' : 'requested';
    setBusyId(person.user_id);
    setRows((current) => current.map((row) => row.user_id === person.user_id ? { ...row, viewer_follow_state: optimistic } : row));
    try {
      let next: FollowState = 'none';
      if (before === 'following') {
        await unfollowUser(backend, person.user_id);
        next = 'none';
      } else if (before === 'requested') {
        await cancelFollowRequest(backend, person.user_id);
        next = 'none';
        setNotice('Follow request cancelled.');
      } else {
        const result = await followUser(backend, person.user_id);
        next = result === 'following' ? 'following' : 'requested';
        if (next === 'requested') setNotice('Follow request sent.');
      }
      setRows((current) => current.map((row) => row.user_id === person.user_id ? { ...row, viewer_follow_state: next } : row));
    } catch (e) {
      setRows((current) => current.map((row) => row.user_id === person.user_id ? { ...row, viewer_follow_state: before } : row));
      setNotice(e instanceof Error ? e.message : 'Could not update follow.');
    } finally {
      setBusyId(null);
    }
  };

  const headerCount = total ?? rows.length;

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.background }}
      contentContainerStyle={{ width: '100%', maxWidth: 860, alignSelf: 'center', paddingHorizontal: 20, paddingTop: 24, paddingBottom: 90, gap: 14 }}
      showsVerticalScrollIndicator={false}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void onRefresh()} tintColor={colors.accent} />}
      onMomentumScrollEnd={(e) => {
        const { layoutMeasurement, contentOffset, contentSize } = e.nativeEvent;
        if (layoutMeasurement.height + contentOffset.y >= contentSize.height - 320) void loadMore();
      }}
    >
      <SemanticHeading visuallyHidden>{title}</SemanticHeading>
      <PageHeader
        eyebrow={username ? `@${username}` : 'Profile'}
        title={`${title}.`}
        subtitle={subtitle}
        actions={<ClayButton label="Back" variant="ghost" size="sm" icon="arrow-left" onPress={() => router.back()} />}
      />

      {notice ? (
        <Pressable onPress={() => setNotice(null)} accessibilityLabel="Dismiss notice">
          <ClayCard style={{ padding: 12 }}><Text style={[type.small, { color: colors.inkSoft }]}>{notice}</Text></ClayCard>
        </Pressable>
      ) : null}

      {loading ? (
        <View style={{ gap: 10 }}>
          {Array.from({ length: 6 }).map((_, i) => (
            <ClayCard key={i} style={{ padding: 14, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <SkeletonAvatar size={46} />
              <View style={{ flex: 1, gap: 8 }}>
                <Skeleton width="45%" height={12} radius={6} />
                <Skeleton width="30%" height={9} radius={5} />
              </View>
              <Skeleton width={84} height={36} radius={18} />
            </ClayCard>
          ))}
        </View>
      ) : error ? (
        <ClayCard>
          <ErrorState message={error} onRetry={() => { setLoading(true); void load({ reset: true, offset: 0 }).catch((e) => setError(e instanceof Error ? e.message : 'Could not load this list.')).finally(() => setLoading(false)); }} />
        </ClayCard>
      ) : rows.length === 0 ? (
        <ClayCard style={{ padding: 8 }}>
          <EmptyState
            icon={mode === 'followers' ? 'users' : 'user-plus'}
            title={mode === 'followers' ? 'No followers yet.' : 'Not following anyone yet.'}
            description={mode === 'followers' ? 'When people follow this account, they will appear here.' : 'Accounts this profile follows will appear here.'}
          />
        </ClayCard>
      ) : (
        <View style={{ gap: 10 }}>
          <Text style={[type.tiny, { color: colors.muted, paddingHorizontal: 4 }]}>{headerCount.toLocaleString()} {headerCount === 1 ? (mode === 'followers' ? 'follower' : 'account') : (mode === 'followers' ? 'followers' : 'accounts')}</Text>
          {rows.map((person) => (
            <PersonRow key={person.user_id} person={person} busy={busyId === person.user_id} onOpen={() => router.push(profileHref(person.username))} onToggle={() => void toggleFollow(person)} />
          ))}
          {loadingMore ? (
            <View style={{ paddingVertical: 14, alignItems: 'center' }}><ActivityIndicator color={colors.accent} /></View>
          ) : hasMore ? (
            <ClayButton label="Load more" variant="secondary" onPress={() => void loadMore()} />
          ) : null}
        </View>
      )}
    </ScrollView>
  );
}

function mergeRows(current: FollowListPerson[], next: FollowListPerson[]): FollowListPerson[] {
  const seen = new Set(current.map((r) => r.user_id));
  const merged = [...current];
  for (const row of next) {
    if (seen.has(row.user_id)) continue;
    seen.add(row.user_id);
    merged.push(row);
  }
  return merged;
}

function PersonRow({ person, busy, onOpen, onToggle }: { person: FollowListPerson; busy: boolean; onOpen: () => void; onToggle: () => void }) {
  const { colors, type } = useTheme();
  const isSelf = person.viewer_follow_state === 'self';
  const isPrivate = person.profile_visibility !== 'public';
  const label = person.viewer_follow_state === 'following' ? 'Following' : person.viewer_follow_state === 'requested' ? 'Requested' : 'Follow';
  const icon: IconName = person.viewer_follow_state === 'following' ? 'user-check' : person.viewer_follow_state === 'requested' ? 'clock' : 'user-plus';
  const variant: 'primary' | 'secondary' = person.viewer_follow_state === 'none' ? 'primary' : 'secondary';

  return (
    <ClayCard style={{ padding: 14 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <Pressable onPress={onOpen} accessibilityRole="button" accessibilityLabel={`Open @${person.username}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, flex: 1, minWidth: 0 }}>
          <Avatar uri={person.avatar_url} name={person.display_name || person.username} size={48} />
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <Text numberOfLines={1} style={[type.smallMedium, { color: colors.ink, flexShrink: 1 }]}>{person.display_name}</Text>
              {isPrivate ? <Badge label="Private" tone="muted" /> : null}
            </View>
            <Text numberOfLines={1} style={[type.tiny, { color: colors.muted }]}>@{person.username}</Text>
            {person.bio ? <Text numberOfLines={1} style={[type.small, { color: colors.inkSoft, fontSize: 10, marginTop: 2 }]}>{person.bio}</Text> : null}
          </View>
        </Pressable>
        {!isSelf ? (
          <ClayButton label={busy ? '...' : label} size="sm" variant={variant} icon={icon} loading={busy} onPress={onToggle} />
        ) : (
          <Text style={[type.tiny, { color: colors.muted }]}>You</Text>
        )}
      </View>
    </ClayCard>
  );
}
