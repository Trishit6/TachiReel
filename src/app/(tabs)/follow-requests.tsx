import { privatePageMetadata } from '../../lib/seo';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { router } from 'expo-router';
import Feather from '@expo/vector-icons/Feather';
import { SemanticHeading } from '../../components/SemanticHeading';
import {
  Avatar,
  ClayButton,
  ClayCard,
  EmptyState,
  ErrorState,
  LoadingState,
  PageHeader,
  useToast,
} from '../../components/ui';
import { isDemoMode } from '../../lib/demo-data';
import { backend } from '../../lib/convex';
import {
  fetchFollowers,
  fetchFollowRequests,
  removeFollower,
  respondToFollowRequest,
  type Follower,
  type FollowRequest,
} from '../../lib/posts';
import { profileHref, ROUTES } from '../../lib/routes';
import { useSession } from '../../lib/session';
import { useTheme } from '../../theme/theme';

type Tab = 'requests' | 'followers';

export default function FollowRequestsScreen() {
  const { colors, radii, type } = useTheme();
  const { userId, loading: sessionLoading } = useSession();
  const { show } = useToast();
  const [tab, setTab] = useState<Tab>('requests');
  const [requests, setRequests] = useState<FollowRequest[]>([]);
  const [followers, setFollowers] = useState<Follower[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (isDemoMode) {
      setRequests([]);
      setFollowers([]);
      setError(null);
      return;
    }
    if (!backend) throw new Error('Connect your backend project to manage follow requests.');
    if (!userId) throw new Error('Log in to manage follow requests.');
    const [requestRows, followerRows] = await Promise.all([
      fetchFollowRequests(backend),
      fetchFollowers(backend),
    ]);
    setRequests(requestRows);
    setFollowers(followerRows);
    setError(null);
  }, [userId]);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      void load()
        .catch((loadError) => {
          if (active) setError(loadError instanceof Error ? loadError.message : 'Could not load follow requests.');
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    });
    return () => {
      active = false;
    };
  }, [load]);

  const respond = async (request: FollowRequest, accept: boolean) => {
    if (!backend || isDemoMode) return;
    setBusyId(request.follower_id);
    try {
      await respondToFollowRequest(backend, request.follower_id, accept);
      show(accept ? `You accepted @${request.username}.` : `You declined @${request.username}.`, 'success');
      await load();
    } catch (respondError) {
      show(respondError instanceof Error ? respondError.message : 'Could not update that request.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const remove = async (follower: Follower) => {
    if (!backend || isDemoMode) return;
    setBusyId(follower.follower_id);
    try {
      await removeFollower(backend, follower.follower_id);
      setFollowers((current) => current.filter((item) => item.follower_id !== follower.follower_id));
      show(`Removed @${follower.username} from your followers.`, 'success');
    } catch (removeError) {
      show(removeError instanceof Error ? removeError.message : 'Could not remove that follower.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  if (sessionLoading) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.background, justifyContent: 'center' }}>
        <LoadingState label="Opening your circleâ€¦" />
      </View>
    );
  }

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.background }}
      contentContainerStyle={{ width: '100%', maxWidth: 820, alignSelf: 'center', paddingHorizontal: 20, paddingTop: 24, paddingBottom: 90, gap: 18 }}
      showsVerticalScrollIndicator={false}
    >
      <SemanticHeading visuallyHidden>Follow requests</SemanticHeading>
      <PageHeader
        eyebrow="Your circle, your call"
        title="Follow requests."
        subtitle="Approve who can see your private moments, and keep your follower list tidy."
        actions={<ClayButton label="Back to profile" variant="ghost" size="sm" icon="arrow-left" onPress={() => router.push(ROUTES.profile)} />}
      />

      <View style={{ flexDirection: 'row', gap: 6, padding: 4, borderRadius: radii.control, backgroundColor: colors.backgroundAlt, alignSelf: 'flex-start' }}>
        {([
          { key: 'requests' as const, label: 'Requests', count: requests.length },
          { key: 'followers' as const, label: 'Followers', count: followers.length },
        ]).map((item) => {
          const active = tab === item.key;
          return (
            <Pressable
              key={item.key}
              onPress={() => setTab(item.key)}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              style={({ pressed }) => ({
                minHeight: 38,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 7,
                paddingHorizontal: 14,
                borderRadius: radii.control,
                backgroundColor: active ? colors.surfaceRaised : pressed ? colors.surface : 'transparent',
              })}
            >
              <Text style={[type.smallMedium, { color: active ? colors.ink : colors.muted }]}>{item.label}</Text>
              <View style={{ minWidth: 18, height: 18, paddingHorizontal: 5, borderRadius: 9, backgroundColor: active ? colors.accent : colors.surfaceDeep, alignItems: 'center', justifyContent: 'center' }}>
                <Text style={[type.tiny, { color: active ? colors.accentContrast : colors.muted, fontSize: 9 }]}>{item.count}</Text>
              </View>
            </Pressable>
          );
        })}
      </View>

      {loading ? (
        <ClayCard style={{ padding: 16 }}><LoadingState label="Loading your circleâ€¦" /></ClayCard>
      ) : error ? (
        <ClayCard>
          <ErrorState
            message={error}
            onRetry={() => {
              setLoading(true);
              void load().catch((loadError) => setError(loadError instanceof Error ? loadError.message : 'Could not load follow requests.')).finally(() => setLoading(false));
            }}
          />
        </ClayCard>
      ) : isDemoMode ? (
        <ClayCard style={{ padding: 8 }}>
          <EmptyState
            icon="lock"
            title="Preview mode has no follow requests."
            description="Connect backend and sign in to review real requests, accept followers, and manage your circle."
          />
        </ClayCard>
      ) : tab === 'requests' ? (
        requests.length === 0 ? (
          <ClayCard style={{ padding: 8 }}>
            <EmptyState icon="user-check" title="No pending requests." description="When someone asks to follow your private account, it will wait here." />
          </ClayCard>
        ) : (
          <View style={{ gap: 10 }}>
            {requests.map((request) => (
              <ClayCard key={request.follower_id} style={{ padding: 14 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 11, flexWrap: 'wrap' }}>
                  <Pressable
                    onPress={() => router.push(profileHref(request.username))}
                    accessibilityLabel={`Open ${request.display_name}'s profile`}
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 11, flex: 1, minWidth: 180 }}
                  >
                    <Avatar uri={request.avatar_url} name={request.display_name} size={44} />
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text numberOfLines={1} style={[type.smallMedium, { color: colors.ink }]}>{request.display_name}</Text>
                      <Text numberOfLines={1} style={[type.tiny, { color: colors.muted }]}>@{request.username} wants to follow you</Text>
                    </View>
                  </Pressable>
                  <View style={{ flexDirection: 'row', gap: 7 }}>
                    <ClayButton
                      label={busyId === request.follower_id ? 'Workingâ€¦' : 'Accept'}
                      size="sm"
                      icon="check"
                      loading={busyId === request.follower_id}
                      onPress={() => void respond(request, true)}
                    />
                    <ClayButton
                      label="Decline"
                      size="sm"
                      variant="secondary"
                      icon="x"
                      onPress={() => void respond(request, false)}
                    />
                  </View>
                </View>
              </ClayCard>
            ))}
          </View>
        )
      ) : followers.length === 0 ? (
        <ClayCard style={{ padding: 8 }}>
          <EmptyState icon="users" title="No followers yet." description="Accepted requests and public follows will show up here." />
        </ClayCard>
      ) : (
        <View style={{ gap: 10 }}>
          {followers.map((follower) => (
            <ClayCard key={follower.follower_id} style={{ padding: 14 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 11, flexWrap: 'wrap' }}>
                <Pressable
                  onPress={() => router.push(profileHref(follower.username))}
                  accessibilityLabel={`Open ${follower.display_name}'s profile`}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 11, flex: 1, minWidth: 180 }}
                >
                  <Avatar uri={follower.avatar_url} name={follower.display_name} size={44} />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text numberOfLines={1} style={[type.smallMedium, { color: colors.ink }]}>{follower.display_name}</Text>
                    <Text numberOfLines={1} style={[type.tiny, { color: colors.muted }]}>@{follower.username}</Text>
                  </View>
                </Pressable>
                <ClayButton
                  label={busyId === follower.follower_id ? 'Removingâ€¦' : 'Remove'}
                  size="sm"
                  variant="ghost"
                  icon="user-minus"
                  loading={busyId === follower.follower_id}
                  onPress={() => void remove(follower)}
                />
              </View>
            </ClayCard>
          ))}
        </View>
      )}

      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, paddingHorizontal: 4 }}>
        <Feather name="shield" size={12} color={colors.mutedLight} />
        <Text style={[type.tiny, { color: colors.mutedLight, fontSize: 9, flex: 1 }]}>
          Private accounts keep posts, Reelyx videos and media locked until you approve a follower. This is enforced by PostgreSQL, not just the screen.
        </Text>
      </View>
    </ScrollView>
  );
}

export function generateMetadata() {
  return privatePageMetadata({
    title: 'Follow requests',
    description: 'Manage follow requests and followers on TachiReel.',
    path: '/follow-requests',
  });
}
