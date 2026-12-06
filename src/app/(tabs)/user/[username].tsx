import { privatePageMetadata } from '../../../lib/seo';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { SemanticHeading } from '../../../components/SemanticHeading';
import { ClayButton, ClayCard, ClayInput, Dialog, ErrorState, LoadingState } from '../../../components/ui';
import { ProfileView, type ProfilePerson } from '../../../components/ProfileView';
import { DEMO_CONVERSATIONS, DEMO_PEOPLE, DEMO_POSTS, DEMO_PROFILE, isDemoMode } from '../../../lib/demo-data';
import { cancelFollowRequest, fetchFeed, fetchFollowState, followUser, unfollowUser, type FeedPost, type FollowState } from '../../../lib/posts';
import { startConversation } from '../../../lib/messages';
import {
  blockUser,
  fetchBlockState,
  reportUser,
  unblockUser,
  REPORT_CATEGORIES,
  type BlockState,
  type ReportCategory,
} from '../../../lib/moderation';
import { profileLink, shareLink } from '../../../lib/share';
import { useSession } from '../../../lib/session';
import { neon } from '../../../lib/neon';
import { followersHref, followingHref, postHref, ROUTES } from '../../../lib/routes';
import { useTheme } from '../../../theme/theme';

export default function UserProfileScreen() {
  const { colors } = useTheme();
  const { username } = useLocalSearchParams<{ username?: string }>();
  const { userId } = useSession();
  const [profile, setProfile] = useState<ProfilePerson | null>(null);
  const [posts, setPosts] = useState<FeedPost[]>([]);
  const [stats, setStats] = useState({ posts: 0, followers: 0, following: 0 });
  const [followState, setFollowState] = useState<FollowState>('none');
  const [blockState, setBlockState] = useState<BlockState>('none');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [blockOpen, setBlockOpen] = useState(false);
  const [blocking, setBlocking] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState('');
  const [reportCategory, setReportCategory] = useState<ReportCategory>('harassment');
  const [reporting, setReporting] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);

  const handle = username ?? '';

  const load = useCallback(async () => {
    if (isDemoMode) {
      if (handle === DEMO_PROFILE.username) {
        router.replace(ROUTES.profile);
        return;
      }
      const person = DEMO_PEOPLE.find((item) => item.username === handle);
      if (!person) throw new Error('We could not find that profile.');
      setProfile({
        id: person.id,
        username: person.username,
        display_name: person.display_name,
        avatar_url: person.avatar_url,
        bio: person.bio ?? '',
        is_minor: false,
        profile_visibility: 'public',
      });
      setPosts(DEMO_POSTS.filter((post) => post.author.id === person.id).map((post) => ({
        id: post.id,
        caption: post.caption,
        media_type: post.media_type,
        media_key: post.id,
        thumbnail_key: null,
        topic: post.topic,
        created_at: post.created_at,
        author: post.author,
        like_count: post.like_count,
        comment_count: post.comment_count,
        media_url: post.media_url,
        poster_url: post.poster_url,
      })));
      setStats({ posts: 24, followers: 1240 + person.display_name.length * 37, following: 186 });
      setBlockState('none');
      setError(null);
      return;
    }

    const client = neon;
    if (!client) throw new Error('Connect your Neon project to view profiles.');
    if (!userId) throw new Error('Log in to view profiles.');

    const { data: row, error: profileError } = await client
      .from('profiles')
      .select('id, username, display_name, avatar_url, bio, is_minor, account_status, profile_visibility')
      .eq('username', handle)
      .maybeSingle();
    if (profileError) throw profileError;
    if (!row) throw new Error('This profile is private or does not exist.');

    const person = row as ProfilePerson;
    if (person.id === userId) {
      router.replace('/(tabs)/profile');
      return;
    }

    const [feed, followerCount, followingCount, state, blocked] = await Promise.all([
      fetchFeed(client, { userId, mode: 'For you', authorId: person.id, limit: 60 }),
      client.from('follows').select('follower_id', { count: 'exact', head: true }).eq('followed_id', person.id).eq('status', 'accepted'),
      client.from('follows').select('followed_id', { count: 'exact', head: true }).eq('follower_id', person.id).eq('status', 'accepted'),
      fetchFollowState(client, person.id),
      fetchBlockState(client, person.id),
    ]);
    setProfile(person);
    setPosts(blocked === 'none' ? feed : []);
    setStats({ posts: feed.length, followers: followerCount.count ?? 0, following: followingCount.count ?? 0 });
    setFollowState(state);
    setBlockState(blocked);
    setError(null);
  }, [handle, userId]);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        await load();
      } catch (loadError) {
        if (active) setError(loadError instanceof Error ? loadError.message : 'Could not load this profile.');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [load]);

  const toggleFollow = async () => {
    if (!profile) return;
    if (isDemoMode) {
      setFollowState((current) => (current === 'following' ? 'none' : 'following'));
      return;
    }
    if (!neon || !userId) return;
    try {
      if (followState === 'following') {
        await unfollowUser(neon, profile.id);
        setFollowState('none');
        setStats((current) => ({ ...current, followers: Math.max(0, current.followers - 1) }));
        setNotice(null);
        return;
      }
      if (followState === 'requested') {
        await cancelFollowRequest(neon, profile.id);
        setFollowState('none');
        setNotice('Follow request cancelled.');
        return;
      }
      const result = await followUser(neon, profile.id);
      setFollowState(result === 'following' ? 'following' : 'requested');
      if (result === 'following') {
        setStats((current) => ({ ...current, followers: current.followers + 1 }));
        setNotice(null);
      } else {
        setNotice('Follow request sent. You will see their posts once they accept.');
      }
    } catch (followError) {
      setNotice(followError instanceof Error ? followError.message : 'Could not update that follow.');
    }
  };

  const changeBlock = async () => {
    if (!profile) return;
    if (isDemoMode) {
      setBlockOpen(false);
      setNotice('Preview mode: blocking needs a connected Neon project.');
      return;
    }
    if (!neon) return;
    setBlocking(true);
    try {
      if (blockState === 'blocked') {
        await unblockUser(neon, profile.id);
        setBlockState('none');
        setNotice(`You unblocked @${profile.username}.`);
        setBlockOpen(false);
        setLoading(true);
        setError(null);
        await load();
      } else {
        await blockUser(neon, profile.id);
        setBlockState('blocked');
        setPosts([]);
        setFollowState('none');
        setBlockOpen(false);
        setNotice(`You blocked @${profile.username}. They cannot find your profile or message you.`);
      }
    } catch (blockError) {
      setNotice(blockError instanceof Error ? blockError.message : 'Could not update this block.');
      setBlockOpen(false);
    } finally {
      setBlocking(false);
      setLoading(false);
    }
  };

  const submitReport = async () => {
    if (!profile) return;
    if (isDemoMode) {
      setReportOpen(false);
      setNotice('Preview mode: reports need a connected Neon project.');
      return;
    }
    if (!neon) return;
    if (reportReason.trim().length < 3) {
      setReportError('Tell us briefly what happened.');
      return;
    }
    setReporting(true);
    setReportError(null);
    try {
      await reportUser(neon, profile.id, reportCategory, reportReason.trim());
      setReportOpen(false);
      setReportReason('');
      setNotice('Report sent. Our moderation team will review it.');
    } catch (reportFailure) {
      setReportError(reportFailure instanceof Error ? reportFailure.message : 'Could not send this report.');
    } finally {
      setReporting(false);
    }
  };

  const message = async () => {
    if (!profile || blockState !== 'none') return;
    if (isDemoMode) {
      const existing = DEMO_CONVERSATIONS.find((conversation) => conversation.peer.id === profile.id);
      router.push(
        existing
          ? { pathname: '/(tabs)/chat/[id]', params: { id: existing.id } }
          : { pathname: '/(tabs)/chat/[id]', params: { id: `demo-new-${profile.id}`, demo: '1', name: profile.display_name, username: profile.username } },
      );
      return;
    }
    if (!neon) return;
    try {
      const id = await startConversation(neon, profile.id);
      router.push({ pathname: '/(tabs)/chat/[id]', params: { id } });
    } catch (startError) {
      setNotice(startError instanceof Error ? startError.message : 'Could not start that conversation.');
    }
  };

  if (loading) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.background, justifyContent: 'center' }}>
        <SemanticHeading visuallyHidden>Profile</SemanticHeading>
        <LoadingState label="Opening this corner…" />
      </View>
    );
  }

  if (error || !profile) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.background, alignItems: 'center', justifyContent: 'center', padding: 20 }}>
        <SemanticHeading visuallyHidden>Profile</SemanticHeading>
        <ClayCard style={{ width: '100%', maxWidth: 520, padding: 10 }}>
          <ErrorState message={error ?? 'This profile is unavailable.'} onRetry={() => { setLoading(true); setError(null); void load().finally(() => setLoading(false)); }} />
          <View style={{ alignItems: 'center', paddingBottom: 12 }}>
            <ClayButton label="Back to Explore" variant="secondary" size="sm" onPress={() => router.push(ROUTES.discover)} />
          </View>
        </ClayCard>
      </View>
    );
  }

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.background }}
      contentContainerStyle={{ width: '100%', maxWidth: 1000, alignSelf: 'center', paddingHorizontal: 20, paddingTop: 24, paddingBottom: 80, gap: 16 }}
      showsVerticalScrollIndicator={false}
    >
      <SemanticHeading visuallyHidden>{profile.display_name}</SemanticHeading>
      {blockState === 'blocked' ? (
        <View style={{ width: '100%', maxWidth: 620, alignSelf: 'center' }}>
          <ClayCard style={{ padding: 24, gap: 10, alignItems: 'center' }}>
            <Text style={{ color: colors.ink, fontSize: 18, fontWeight: '700' }}>You blocked @{profile.username}</Text>
            <Text style={{ color: colors.muted, textAlign: 'center' }}>
              Their profile, posts, Reelyx videos and messages are hidden while the block is in place.
            </Text>
            <ClayButton label="Unblock account" size="sm" variant="secondary" loading={blocking} onPress={() => setBlockOpen(true)} />
          </ClayCard>
        </View>
      ) : blockState === 'blocked_by' ? (
        <View style={{ width: '100%', maxWidth: 620, alignSelf: 'center' }}>
          <ClayCard style={{ padding: 24, gap: 8, alignItems: 'center' }}>
            <Text style={{ color: colors.ink, fontSize: 18, fontWeight: '700' }}>This profile is unavailable</Text>
            <Text style={{ color: colors.muted, textAlign: 'center' }}>You cannot view this account or interact with it.</Text>
            <ClayButton label="Back to Explore" size="sm" variant="secondary" onPress={() => router.push(ROUTES.discover)} />
          </ClayCard>
        </View>
      ) : (
        <View style={{ width: '100%' }}>
          <ProfileView
            profile={profile}
            stats={stats}
            posts={posts}
            isOwn={false}
            followState={followState}
            onFollow={() => void toggleFollow()}
            onCancelFollowRequest={() => void toggleFollow()}
            onMessage={() => void message()}
            onShare={() => void shareLink({ url: profileLink(profile.username), message: `Come find @${profile.username} on TachiReel` })}
            onOpenPost={(post) => router.push(postHref(post.id))}
            onOpenFollowers={() => router.push(followersHref(profile.id, profile.username))}
            onOpenFollowing={() => router.push(followingHref(profile.id, profile.username))}
          />
          <ClayCard style={{ marginTop: 14, padding: 14, flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <Text style={{ flex: 1, minWidth: 180, color: colors.muted, fontSize: 12 }}>
              Safety controls for @{profile.username}
            </Text>
            <ClayButton label="Block" size="sm" variant="secondary" icon="slash" onPress={() => setBlockOpen(true)} />
            <ClayButton label="Report" size="sm" variant="ghost" icon="flag" onPress={() => setReportOpen(true)} />
          </ClayCard>
          {notice ? (
            <View style={{ marginTop: 14 }}>
              <ClayButton label={notice} variant="danger" size="sm" onPress={() => setNotice(null)} />
            </View>
          ) : null}
        </View>
      )}

      <Dialog
        visible={blockOpen}
        title={blockState === 'blocked' ? `Unblock @${profile.username}?` : `Block @${profile.username}?`}
        message={
          blockState === 'blocked'
            ? 'They will be able to find your profile and follow you again, according to your privacy setting.'
            : 'This removes any follow between you and stops new messages. Their content is hidden from your feeds and search.'
        }
        confirmLabel={blockState === 'blocked' ? 'Unblock' : 'Block'}
        cancelLabel="Cancel"
        destructive={blockState !== 'blocked'}
        loading={blocking}
        onConfirm={() => void changeBlock()}
        onCancel={() => setBlockOpen(false)}
      />

      <Dialog
        visible={reportOpen}
        title={`Report @${profile.username}`}
        message="Reports are private. Our moderation team reviews them in the admin workspace."
        confirmLabel="Send report"
        cancelLabel="Cancel"
        loading={reporting}
        onConfirm={() => void submitReport()}
        onCancel={() => { setReportOpen(false); setReportError(null); }}
      >
        <View style={{ gap: 8 }}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {REPORT_CATEGORIES.map((category) => {
              const active = reportCategory === category.value;
              return (
                <Pressable
                  key={category.value}
                  onPress={() => setReportCategory(category.value)}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: active }}
                  style={{
                    paddingHorizontal: 10,
                    paddingVertical: 7,
                    borderRadius: 999,
                    borderWidth: 1,
                    borderColor: active ? colors.accent : colors.line,
                    backgroundColor: active ? colors.accentSoft : colors.surface,
                  }}
                >
                  <Text style={{ color: active ? colors.accent : colors.inkSoft, fontSize: 11 }}>{category.label}</Text>
                </Pressable>
              );
            })}
          </View>
          <ClayInput
            label="What happened?"
            value={reportReason}
            onChangeText={setReportReason}
            placeholder="Add a short description for the moderators"
            multiline
            maxLength={1000}
            error={reportError}
          />
        </View>
      </Dialog>
    </ScrollView>
  );
}

export function generateMetadata() {
  return privatePageMetadata({
    title: "Profile",
    description: "View a TachiReel profile.",
    path: "/user/[username]",
  });
}

export function generateStaticParams() {
  return [];
}
