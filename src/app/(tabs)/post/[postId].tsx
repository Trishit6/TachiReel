import { privatePageMetadata } from '../../../lib/seo';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import Feather from '@expo/vector-icons/Feather';
import { SemanticHeading } from '../../../components/SemanticHeading';
import { ClayCard, ErrorState, LoadingState, Notice } from '../../../components/ui';
import { PostCard } from '../../../components/PostCard';
import { DEMO_POSTS, isDemoMode } from '../../../lib/demo-data';
import { attachMedia, toggleSaved, type FeedPost , PostAuthor as CommentAuthor } from '../../../lib/posts';
import { useLikeAction } from '../../../lib/use-like-action';
import { useSession } from '../../../lib/session';
import type { Id } from '../../../../convex/_generated/dataModel';

import { api, backend } from '../../../lib/convex';
import { profileHref, reelyxHref } from '../../../lib/routes';
import { useTheme } from '../../../theme/theme';

export default function PostDetailScreen() {
  const { colors, type } = useTheme();
  const { postId } = useLocalSearchParams<{ postId?: string }>();
  const { userId } = useSession();
  const likes = useLikeAction({ client: backend, userId });
  const [post, setPost] = useState<FeedPost | null>(null);
  const [saved, setSaved] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (isDemoMode) {
      const demo = DEMO_POSTS.find((item) => item.id === postId) ?? DEMO_POSTS[0];
      setPost({
        id: demo.id,
        caption: demo.caption,
        media_type: demo.media_type,
        media_key: demo.id,
        thumbnail_key: null,
        topic: demo.topic,
        created_at: demo.created_at,
        author: demo.author,
        like_count: demo.like_count,
        comment_count: demo.comment_count,
        media_url: demo.media_url,
        poster_url: demo.poster_url,
      });
      likes.seed([{ postId: demo.id, liked: demo.liked, likeCount: demo.like_count }]);
      setSaved(demo.saved);
      setError(null);
      return;
    }
    const client = backend;
    if (!client) throw new Error('Connect your Convex project to open posts.');
    if (!userId) throw new Error('Log in to open posts.');

    const row = (await client.query(api.posts.byId, { id: postId as Id<'posts'> })) as {
      id: string;
      caption: string;
      media_type: 'image' | 'video';
      media_storage_id: string;
      thumbnail_storage_id: string | null;
      topic: string | null;
      created_at: string;
      author: CommentAuthor | null;
      like_count: number;
      comment_count: number;
      liked: boolean;
      saved: boolean;
    } | null;
    if (!row) throw new Error('This post is not available.');

    const base: FeedPost = {
      id: row.id,
      caption: row.caption,
      media_type: row.media_type === 'video' ? 'video' : 'photo',
      media_key: row.media_storage_id,
      thumbnail_key: row.thumbnail_storage_id,
      topic: row.topic,
      created_at: row.created_at,
      author: row.author,
      like_count: row.like_count,
      comment_count: row.comment_count,
    };
    const [withMedia] = await attachMedia(client, [base]);
    setPost(withMedia);
    likes.seed([{ postId: withMedia.id, liked: row.liked, likeCount: withMedia.like_count }]);
    setSaved(row.saved);
    setError(null);
  }, [likes, postId, userId]);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        await load();
      } catch (loadError) {
        if (active) setError(loadError instanceof Error ? loadError.message : 'Could not open this post.');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [load]);

  const like = async () => {
    if (!post) return;
    const current = likes.snapshot(post.id, { liked: false, likeCount: post.like_count });
    try {
      const result = await likes.toggle(post.id, { liked: current.liked, likeCount: current.likeCount });
      setPost((item) => (item ? { ...item, like_count: result.likeCount } : item));
    } catch (likeError) {
      setNotice(likeError instanceof Error ? likeError.message : 'Could not save that like.');
    }
  };

  const save = async () => {
    if (!post) return;
    const wasSaved = saved;
    setSaved(!wasSaved);
    if (isDemoMode) return;
    if (!backend || !userId) return;
    try {
      await toggleSaved(backend, userId, post.id, !wasSaved);
      setNotice(wasSaved ? 'Removed from saved posts.' : 'Saved for later.');
    } catch (saveError) {
      setSaved(wasSaved);
      setNotice(saveError instanceof Error ? saveError.message : 'Could not update saved posts.');
    }
  };

  const goBack = () => {
    if (router.canGoBack()) router.back();
    else router.push('/(tabs)/home');
  };

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.background }}
      contentContainerStyle={{ width: '100%', maxWidth: 720, alignSelf: 'center', paddingHorizontal: 20, paddingTop: 20, paddingBottom: 80, gap: 14 }}
      showsVerticalScrollIndicator={false}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <Pressable onPress={goBack} accessibilityLabel="Back" style={{ width: 40, height: 40, borderRadius: 14, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line, alignItems: 'center', justifyContent: 'center' }}>
          <Feather name="chevron-left" size={20} color={colors.ink} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <SemanticHeading style={[type.h3, { color: colors.ink }]}>A little moment.</SemanticHeading>
          <Text style={[type.small, { color: colors.muted, fontSize: 10 }]}>Shared on TachiReel</Text>
        </View>
        <Feather name="bookmark" size={18} color={saved ? colors.accent : colors.muted} />
      </View>

      {notice ? <Notice text={notice} tone="info" /> : null}

      {loading ? (
        <LoadingState label="Opening this moment…" />
      ) : error || !post ? (
        <ClayCard><ErrorState message={error ?? 'This post is unavailable.'} onRetry={() => { setLoading(true); setError(null); void load().finally(() => setLoading(false)); }} /></ClayCard>
      ) : (
        <PostCard
          post={post}
          liked={likes.snapshot(post.id, { liked: false, likeCount: post.like_count }).liked}
          saved={saved}
          likeCount={likes.snapshot(post.id, { liked: false, likeCount: post.like_count }).likeCount}
          likePending={likes.snapshot(post.id, { liked: false, likeCount: post.like_count }).pending}
          commentCount={post.comment_count}
          onToggleLike={() => void like()}
          onToggleSave={() => void save()}
          onComment={() => router.push({ pathname: '/(tabs)/comments/[postId]', params: { postId: post.id } })}
          onAuthor={post.author ? () => router.push(profileHref(post.author!.username)) : undefined}
          onPlay={() => router.push(reelyxHref(post.id))}
          onNotice={(text) => setNotice(text)}
        />
      )}

      <Text style={[type.small, { color: colors.mutedLight, fontSize: 9, textAlign: 'center' }]}>
        Be kind. Every moment here belongs to someone.
      </Text>
    </ScrollView>
  );
}

export function generateMetadata() {
  return privatePageMetadata({
    title: "Post",
    description: "View a TachiReel post.",
    path: "/post/[postId]",
  });
}

export function generateStaticParams() {
  return [];
}
