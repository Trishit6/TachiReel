import { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshControl, ScrollView, Text, View } from 'react-native';
import { router } from 'expo-router';
import Feather from '@expo/vector-icons/Feather';
import { ClayButton, ClayCard, EmptyState, ErrorState, LoadingState, Notice, PageHeader, PressableScale } from '../../components/ui';
import { useSession } from '../../lib/session';
import { backend } from '../../lib/convex';
import { deleteMyPost, fetchCreatorStats, fetchMyCreatorPosts, updateMyPost, type CreatorPost, type CreatorStats } from '../../lib/creator';
import { formatRelativeTime } from '../../lib/format';
import { useTheme } from '../../theme/theme';

function Stat({ label, value, note }: { label: string; value: number | null; note?: string }) {
  const { colors, type } = useTheme();
  return (
    <ClayCard style={{ padding: 14, flex: 1, minWidth: 140 }}>
      <Text style={[type.tiny, { color: colors.muted, textTransform: 'uppercase', letterSpacing: 0.8 }]}>{label}</Text>
      <Text style={[type.h2, { color: colors.ink, marginTop: 6 }]}>{value == null ? 'Unavailable' : value.toLocaleString()}</Text>
      {note ? <Text style={[type.small, { color: colors.mutedLight, marginTop: 4, fontSize: 10 }]}>{note}</Text> : null}
    </ClayCard>
  );
}

export default function CreatorStudioScreen() {
  const { colors, type } = useTheme();
  const { userId, profile, isDemo } = useSession();
  const [stats, setStats] = useState<CreatorStats | null>(null);
  const [posts, setPosts] = useState<CreatorPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (isDemo || !backend || !userId) {
      setStats(null);
      setPosts([]);
      setError(null);
      setLoading(false);
      setRefreshing(false);
      return;
    }
    try {
      const [s, p] = await Promise.all([fetchCreatorStats(backend, userId), fetchMyCreatorPosts(backend, userId)]);
      setStats(s);
      setPosts(p);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load Creator Studio.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [isDemo, userId]);

  useEffect(() => {
    let active = true;
    void (async () => { if (active) await load(); })();
    return () => { active = false; };
  }, [load]);

  const published = useMemo(() => posts.filter((p) => p.publish_status === 'published'), [posts]);
  const drafts = useMemo(() => posts.filter((p) => p.publish_status === 'draft' || p.publish_status === 'scheduled' || p.publish_status === 'failed'), [posts]);

  const onDelete = async (post: CreatorPost) => {
    if (!backend) return;
    setBusyId(post.id);
    try {
      await deleteMyPost(backend, post.id);
      setPosts((current) => current.filter((p) => p.id !== post.id));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not delete content.');
    } finally {
      setBusyId(null);
    }
  };

  const onTogglePin = async (post: CreatorPost) => {
    if (!backend) return;
    setBusyId(post.id);
    try {
      const nextPinned = !(post as CreatorPost & { is_pinned?: boolean }).is_pinned;
      await updateMyPost(backend, post.id, { publish_status: post.publish_status } as never); // no-op safe update fallback avoided
      // Use direct update; if column missing server will reject and we show message.
      const { error: pinError } = await backend.from('posts').update({ is_pinned: nextPinned, pinned_at: nextPinned ? new Date().toISOString() : null }).eq('id', post.id).eq('author_id', userId);
      if (pinError) throw pinError;
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not update pin. The pin feature requires the latest database migration.');
    } finally {
      setBusyId(null);
    }
  };

  if (!profile && !isDemo) {
    return <View style={{ flex: 1, backgroundColor: colors.background, justifyContent: 'center', padding: 20 }}><EmptyState icon="bar-chart-2" title="Sign in to use Creator Studio" description="Creator Studio shows your real account metrics and content." action={<ClayButton label="Sign in" onPress={() => router.push('/auth')} />} /></View>;
  }

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.background }}
      contentContainerStyle={{ width: '100%', maxWidth: 1100, alignSelf: 'center', padding: 20, paddingBottom: 80, gap: 16 }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void load(); }} tintColor={colors.accent} />}
      showsVerticalScrollIndicator={false}
    >
      <PageHeader
        eyebrow="Creator Studio"
        title="Your real performance"
        subtitle="Metrics and content are loaded from your account data. Unavailable metrics are labeled clearly."
        actions={<ClayButton label="Create" icon="plus" onPress={() => router.push('/(tabs)/create')} />}
      />

      {isDemo || !backend ? <Notice tone="info" text="Creator Studio needs a connected backend account. Preview mode does not fabricate creator analytics." /> : null}
      {error ? <ErrorState message={error} onRetry={() => void load()} /> : null}
      {loading ? <LoadingState label="Loading your creator dataâ€¦" /> : null}

      {stats ? (
        <>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
            <Stat label="Followers" value={stats.followers} />
            <Stat label="Following" value={stats.following} />
            <Stat label="Posts" value={stats.posts} />
            <Stat label="Reelyx" value={stats.reelyx} />
            <Stat label="Likes" value={stats.likes} note="Across your content" />
            <Stat label="Comments" value={stats.comments} note="Across your content" />
            <Stat label="Views" value={stats.views} note={stats.views == null ? undefined : 'Tracked view rows (see note)'} />
          </View>
          {stats.unavailable.length > 0 ? <Notice tone="warning" text={`Unavailable/limited metrics: ${stats.unavailable.join(' ')}`} /> : null}
        </>
      ) : null}

      <ClayCard style={{ padding: 18, gap: 12 }}>
        <Text style={[type.h3, { color: colors.ink }]}>Published content</Text>
        {published.length === 0 ? <EmptyState icon="image" title="No published content yet" description="When you publish posts or Reelyx videos, theyâ€™ll appear here with real counts." /> : (
          <View style={{ gap: 10 }}>
            {published.map((post) => (
              <View key={post.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.line }}>
                <View style={{ width: 38, height: 38, borderRadius: 12, backgroundColor: colors.accentSoft, alignItems: 'center', justifyContent: 'center' }}>
                  <Feather name={post.media_type === 'video' ? 'film' : 'image'} size={16} color={colors.accent} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[type.body, { color: colors.ink }]} numberOfLines={1}>{post.caption || 'Untitled post'}</Text>
                  <Text style={[type.small, { color: colors.muted, fontSize: 10 }]}>{post.media_type} Â· {post.visibility} Â· {formatRelativeTime(post.created_at)} Â· {post.like_count} likes Â· {post.comment_count} comments{post.view_count == null ? '' : ` Â· ${post.view_count} views`}</Text>
                </View>
                <PressableScale onPress={() => void onTogglePin(post)} disabled={busyId === post.id}><View style={{ paddingHorizontal: 10, paddingVertical: 8 }}><Feather name="bookmark" size={15} color={colors.muted} /></View></PressableScale>
                <PressableScale onPress={() => void onDelete(post)} disabled={busyId === post.id}><View style={{ paddingHorizontal: 10, paddingVertical: 8 }}><Feather name="trash-2" size={15} color={colors.danger} /></View></PressableScale>
              </View>
            ))}
          </View>
        )}
      </ClayCard>

      <ClayCard style={{ padding: 18, gap: 12 }}>
        <Text style={[type.h3, { color: colors.ink }]}>Drafts & scheduled</Text>
        {drafts.length === 0 ? <EmptyState icon="clock" title="No drafts or scheduled posts" description="Drafts and scheduled posts will appear here when your database has the creator migration applied and you save one." /> : (
          <View style={{ gap: 10 }}>
            {drafts.map((post) => (
              <View key={post.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.line }}>
                <View style={{ flex: 1 }}>
                  <Text style={[type.body, { color: colors.ink }]} numberOfLines={1}>{post.caption || 'Untitled draft'}</Text>
                  <Text style={[type.small, { color: colors.muted, fontSize: 10 }]}>{post.publish_status}{post.scheduled_for ? ` Â· ${new Date(post.scheduled_for).toLocaleString()}` : ''}</Text>
                </View>
                <PressableScale onPress={() => void onDelete(post)} disabled={busyId === post.id}><View style={{ paddingHorizontal: 10, paddingVertical: 8 }}><Feather name="trash-2" size={15} color={colors.danger} /></View></PressableScale>
              </View>
            ))}
          </View>
        )}
      </ClayCard>
    </ScrollView>
  );
}
