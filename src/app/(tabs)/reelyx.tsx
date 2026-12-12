import { privatePageMetadata } from '../../lib/seo';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  AppState,
  BackHandler,
  Easing,
  PanResponder,
  Platform,
  Pressable,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import type { BackendClient } from '../../lib/convex';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { MediaImage } from '../../components/MediaImage';
import { FooterIcon, type FooterIconName } from '../../components/NavIcons';
import { MediaVideo, type MediaVideoHandle } from '../../components/MediaVideo';
import Feather from '@expo/vector-icons/Feather';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Avatar,
  Badge,
  ClayButton,
  ClayCard,
  Dialog,
  EmptyState,
  LoadingState,
  useHover,
  useToast,
  type IconName,
} from '../../components/ui';
import { ReelyxCommentsSheet } from '../../components/ReelyxCommentsSheet';
import { GlobalLikeButton } from '../../components/GlobalLikeButton';
import { SemanticHeading } from '../../components/SemanticHeading';
import { DEMO_REELYX, isDemoMode } from '../../lib/demo-data';
import {
  cancelReelyxFollowRequest,
  fetchReelyxCreatorStats,
  fetchReelyxFollowStates,
  fetchReelyxLikedIds,
  fetchReelyxMetrics,
  fetchReelyxPage,
  fetchReelyxSavedIds,
  fetchReelyxVideoById,
  followReelyxCreator,
  recordReelyxShare,
  recordReelyxView,
  toggleReelyxSave,
  unfollowReelyxCreator,
  type ReelyxAuthor,
  type ReelyxCreatorStats,
  type ReelyxVideo,
} from '../../lib/reelyx';
import { ShareSheet } from '../../components/ShareSheet';
import { normalizeReelyxId, publicReelyxId, reelyxHref, ROUTES } from '../../lib/routes';
import { useSession } from '../../lib/session';
import { backend } from '../../lib/convex';
import { useLikeAction } from '../../lib/use-like-action';
import { DEFAULT_PLAYBACK_PREFS, loadPlaybackPrefs, normalizePlaybackPrefs, savePlaybackPrefs, shouldAutoplayVideo, type PlaybackPrefs } from '../../lib/playback';
import { clampVolume } from '../../lib/playback-prefs';
import { readPreference, writePreference } from '../../lib/storage';
import { useTheme } from '../../theme/theme';

const NAV_COOLDOWN = 220;
/** Remembers the reel the viewer stopped on, so the next visit resumes there. */
const RESUME_KEY = 'tachireel.reelyx.resume';

function formatFollowers(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return 'New creator';
  if (value < 1000) return `${value} followers`;
  return `${(value / 1000).toFixed(value < 10000 ? 1 : 0)}k followers`;
}

export default function ReelyxScreen() {
  const { type, colors, motion, reduceMotion } = useTheme();
  const { width, height } = useWindowDimensions();
  const { userId } = useSession();
  const params = useLocalSearchParams<{ id?: string }>();
  const initialIdRef = useRef(normalizeReelyxId(params.id));
  const insets = useSafeAreaInsets();
  const { show } = useToast();
  const compact = width < 820;

  const [videos, setVideos] = useState<ReelyxVideo[]>([]);
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [saved, setSaved] = useState<Set<string>>(new Set());
  const likes = useLikeAction({ client: backend, userId });
  const [followed, setFollowed] = useState<Set<string>>(new Set());
  const [requested, setRequested] = useState<Set<string>>(new Set());
  const [creatorStats, setCreatorStats] = useState<Record<string, ReelyxCreatorStats>>({});
  const [paused, setPaused] = useState(false);
  // Measured size of the reel area, so one reel fits exactly between the bars
  // instead of using the whole window height.
  const [stageBox, setStageBox] = useState({ width: 0, height: 0 });
  const [playback, setPlayback] = useState<PlaybackPrefs>(() => {
    const base = typeof window === 'undefined' ? DEFAULT_PLAYBACK_PREFS : normalizePlaybackPrefs(DEFAULT_PLAYBACK_PREFS);
    return base;
  });
  // Browsers only allow audible playback after a user gesture. Until the user
  // asks for sound, every reel starts muted.
  const audioUnlockedRef = useRef(Platform.OS !== 'web');
  const [audioUnlocked, setAudioUnlocked] = useState(Platform.OS !== 'web');
  const playbackRef = useRef<PlaybackPrefs>(playback);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notFoundId, setNotFoundId] = useState(false);
  const [nextOffset, setNextOffset] = useState<number | null>(0);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [unfollowTarget, setUnfollowTarget] = useState<ReelyxAuthor | null>(null);
  const [shareOpen, setShareOpen] = useState(false);
  const [followBusy, setFollowBusy] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [screenFocused, setScreenFocused] = useState(true);
  const [appActive, setAppActive] = useState(() => AppState.currentState !== 'background' && AppState.currentState !== 'inactive');

  // Pause the active clip when the route is covered (e.g. comments pushed a
  // modal) or when the app is backgrounded. Only the visible ReelStage should
  // ever own audio.
  useFocusEffect(
    useCallback(() => {
      setScreenFocused(true);
      return () => setScreenFocused(false);
    }, []),
  );

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      setAppActive(state === 'active');
    });
    return () => subscription.remove();
  }, []);

  // A hidden browser tab must not keep playing audio.
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    const onVisibility = () => setAppActive(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  // Android hardware back: close overlays first, then return to Home instead of
  // letting the tab container pop and close the app unexpectedly.
  useEffect(() => {
    if (Platform.OS !== 'android' || !screenFocused) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (commentsOpen) {
        setCommentsOpen(false);
        return true;
      }
      if (unfollowTarget) {
        setUnfollowTarget(null);
        return true;
      }
      router.replace(ROUTES.home);
      return true;
    });
    return () => subscription.remove();
  }, [commentsOpen, screenFocused, unfollowTarget]);

  const lastNavRef = useRef(0);
  const loadingMoreRef = useRef(false);
  const viewedRef = useRef(new Set<string>());
  const goRef = useRef<(direction: 1 | -1) => void>(() => {});
  const videosRef = useRef(videos);
  const rootRef = useRef<View | null>(null);
  const [anim] = useState(() => new Animated.Value(1));

  const currentIndex = useMemo(() => Math.max(0, videos.findIndex((video) => video.id === currentId)), [videos, currentId]);
  const activeVideo = videos[currentIndex] ?? null;
  const isFirst = currentIndex <= 0;
  const isLast = videos.length === 0 || currentIndex >= videos.length - 1;
  const shouldPlay = !paused && !commentsOpen && !shareOpen && !unfollowTarget && screenFocused && appActive;

  useEffect(() => {
    videosRef.current = videos;
  }, [videos]);

  const hydrateEngagement = useCallback(async (items: ReelyxVideo[], client: BackendClient | null, viewerId: string | null) => {
    const ids = items.map((item) => item.id);
    const authorIds = items.map((item) => item.author.id);
    if (isDemoMode || !client || !viewerId) {
      const demoIds = new Set(ids);
      likes.seed(DEMO_REELYX.filter((item) => demoIds.has(item.id)).map((item) => ({ postId: item.id, liked: item.liked, likeCount: item.like_count })));
      setSaved((previous) => new Set([...previous, ...DEMO_REELYX.filter((item) => demoIds.has(item.id) && item.saved).map((item) => item.id)]));
      setFollowed((previous) => new Set([...previous, ...DEMO_REELYX.filter((item) => demoIds.has(item.id) && item.author.id === 'p-omar').map((item) => item.author.id as string)]));
      setRequested(new Set());
      setCreatorStats(await fetchReelyxCreatorStats(null, authorIds));
      return;
    }

    const [likedIds, savedIds, followStates, stats, metrics] = await Promise.all([
      fetchReelyxLikedIds(client, viewerId, ids),
      fetchReelyxSavedIds(client, viewerId, ids),
      fetchReelyxFollowStates(client, viewerId, authorIds.filter((id): id is string => Boolean(id))),
      fetchReelyxCreatorStats(client, authorIds),
      fetchReelyxMetrics(client, ids),
    ]);
    likes.seed(items.map((item) => ({ postId: item.id, liked: likedIds.has(item.id), likeCount: item.like_count })));
    setSaved((previous) => new Set([...previous, ...savedIds]));
    setFollowed((previous) => new Set([
      ...previous,
      ...Object.entries(followStates).filter(([, state]) => state === 'following').map(([id]) => id),
    ]));
    setRequested((previous) => new Set([
      ...previous,
      ...Object.entries(followStates).filter(([, state]) => state === 'requested').map(([id]) => id),
    ]));
    setCreatorStats((previous) => ({ ...previous, ...stats }));
    setVideos((previous) => previous.map((item) => metrics[item.id] ? { ...item, ...metrics[item.id] } : item));
  }, [likes]);

  useEffect(() => {
    let active = true;

    void (async () => {
      setLoading(true);
      setError(null);
      setVideos([]);
      setCurrentId(null);
      setNextOffset(0);
      // likes reset naturally on new seed
      setSaved(new Set());
      setFollowed(new Set());
      setRequested(new Set());
      setNotFoundId(false);
      setCreatorStats({});
      try {
        const client = isDemoMode ? null : backend;
        if (!isDemoMode && !client) throw new Error('Connect your Convex project to watch Reelyx.');
        if (!isDemoMode && !userId) throw new Error('Log in to watch Reelyx.');

        const page = await fetchReelyxPage({ client, offset: 0, excludeIds: [] });
        let items = page.items;
        let selectedId = items[0]?.id ?? null;
        // Smart resume: pick up where this viewer stopped last time, unless a
        // shared link asked for one exact reel. A saved reel that already
        // ranks lower in the smart order is fetched on its own.
        if (!initialIdRef.current) {
          const saved = await readPreference(RESUME_KEY);
          if (saved) {
            if (items.some((item) => item.id === saved)) {
              selectedId = saved;
            } else {
              const exact = await fetchReelyxVideoById({ client, id: saved }).catch(() => null);
              if (exact) {
                items = [exact, ...items.filter((item) => item.id !== exact.id)];
                selectedId = exact.id;
              }
            }
          }
        }
        const requestedId = initialIdRef.current;
        if (requestedId) {
          let exact = items.find((item) => item.id === requestedId) ?? null;
          if (!exact) exact = await fetchReelyxVideoById({ client, id: requestedId });
          if (exact) {
            items = [exact, ...items.filter((item) => item.id !== exact?.id)];
            selectedId = exact.id;
          } else {
            setNotFoundId(true);
          }
        }
        if (!active) return;
        setVideos(items);
        setCurrentId(selectedId);
        setNextOffset(page.nextOffset);
        await hydrateEngagement(items, client, userId);
      } catch (loadError) {
        if (active) setError(loadError instanceof Error ? loadError.message : 'Could not load Reelyx.');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [hydrateEngagement, userId]);

  const loadMore = useCallback(async () => {
    if (loadingMoreRef.current || nextOffset === null) return;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    try {
      const client = isDemoMode ? null : backend;
      // Send the reels already on screen so the next page is always new.
      const page = await fetchReelyxPage({
        client,
        offset: nextOffset,
        excludeIds: videosRef.current.map((item) => item.id),
      });
      setVideos((previous) => {
        const known = new Set(previous.map((item) => item.id));
        return [...previous, ...page.items.filter((item) => !known.has(item.id))];
      });
      setNextOffset(page.nextOffset);
      if (!isDemoMode && backend && userId) await hydrateEngagement(page.items, backend, userId);
    } catch {
      setNextOffset(null);
      show('Could not load more Reelyx right now.', 'error');
    } finally {
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
  }, [hydrateEngagement, nextOffset, show, userId]);

  const go = useCallback(
    (direction: 1 | -1) => {
      const list = videosRef.current;
      if (list.length === 0 || commentsOpen) return;
      const index = list.findIndex((item) => item.id === currentId);
      const target = index + direction;
      if (target < 0 || target >= list.length + (nextOffset !== null ? 1 : 0)) return;

      const now = Date.now();
      if (now - lastNavRef.current < NAV_COOLDOWN) return;
      lastNavRef.current = now;
      setPaused(false);
      setCommentsOpen(false);

      if (target >= list.length) {
        void loadMore().then(() => {
          const next = videosRef.current[target];
          if (next) setCurrentId(next.id);
        });
        return;
      }
      setCurrentId(list[target].id);
    },
    [commentsOpen, currentId, loadMore, nextOffset],
  );

  useEffect(() => {
    goRef.current = go;
  }, [go]);

  useEffect(() => {
    if (currentIndex >= videos.length - 2 && nextOffset !== null && !loadingMore) queueMicrotask(() => void loadMore());
  }, [currentIndex, videos.length, nextOffset, loadingMore, loadMore]);

  // Record a view once per mounted feed. The SQL RPC also de-duplicates per
  // viewer per day, so remounting the screen cannot inflate the counter.
  useEffect(() => {
    const videoId = activeVideo?.id;
    if (!videoId || isDemoMode || !backend || !userId || viewedRef.current.has(videoId)) return;
    viewedRef.current.add(videoId);
    void recordReelyxView(backend, videoId).catch(() => viewedRef.current.delete(videoId));
  }, [activeVideo?.id, userId]);

  // Keep the address bar video-specific without re-running the loader. Demo
  // clips are shared as `demo/post-7` and normalized for lookups.
  useEffect(() => {
    if (!currentId || normalizeReelyxId(params.id) === currentId) return;
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      const search = `?id=${encodeURIComponent(publicReelyxId(currentId))}`;
      if (window.location.search !== search) window.history.pushState(window.history.state, '', search);
      return;
    }
    router.replace(reelyxHref(publicReelyxId(currentId)));
  }, [currentId, params.id]);

  // Browser back/forward fires popstate (programmatic pushState does not), so
  // reconcile only real history navigation and never fight the URL sync above.
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    let active = true;
    const onPopState = () => {
      const raw = new URLSearchParams(window.location.search).get('id') ?? undefined;
      const target = normalizeReelyxId(raw);
      if (!target || target === currentId) return;
      const known = videos.find((video) => video.id === target);
      if (known) {
        setPaused(false);
        setCommentsOpen(false);
        setCurrentId(known.id);
        return;
      }
      void fetchReelyxVideoById({ client: isDemoMode ? null : backend, id: target })
        .then((exact) => {
          if (!active) return;
          if (!exact) {
            setNotFoundId(true);
            return;
          }
          setVideos((previous) => [exact, ...previous.filter((video) => video.id !== exact.id)]);
          setPaused(false);
          setCommentsOpen(false);
          setCurrentId(exact.id);
        })
        .catch(() => {
          if (active) setNotFoundId(true);
        });
    };
    window.addEventListener('popstate', onPopState);
    return () => {
      active = false;
      window.removeEventListener('popstate', onPopState);
    };
  }, [currentId, videos]);

  // Reset playback and animate the transition when the selected video changes.
  useEffect(() => {
    if (reduceMotion) {
      anim.setValue(1);
      return;
    }
    anim.setValue(0);
    const timing = Animated.timing(anim, {
      toValue: 1,
      duration: motion.duration.page,
      easing: motion.easing,
      useNativeDriver: Platform.OS !== 'web',
    });
    timing.start();
    return () => timing.stop();
  }, [anim, currentId, motion, reduceMotion]);

  useEffect(() => { playbackRef.current = playback; }, [playback]);

  useEffect(() => {
    let active = true;
    void loadPlaybackPrefs(isDemoMode ? null : backend, isDemoMode ? null : userId).then((prefs) => {
      if (!active) return;
      const next = prefs;
      setPlayback(next);
      playbackRef.current = next;
    });
    return () => { active = false; };
  }, [userId]);

  const persistPlayback = useCallback((next: PlaybackPrefs) => {
    setPlayback(next);
    playbackRef.current = next;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      void savePlaybackPrefs(isDemoMode ? null : backend, isDemoMode ? null : userId, next).catch(() => undefined);
    }, 250);
  }, [userId]);

  useEffect(() => () => { if (saveTimer.current) clearTimeout(saveTimer.current); }, []);

  const persistPlaybackRef = useRef(persistPlayback);
  useEffect(() => {
    persistPlaybackRef.current = persistPlayback;
  }, [persistPlayback]);

  // The mute button is a user gesture on web: it unlocks audible playback for
  // this page and applies the global preference to the active player at once.
  const toggleMute = useCallback(() => {
    audioUnlockedRef.current = true;
    setAudioUnlocked(true);
    const current = playbackRef.current;
    const willUnmute = current.muted || current.volume <= 0.001;
    persistPlaybackRef.current({
      ...current,
      muted: !willUnmute,
      volume: willUnmute && current.volume <= 0.001 ? 0.8 : current.volume,
    });
  }, []);

  const changeVolume = useCallback((delta: number) => {
    audioUnlockedRef.current = true;
    setAudioUnlocked(true);
    const current = playbackRef.current;
    persistPlaybackRef.current({
      ...current,
      volume: clampVolume(current.volume + delta),
      muted: delta > 0 ? false : current.muted,
    });
  }, []);

  // Respect autoplay preference for the active clip.
  useEffect(() => {
    if (!shouldAutoplayVideo(playbackRef.current)) setPaused(true);
  }, [currentId]);

  // Remember the reel in view, so the next visit resumes there.
  useEffect(() => {
    if (!currentId) return;
    const timer = setTimeout(() => {
      void writePreference(RESUME_KEY, currentId).catch(() => undefined);
    }, 600);
    return () => clearTimeout(timer);
  }, [currentId]);

  // Preload the metadata of the next two clips only; never download the whole
  // feed, and never when the viewer asked for data saver.
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    if (playback.dataSaver) return;
    const upcoming = videos
      .slice(currentIndex + 1, currentIndex + 3)
      .map((item) => item.video)
      .filter(Boolean);
    if (upcoming.length === 0) return;
    const elements = upcoming.map((src) => {
      const element = document.createElement('video');
      element.preload = 'metadata';
      element.muted = true;
      element.style.display = 'none';
      element.src = src;
      document.body.appendChild(element);
      return element;
    });
    return () => {
      for (const element of elements) {
        element.pause();
        element.removeAttribute('src');
        element.load();
        element.remove();
      }
    };
  }, [currentIndex, videos, playback.dataSaver]);

  // Wheel navigation is scoped to the Reelyx area and throttled.
  useEffect(() => {
    if (Platform.OS !== 'web' || !hovered || commentsOpen) return;
    let accumulator = 0;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      if (Math.sign(event.deltaY) !== Math.sign(accumulator)) accumulator = 0;
      accumulator += event.deltaY;
      if (Math.abs(accumulator) < 42) return;
      goRef.current(accumulator > 0 ? 1 : -1);
      accumulator = 0;
    };
    window.addEventListener('wheel', onWheel, { passive: false });
    return () => window.removeEventListener('wheel', onWheel);
  }, [commentsOpen, hovered]);

  useEffect(() => {
    if (Platform.OS !== 'web' || commentsOpen || shareOpen || Boolean(unfollowTarget)) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'button' || tag === 'a' || target?.isContentEditable) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const key = event.key;
      if (key === 'ArrowDown' || key === 'j' || key === 'J') {
        event.preventDefault();
        goRef.current(1);
      } else if (key === 'ArrowUp' || key === 'k' || key === 'K') {
        event.preventDefault();
        goRef.current(-1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [commentsOpen, shareOpen, unfollowTarget]);

  // Mobile-web swipe navigation (native uses PanResponder below).
  useEffect(() => {
    if (Platform.OS !== 'web' || !compact || commentsOpen) return;
    const node = rootRef.current as unknown as HTMLElement | null;
    if (!node) return;
    let startY = 0;
    const onStart = (event: TouchEvent) => {
      startY = event.touches[0]?.clientY ?? 0;
    };
    const onEnd = (event: TouchEvent) => {
      const delta = (event.changedTouches[0]?.clientY ?? startY) - startY;
      if (Math.abs(delta) < 56) return;
      goRef.current(delta < 0 ? 1 : -1);
    };
    node.addEventListener('touchstart', onStart, { passive: true });
    node.addEventListener('touchend', onEnd, { passive: true });
    return () => {
      node.removeEventListener('touchstart', onStart);
      node.removeEventListener('touchend', onEnd);
    };
  }, [commentsOpen, compact]);

  // eslint-disable-next-line react-hooks/refs
  const panResponder = PanResponder.create({
    onMoveShouldSetPanResponder: (_, gesture) => Math.abs(gesture.dy) > 16,
    onPanResponderRelease: (_, gesture) => {
      if (gesture.dy < -50) goRef.current(1);
      else if (gesture.dy > 50) goRef.current(-1);
    },
  });

  const toggleLike = async () => {
    const video = activeVideo;
    if (!video) return;
    const current = likes.snapshot(video.id, { liked: false, likeCount: video.like_count });
    if (current.pending) return;
    try {
      const result = await likes.toggle(video.id, { liked: current.liked, likeCount: current.likeCount });
      setVideos((items) => items.map((item) => item.id === video.id ? { ...item, like_count: result.likeCount } : item));
    } catch {
      show('Could not save that like.', 'error');
    }
  };

  const toggleSave = async () => {
    const video = activeVideo;
    if (!video) return;
    const wasSaved = saved.has(video.id);
    setSaved((previous) => {
      const next = new Set(previous);
      if (wasSaved) next.delete(video.id);
      else next.add(video.id);
      return next;
    });
    if (isDemoMode) {
      show(wasSaved ? 'Removed from saved.' : 'Saved for later.', 'success');
      return;
    }
    if (!backend || !userId) return;
    try {
      await toggleReelyxSave(backend, userId, video.id, !wasSaved);
      show(wasSaved ? 'Removed from saved.' : 'Saved for later.', 'success');
    } catch (saveError) {
      setSaved((previous) => {
        const next = new Set(previous);
        if (wasSaved) next.add(video.id);
        else next.delete(video.id);
        return next;
      });
      show(saveError instanceof Error ? saveError.message : 'Could not update saved Reelyx.', 'error');
    }
  };

  const applyFollow = async (creator: ReelyxAuthor, next: boolean) => {
    const creatorId = creator.id;
    if (!creatorId) return;
    if (creatorId === userId) {
      show('You cannot follow yourself.', 'error');
      setUnfollowTarget(null);
      return;
    }
    setFollowBusy(true);
    try {
      if (next) {
        const result = !isDemoMode && backend && userId
          ? await followReelyxCreator(backend, creatorId)
          : 'following';
        setRequested((previous) => {
          const updated = new Set(previous);
          if (result === 'following') updated.delete(creatorId);
          else updated.add(creatorId);
          return updated;
        });
        if (result === 'following') {
          setFollowed((previous) => new Set(previous).add(creatorId));
          setCreatorStats((previous) => {
            const stat = previous[creatorId] ?? { follower_count: 0, following_count: 0 };
            return { ...previous, [creatorId]: { ...stat, follower_count: stat.follower_count + 1 } };
          });
          show(`Following ${creator.display_name}.`, 'success');
        } else {
          show(`Follow request sent to ${creator.display_name}.`, 'success');
        }
      } else if (requested.has(creatorId)) {
        if (!isDemoMode && backend && userId) await cancelReelyxFollowRequest(backend, creatorId);
        setRequested((previous) => {
          const updated = new Set(previous);
          updated.delete(creatorId);
          return updated;
        });
        show('Follow request cancelled.', 'success');
      } else {
        if (!isDemoMode && backend && userId) await unfollowReelyxCreator(backend, creatorId);
        setFollowed((previous) => {
          const updated = new Set(previous);
          updated.delete(creatorId);
          return updated;
        });
        setCreatorStats((previous) => {
          const stat = previous[creatorId] ?? { follower_count: 0, following_count: 0 };
          return { ...previous, [creatorId]: { ...stat, follower_count: Math.max(0, stat.follower_count - 1) } };
        });
        show(`Unfollowed ${creator.display_name}.`, 'success');
      }
      setUnfollowTarget(null);
    } catch (followError) {
      show(followError instanceof Error ? followError.message : 'Could not update this follow.', 'error');
    } finally {
      setFollowBusy(false);
    }
  };

  const shareActive = () => {
    if (activeVideo) setShareOpen(true);
  };

  const onShared = async (results: { status: string }[]) => {
    const video = activeVideo;
    if (!video) return;
    const sent = results.filter((result) => result.status === 'sent').length;
    if (sent === 0) return;
    if (isDemoMode || !backend || !userId) return;
    try {
      await recordReelyxShare(backend, video.id);
      setVideos((items) => items.map((item) => item.id === video.id
        ? { ...item, share_count: (item.share_count ?? 0) + 1 }
        : item));
    } catch {
      // The share already succeeded even if the counter could not be recorded.
    }
  };

  // Smart back: go to the previous screen when there is one (Home, a profile,
  // search, a shared link), and fall back to Home when there is not.
  const goBack = () => {
    if (router.canGoBack()) router.back();
    else router.push(ROUTES.home);
  };

  const onFollowPress = () => {
    const creator = activeVideo?.author;
    if (!creator?.id) return;
    if (creator.id === userId) {
      show('You cannot follow yourself.', 'error');
      return;
    }
    if (followed.has(creator.id)) setUnfollowTarget(creator);
    else if (requested.has(creator.id)) void applyFollow(creator, false);
    else void applyFollow(creator, true);
  };

  const translateY = anim.interpolate({ inputRange: [0, 1], outputRange: [reduceMotion ? 0 : 28, 0] });
  const scale = anim.interpolate({ inputRange: [0, 1], outputRange: [reduceMotion ? 1 : 0.975, 1] });
  const opacity = anim.interpolate({ inputRange: [0, 1], outputRange: [reduceMotion ? 1 : 0, 1] });

  const introWidth = width < 940 ? 0 : width < 1140 ? 220 : 290;
  const actionRailWidth = width < 1140 ? 62 : 70;
  const desktopAvailableHeight = Math.max(420, (stageBox.height > 0 ? stageBox.height : height) - 32);
  const desktopStageHeight = Math.min(820, desktopAvailableHeight);
  const desktopStageWidth = desktopStageHeight * (9 / 16);
  const desktopMaxWidth = width - introWidth - actionRailWidth - (introWidth > 0 ? 90 : 54);
  const measuredHeight = stageBox.height > 0 ? stageBox.height : height;
  const stageWidth = compact
    ? Math.min(width, stageBox.width > 0 ? stageBox.width : width)
    : Math.max(300, Math.min(desktopStageWidth, desktopMaxWidth));
  const stageHeight = compact ? measuredHeight : stageWidth * (16 / 9);

  if (loading && videos.length === 0) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.background }}>
        <SemanticHeading visuallyHidden>Reelyx</SemanticHeading>
        <LoadingState label="Finding your Reelyx…" />
      </View>
    );
  }

  if (error && videos.length === 0) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.background, alignItems: 'center', justifyContent: 'center', padding: 24 }}>
        <SemanticHeading visuallyHidden>Reelyx</SemanticHeading>
        <ClayCard style={{ padding: 12, width: '100%', maxWidth: 520 }}>
          <EmptyState icon="alert-circle" tone="peach" title="Reelyx is taking a break." description={error} />
        </ClayCard>
      </View>
    );
  }

  if (videos.length === 0) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.background, alignItems: 'center', justifyContent: 'center', padding: 24 }}>
        <SemanticHeading visuallyHidden>Reelyx</SemanticHeading>
        <ClayCard style={{ padding: 12, width: '100%', maxWidth: 520 }}>
          <EmptyState
            icon="film"
            title="No Reelyx just yet."
            description={isDemoMode ? 'Video moments will appear here once people share them. Try creating one yourself.' : 'Share a short video and it will appear here after review.'}
            action={<ClayButton label="Create a Reelyx" icon="video" onPress={() => router.push({ pathname: '/(tabs)/create', params: { type: 'video' } })} />}
          />
        </ClayCard>
      </View>
    );
  }

  const activeLike = activeVideo ? likes.snapshot(activeVideo.id, { liked: false, likeCount: activeVideo.like_count }) : { liked: false, likeCount: 0, pending: false };
  const actions = activeVideo ? (
    <ReelActions
      video={activeVideo}
      liked={activeLike.liked}
      likeCount={activeLike.likeCount}
      likePending={activeLike.pending}
      saved={saved.has(activeVideo.id)}
      onLike={() => void toggleLike()}
      onSave={() => void toggleSave()}
      onComment={() => setCommentsOpen(true)}
      onShare={shareActive}
      onMedia={compact}
    />
  ) : null;

  return (
    <View
      ref={rootRef as never}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onLayout={(event) => {
        const { width: layoutWidth, height: layoutHeight } = event.nativeEvent.layout;
        if (layoutWidth <= 0 || layoutHeight <= 0) return;
        setStageBox((current) => (
          Math.abs(current.width - layoutWidth) < 1 && Math.abs(current.height - layoutHeight) < 1
            ? current
            : { width: layoutWidth, height: layoutHeight }
        ));
      }}
      style={{
        flex: 1,
        backgroundColor: colors.background,
        alignItems: 'center',
        justifyContent: 'center',
        touchAction: compact ? 'none' : 'auto',
      } as never}
      {...(compact && Platform.OS !== 'web' ? panResponder.panHandlers : {})}
    >
      {compact ? <SemanticHeading visuallyHidden>Reelyx</SemanticHeading> : null}
      {notFoundId ? (
        <View style={{ position: 'absolute', top: insets.top + (compact ? 64 : 18), alignSelf: 'center', zIndex: 30, maxWidth: 420, width: '90%', backgroundColor: colors.surfaceRaised, borderRadius: 14, borderWidth: 1, borderColor: colors.line, padding: 11, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Feather name="alert-circle" size={15} color={colors.accent} />
          <Text style={[type.small, { color: colors.inkSoft, flex: 1, fontSize: 10 }]}>That Reelyx link was not found. Showing the feed instead.</Text>
          <Pressable onPress={() => setNotFoundId(false)} accessibilityLabel="Dismiss message">
            <Feather name="x" size={14} color={colors.muted} />
          </Pressable>
        </View>
      ) : null}
      {compact ? (
        <View style={{ position: 'absolute', top: insets.top + 10, left: 14, right: 14, zIndex: 10, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Pressable
            onPress={goBack}
            accessibilityLabel="Go back"
            accessibilityHint="Returns to the previous screen, or Home"
            accessibilityRole="button"
            hitSlop={6}
            style={({ pressed }) => ({
              width: 44,
              height: 44,
              borderRadius: 15,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: colors.mediaOverlay,
              borderWidth: 1,
              borderColor: 'rgba(255,255,255,0.18)',
              opacity: pressed ? 0.82 : 1,
            })}
          >
            <Feather name="chevron-left" size={21} color="#F5F1E9" />
          </Pressable>
          <View style={{ backgroundColor: colors.mediaOverlay, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 7, borderWidth: 1, borderColor: 'rgba(255,255,255,0.18)' }}>
            <Text style={[type.tiny, { color: colors.white, fontSize: 8 }]}>REELYX · swipe up</Text>
          </View>
          <View style={{ width: 44 }} />
        </View>
      ) : null}

      {!compact ? (
        <Pressable
          onPress={goBack}
          accessibilityLabel="Go back"
          accessibilityHint="Returns to the previous screen, or Home"
          accessibilityRole="button"
          hitSlop={6}
          style={({ pressed }) => ({
            position: 'absolute',
            top: 18,
            left: 18,
            zIndex: 10,
            width: 44,
            height: 44,
            borderRadius: 15,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: colors.surface,
            borderWidth: 1,
            borderColor: colors.line,
            opacity: pressed ? 0.82 : 1,
          })}
        >
          <Feather name="chevron-left" size={21} color={colors.ink} />
        </Pressable>
      ) : null}

      {!compact ? (
        <View style={{ width: '100%', maxWidth: 1180, paddingHorizontal: 20, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 22 }}>
          {introWidth > 0 ? (
            <View style={{ width: introWidth, gap: 14, alignItems: 'flex-start' }}>
              <Badge label="REELYX · short videos" tone="sage" />
              <SemanticHeading style={{ fontFamily: 'PlusJakartaSans_800ExtraBold', fontSize: 42, letterSpacing: -1.8, color: colors.ink }}>Reelyx.</SemanticHeading>
              <Text style={{ fontFamily: 'PlusJakartaSans_400Regular', fontSize: 14, color: colors.muted }}>
                Small stories in motion. Watch a moment, then keep scrolling — or create your own.
              </Text>
              <ClayButton label="Create a Reelyx" size="sm" icon="video" onPress={() => router.push({ pathname: '/(tabs)/create', params: { type: 'video' } })} />
              <View style={{ flexDirection: 'row', gap: 8, marginTop: 4, alignItems: 'center', flexWrap: 'wrap' }}>
                <RoundControl icon="chevron-up" label="Previous Reelyx" onPress={() => go(-1)} disabled={isFirst} />
                <RoundControl icon="chevron-down" label="Next Reelyx" onPress={() => go(1)} disabled={isLast && nextOffset === null} />
                <Text style={[type.small, { color: colors.mutedLight, fontSize: 10 }]}>
                  {currentIndex + 1} of {videos.length}
                </Text>
              </View>
              {loadingMore ? <Text style={[type.small, { color: colors.accent, fontSize: 10 }]}>Loading more Reelyx…</Text> : null}
            </View>
          ) : null}

          <Animated.View
            style={{
              width: stageWidth,
              height: stageHeight,
              borderRadius: 30,
              overflow: 'hidden',
              backgroundColor: colors.surfaceDeep,
              borderWidth: 1,
              borderColor: colors.line,
              opacity,
              transform: [{ translateY }, { scale }],
            }}
          >
            {activeVideo ? (
              <ReelStage
                key={activeVideo.id}
                reelyx={activeVideo}
                paused={!shouldPlay}
                playback={playback}
                audioLocked={!audioUnlocked}
                onTogglePause={() => setPaused((value) => !value)}
                onToggleMute={toggleMute}
                onVolumeChange={changeVolume}
                onDoubleLike={() => {
                  if (activeVideo && !likes.snapshot(activeVideo.id, { liked: false, likeCount: activeVideo.like_count }).liked) void toggleLike();
                }}
              />
            ) : null}
            {activeVideo ? (
              <ReelOverlay
                reelyx={activeVideo}
                followed={Boolean(activeVideo.author.id && followed.has(activeVideo.author.id))}
                requested={Boolean(activeVideo.author.id && requested.has(activeVideo.author.id))}
                isSelf={Boolean(activeVideo.author.id && activeVideo.author.id === userId)}
                followerCount={activeVideo.author.id ? creatorStats[activeVideo.author.id]?.follower_count ?? 0 : 0}
                viewCount={activeVideo.view_count ?? 0}
                onFollow={onFollowPress}
                compact={false}
              />
            ) : null}
          </Animated.View>

          <View style={{ width: actionRailWidth, gap: 16, alignItems: 'center' }}>{actions}</View>
        </View>
      ) : (
        <View style={{ width: stageWidth, height: stageHeight, maxWidth: '100%', overflow: 'hidden' }}>
          <Animated.View
            style={{
              flex: 1,
              borderRadius: 0,
              overflow: 'hidden',
              backgroundColor: colors.surfaceDeep,
              opacity,
              transform: [{ translateY }, { scale }],
            }}
          >
            {activeVideo ? (
              <ReelStage
                key={activeVideo.id}
                reelyx={activeVideo}
                paused={!shouldPlay}
                playback={playback}
                audioLocked={!audioUnlocked}
                onTogglePause={() => setPaused((value) => !value)}
                onToggleMute={toggleMute}
                onVolumeChange={changeVolume}
                onDoubleLike={() => {
                  if (activeVideo && !likes.snapshot(activeVideo.id, { liked: false, likeCount: activeVideo.like_count }).liked) void toggleLike();
                }}
              />
            ) : null}
            {activeVideo ? (
              <ReelOverlay
                reelyx={activeVideo}
                followed={Boolean(activeVideo.author.id && followed.has(activeVideo.author.id))}
                requested={Boolean(activeVideo.author.id && requested.has(activeVideo.author.id))}
                isSelf={Boolean(activeVideo.author.id && activeVideo.author.id === userId)}
                followerCount={activeVideo.author.id ? creatorStats[activeVideo.author.id]?.follower_count ?? 0 : 0}
                viewCount={activeVideo.view_count ?? 0}
                onFollow={onFollowPress}
                compact
              />
            ) : null}
          </Animated.View>
          <View
            style={{
              position: 'absolute',
              right: Math.max(12, insets.right + 8),
              bottom: insets.bottom + 160,
              gap: 16,
              alignItems: 'center',
            }}
          >
            {actions}
          </View>
          {loadingMore ? (
            <View style={{ position: 'absolute', top: insets.top + 62, alignSelf: 'center', backgroundColor: colors.mediaOverlay, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 7 }}>
              <Text style={[type.small, { color: colors.white, fontSize: 10 }]}>Loading more Reelyx…</Text>
            </View>
          ) : null}
          <ReelyxMobileNav />
        </View>
      )}

      <Dialog
        visible={Boolean(unfollowTarget)}
        title={`Unfollow ${unfollowTarget?.display_name ?? 'creator'}?`}
        message="You will stop seeing their posts and Reelyx in your Following feed."
        confirmLabel={followBusy ? 'Unfollowing…' : 'Unfollow'}
        cancelLabel="Keep following"
        destructive
        loading={followBusy}
        onConfirm={() => unfollowTarget && void applyFollow(unfollowTarget, false)}
        onCancel={() => setUnfollowTarget(null)}
      />

      <ReelyxCommentsSheet
        visible={commentsOpen}
        video={activeVideo}
        onClose={() => setCommentsOpen(false)}
        onCommentAdded={(videoId) => {
          setVideos((items) => items.map((item) => item.id === videoId ? { ...item, comment_count: item.comment_count + 1 } : item));
        }}
      />

      <ShareSheet
        key={`share-${activeVideo?.id ?? 'none'}-${shareOpen}`}
        visible={shareOpen}
        target={activeVideo ? {
          id: activeVideo.id,
          media_type: 'video',
          caption: activeVideo.caption,
          authorName: activeVideo.author.display_name,
          previewUri: activeVideo.poster ?? null,
        } : null}
        onClose={() => setShareOpen(false)}
        onSent={(results) => void onShared(results)}
      />
    </View>
  );
}

// Same footer order and icons as the rest of the app: Discover is not a
// footer tab, and Create keeps its own plus button.
const REELYX_TABS = [
  { key: 'home', label: 'Home', icon: 'home', href: ROUTES.home },
  { key: 'inbox', label: 'Inbox', icon: 'inbox', href: ROUTES.inbox },
  { key: 'create', label: 'Create', icon: 'home', href: ROUTES.create },
  { key: 'reelyx', label: 'Reelyx', icon: 'reelyx', href: ROUTES.reelyx },
  { key: 'profile', label: 'Profile', icon: 'profile', href: ROUTES.profile },
] as const;

/**
 * Immersive mobile navigation for Reelyx. AppShell hides its own chrome on
 * this route, so the feed owns a translucent bar that stays inside the
 * device safe area and leaves the video full-bleed behind it.
 */
function ReelyxMobileNav() {
  const insets = useSafeAreaInsets();
  return (
    <View
      accessibilityRole="tablist"
      style={{
        position: 'absolute',
        left: 0,
        right: 0,
        bottom: 0,
        zIndex: 20,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-around',
        paddingTop: 7,
        paddingBottom: Math.max(insets.bottom, 8),
        paddingLeft: Math.max(insets.left, 0),
        paddingRight: Math.max(insets.right, 0),
        backgroundColor: 'rgba(14,12,10,0.72)',
        borderTopWidth: 1,
        borderTopColor: 'rgba(255,255,255,0.12)',
      }}
    >
      {REELYX_TABS.map((item) => {
        const active = item.key === 'reelyx';
        const isCreate = item.key === 'create';
        return (
          <Pressable
            key={item.key}
            onPress={() => router.push(item.href)}
            accessibilityRole="tab"
            accessibilityLabel={item.label}
            accessibilityState={{ selected: active }}
            style={{ alignItems: 'center', justifyContent: 'center', width: 58, minHeight: 48, gap: 4 }}
          >
            {isCreate ? (
              <View
                style={{
                  width: 42,
                  height: 42,
                  borderRadius: 14,
                  backgroundColor: '#C8341D',
                  alignItems: 'center',
                  justifyContent: 'center',
                  borderWidth: 1,
                  borderColor: 'rgba(242,237,226,0.35)',
                  marginTop: -6,
                }}
              >
                <Feather name="plus" size={21} color="#F5F1E9" />
              </View>
            ) : (
              <>
                <FooterIcon name={item.icon as FooterIconName} size={20} color={active ? '#F5F1E9' : 'rgba(245,241,233,0.55)'} />
                <Text style={{ fontFamily: 'PlusJakartaSans_600SemiBold', fontSize: 9, color: active ? '#F5F1E9' : 'rgba(245,241,233,0.55)' }}>
                  {item.label}
                </Text>
                <View style={{ width: 14, height: 2, borderRadius: 2, backgroundColor: active ? '#C8341D' : 'transparent' }} />
              </>
            )}
          </Pressable>
        );
      })}
    </View>
  );
}

type FloatingHeart = { id: number; x: number; y: number; value: Animated.Value };

function ReelStage({
  reelyx,
  paused,
  playback,
  audioLocked,
  onTogglePause,
  onToggleMute,
  onVolumeChange,
  onDoubleLike,
}: {
  reelyx: ReelyxVideo;
  paused: boolean;
  playback: PlaybackPrefs;
  /** True while the browser blocks audible autoplay. */
  audioLocked: boolean;
  onTogglePause: () => void;
  onToggleMute: () => void;
  onVolumeChange: (delta: number) => void;
  onDoubleLike: () => void;
}) {
  const { colors, motion, reduceMotion } = useTheme();
  const videoRef = useRef<MediaVideoHandle>(null);
  const [status, setStatus] = useState('loading');
  const [hearts, setHearts] = useState<FloatingHeart[]>([]);
  const lastTapRef = useRef(0);
  const tapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const effectiveMuted = audioLocked || playback.muted || playback.volume <= 0.001;
  const effectiveVolume = effectiveMuted ? 0 : playback.volume;

  useEffect(() => () => {
    if (tapTimerRef.current) clearTimeout(tapTimerRef.current);
  }, []);

  const spawnHeart = (x: number, y: number) => {
    const heart: FloatingHeart = { id: Date.now() + Math.random(), x, y, value: new Animated.Value(0) };
    setHearts((previous) => [...previous, heart]);
    Animated.sequence([
      Animated.timing(heart.value, { toValue: 0.45, duration: reduceMotion ? 60 : motion.duration.fast, easing: motion.easing, useNativeDriver: Platform.OS !== 'web' }),
      Animated.timing(heart.value, { toValue: 0.78, duration: reduceMotion ? 60 : motion.duration.fast, easing: motion.easing, useNativeDriver: Platform.OS !== 'web' }),
      Animated.timing(heart.value, { toValue: 1, duration: reduceMotion ? 120 : motion.duration.page, easing: Easing.in(Easing.quad), useNativeDriver: Platform.OS !== 'web' }),
    ]).start(() => setHearts((previous) => previous.filter((item) => item.id !== heart.id)));
  };

  const handleTap = (event: { nativeEvent?: Record<string, number>; currentTarget?: unknown }) => {
    const native = event?.nativeEvent ?? {};
    const element = event?.currentTarget as HTMLElement | undefined;
    const rect = typeof element?.getBoundingClientRect === 'function' ? element.getBoundingClientRect() : null;
    const rawX = native.locationX ?? native.offsetX ?? native.pageX ?? 0;
    const rawY = native.locationY ?? native.offsetY ?? native.pageY ?? 0;
    const x = rect && native.clientX !== undefined ? native.clientX - rect.left : rawX;
    const y = rect && native.clientY !== undefined ? native.clientY - rect.top : rawY;
    const now = Date.now();

    if (now - lastTapRef.current < 320) {
      if (tapTimerRef.current) clearTimeout(tapTimerRef.current);
      tapTimerRef.current = null;
      lastTapRef.current = 0;
      spawnHeart(x, y);
      onDoubleLike();
      return;
    }
    lastTapRef.current = now;
    tapTimerRef.current = setTimeout(() => {
      onTogglePause();
      tapTimerRef.current = null;
    }, 300);
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.surfaceDeep }}>
      {reelyx.poster ? (
        <MediaImage
          uri={reelyx.poster}
          style={{ position: 'absolute', inset: 0 }}
          contentFit="cover"
          transition={220}
          accessibilityLabel={`Preview for ${reelyx.author.display_name}'s Reelyx`}
        />
      ) : null}
      <MediaVideo
        ref={videoRef}
        uri={reelyx.video}
        style={{ flex: 1 }}
        contentFit="cover"
        nativeControls={false}
        surfaceType="textureView"
        paused={paused}
        muted={effectiveMuted}
        volume={effectiveVolume}
        onStatusChange={setStatus}
      />
      <LinearGradient
        pointerEvents="none"
        colors={['rgba(10,9,7,0)', 'rgba(10,9,7,0.28)', 'rgba(10,9,7,0.62)']}
        locations={[0, 0.55, 1]}
        style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: '46%' }}
      />
      <Pressable
        style={{ position: 'absolute', inset: 0 }}
        onPress={handleTap as never}
        accessibilityLabel={paused ? 'Play Reelyx' : 'Pause Reelyx'}
      />
      <View pointerEvents="none" style={{ position: 'absolute', inset: 0, backgroundColor: 'rgba(12,10,15,0.10)' }} />
      {status === 'loading' || status === 'idle' ? (
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            top: '44%',
            alignSelf: 'center',
            flexDirection: 'row',
            alignItems: 'center',
            gap: 7,
            backgroundColor: 'rgba(16,14,12,0.6)',
            borderWidth: 1,
            borderColor: 'rgba(255,255,255,0.16)',
            borderRadius: 999,
            paddingHorizontal: 12,
            paddingVertical: 7,
          }}
        >
          <ActivityIndicator size="small" color="#F5F1E9" />
          <Text style={{ fontFamily: 'PlusJakartaSans_600SemiBold', fontSize: 11, color: '#F5F1E9' }}>Loading clip…</Text>
        </View>
      ) : null}
      {status === 'error' ? (
        <Pressable
          onPress={() => videoRef.current?.retry()}
          accessibilityRole="button"
          accessibilityLabel="Retry loading this Reelyx"
          style={{
            position: 'absolute',
            top: '44%',
            alignSelf: 'center',
            flexDirection: 'row',
            alignItems: 'center',
            gap: 7,
            backgroundColor: 'rgba(16,14,12,0.72)',
            borderWidth: 1,
            borderColor: 'rgba(255,255,255,0.2)',
            borderRadius: 999,
            paddingHorizontal: 13,
            paddingVertical: 8,
          }}
        >
          <Feather name="refresh-cw" size={12} color="#F5F1E9" />
          <Text style={{ fontFamily: 'PlusJakartaSans_600SemiBold', fontSize: 11, color: '#F5F1E9' }}>Couldn’t play this clip · retry</Text>
        </Pressable>
      ) : null}
      {paused ? (
        <View pointerEvents="none" style={{ position: 'absolute', inset: 0, alignItems: 'center', justifyContent: 'center' }}>
          <View style={{ width: 62, height: 62, borderRadius: 22, backgroundColor: 'rgba(255,255,255,0.92)', alignItems: 'center', justifyContent: 'center' }}>
            <Feather name="play" size={26} color="#20221F" />
          </View>
        </View>
      ) : null}
      {hearts.map((heart) => {
        const heartScale = heart.value.interpolate({ inputRange: [0, 0.45, 0.78, 1], outputRange: [0.3, 1.18, 1, 1.24] });
        const heartOpacity = heart.value.interpolate({ inputRange: [0, 0.16, 0.78, 1], outputRange: [0, 1, 1, 0] });
        const heartY = heart.value.interpolate({ inputRange: [0, 1], outputRange: [0, reduceMotion ? 0 : -78] });
        return (
          <Animated.View key={heart.id} pointerEvents="none" style={{ position: 'absolute', left: heart.x - 44, top: heart.y - 44, opacity: heartOpacity, transform: [{ translateY: heartY }, { scale: heartScale }] }}>
            <Ionicons name="heart" size={88} color={REEL_RED} />
          </Animated.View>
        );
      })}
      <View style={{ position: 'absolute', right: 14, top: 14, flexDirection: 'row', gap: 8 }}>
        <Pressable
          onPress={() => onVolumeChange(-0.1)}
          accessibilityRole="button"
          accessibilityLabel="Decrease Reelyx volume"
          hitSlop={8}
          style={{
            width: 36,
            height: 36,
            borderRadius: 12,
            backgroundColor: colors.mediaOverlay,
            alignItems: 'center',
            justifyContent: 'center',
            borderWidth: 1,
            borderColor: 'rgba(255,255,255,0.18)',
          }}
        >
          <Feather name="volume-1" size={16} color="#F5F1E9" />
        </Pressable>
        <Pressable
          onPress={onToggleMute}
          accessibilityRole="button"
          accessibilityLabel={effectiveMuted ? 'Unmute' : 'Mute'}
          accessibilityState={{ selected: !effectiveMuted }}
          hitSlop={6}
          style={{
            width: 44,
            height: 44,
            borderRadius: 16,
            backgroundColor: colors.mediaOverlay,
            alignItems: 'center',
            justifyContent: 'center',
            borderWidth: 1,
            borderColor: 'rgba(255,255,255,0.18)',
          }}
        >
          <Feather name={effectiveMuted ? 'volume-x' : 'volume-2'} size={18} color="#F5F1E9" />
        </Pressable>
        <Pressable
          onPress={() => onVolumeChange(0.1)}
          accessibilityRole="button"
          accessibilityLabel="Increase Reelyx volume"
          hitSlop={8}
          style={{
            width: 36,
            height: 36,
            borderRadius: 12,
            backgroundColor: colors.mediaOverlay,
            alignItems: 'center',
            justifyContent: 'center',
            borderWidth: 1,
            borderColor: 'rgba(255,255,255,0.18)',
          }}
        >
          <Feather name="volume-2" size={16} color="#F5F1E9" />
        </Pressable>
      </View>
      {audioLocked && !playback.muted ? (
        <Pressable
          onPress={onToggleMute}
          accessibilityRole="button"
          accessibilityLabel="Tap to unmute"
          style={{
            position: 'absolute',
            right: 14,
            top: 66,
            minHeight: 36,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
            paddingHorizontal: 11,
            borderRadius: 999,
            backgroundColor: 'rgba(16,14,12,0.72)',
            borderWidth: 1,
            borderColor: 'rgba(255,255,255,0.2)',
          }}
        >
          <Feather name="volume-x" size={12} color="#F5F1E9" />
          <Text style={{ fontFamily: 'PlusJakartaSans_600SemiBold', fontSize: 10, color: '#F5F1E9' }}>
            Tap to unmute
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function ReelOverlay({
  reelyx,
  followed,
  requested,
  isSelf,
  followerCount,
  viewCount,
  onFollow,
  compact,
}: {
  reelyx: ReelyxVideo;
  followed: boolean;
  requested: boolean;
  isSelf: boolean;
  followerCount: number;
  viewCount: number;
  onFollow: () => void;
  compact: boolean;
}) {
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  return (
    <View style={{ position: 'absolute', left: 16, right: compact ? 78 : 16, bottom: compact ? insets.bottom + 76 : 20, gap: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 9 }}>
        <Avatar uri={reelyx.author.avatar_url} name={reelyx.author.display_name} size={38} ring />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={{ fontFamily: 'PlusJakartaSans_700Bold', fontSize: 13, color: colors.white }} numberOfLines={1}>{reelyx.author.display_name}</Text>
          <Text style={{ fontFamily: 'PlusJakartaSans_400Regular', fontSize: 10, color: 'rgba(255,255,255,0.74)' }} numberOfLines={1}>
            @{reelyx.author.username} · {formatFollowers(followerCount)}
          </Text>
        </View>
        {!isSelf ? (
          <Pressable
            onPress={onFollow}
            accessibilityLabel={followed ? 'Following creator' : requested ? 'Cancel follow request' : `Follow ${reelyx.author.display_name}`}
            style={{
              borderWidth: 1,
              borderColor: followed ? colors.accent : 'rgba(255,255,255,0.5)',
              backgroundColor: followed ? colors.accent : requested ? 'rgba(200,52,29,0.72)' : 'rgba(0,0,0,0.28)',
              borderRadius: 10,
              paddingHorizontal: 11,
              paddingVertical: 6,
            }}
          >
            <Text style={{ fontFamily: 'PlusJakartaSans_700Bold', fontSize: 10, color: colors.white }}>{followed ? 'Following' : requested ? 'Requested' : 'Follow'}</Text>
          </Pressable>
        ) : null}
      </View>
      <Text style={{ fontFamily: 'PlusJakartaSans_500Medium', fontSize: 12.5, color: colors.white }} numberOfLines={3}>{reelyx.caption}</Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <Feather name="music" size={11} color="rgba(255,255,255,0.82)" />
        <Text style={{ fontFamily: 'PlusJakartaSans_400Regular', fontSize: 10, color: 'rgba(255,255,255,0.82)', flexShrink: 1 }} numberOfLines={1}>{reelyx.audio}</Text>
        {viewCount > 0 ? (
          <>
            <Text style={{ fontFamily: 'PlusJakartaSans_400Regular', fontSize: 10, color: 'rgba(255,255,255,0.55)' }}>·</Text>
            <Text style={{ fontFamily: 'PlusJakartaSans_400Regular', fontSize: 10, color: 'rgba(255,255,255,0.82)' }}>
              {viewCount.toLocaleString()} {viewCount === 1 ? 'view' : 'views'}
            </Text>
          </>
        ) : null}
      </View>
    </View>
  );
}

const REEL_RED = '#C8341D';

function formatActionCount(value: number): string {
  if (value < 1000) return value.toLocaleString();
  if (value < 10000) return `${(value / 1000).toFixed(1)}k`;
  return `${Math.round(value / 1000)}k`;
}

function ReelActions({
  video,
  liked,
  likeCount,
  likePending,
  saved,
  onLike,
  onSave,
  onComment,
  onShare,
  onMedia = false,
}: {
  video: ReelyxVideo;
  liked: boolean;
  likeCount: number;
  likePending: boolean;
  saved: boolean;
  onLike: () => void;
  onSave: () => void;
  onComment: () => void;
  onShare: () => void;
  onMedia?: boolean;
}) {
  return (
    <>
      <GlobalLikeButton liked={liked} count={likeCount} pending={likePending} onPress={onLike} tone={onMedia ? 'media' : 'surface'} accessibilityLabel={liked ? 'Unlike Reelyx' : 'Like Reelyx'} />
      <ActionButton icon="message-circle" label="Comment" count={video.comment_count} onPress={onComment} onMedia={onMedia} />
      <ActionButton icon="send" label="Share" count={video.share_count ?? 0} onPress={onShare} onMedia={onMedia} />
      <ActionButton icon="bookmark" label={saved ? 'Remove from saved' : 'Save'} onPress={onSave} active={saved} onMedia={onMedia} />
    </>
  );
}

function ActionButton({
  icon,
  label,
  onPress,
  active = false,
  count,
  onMedia = false,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  active?: boolean;
  count?: number;
  onMedia?: boolean;
}) {
  const { colors } = useTheme();
  const { hovered, hoverProps } = useHover();
  const tint = active ? REEL_RED : onMedia ? '#FFFFFF' : colors.inkSoft;
  const saved = icon === 'bookmark';
  return (
    <Pressable
      onPress={onPress}
      {...hoverProps}
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      style={({ pressed }) => ({
        minWidth: 54,
        minHeight: 54,
        alignItems: 'center',
        justifyContent: 'center',
        gap: 2,
        opacity: pressed ? 0.72 : 1,
      })}
    >
      <View
        style={{
          width: 46,
          height: 46,
          borderRadius: 23,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: hovered ? (onMedia ? 'rgba(255,255,255,0.12)' : colors.backgroundAlt) : 'transparent',
        }}
      >
        {saved ? (
          <Ionicons name={active ? 'bookmark' : 'bookmark-outline'} size={26} color={tint} />
        ) : (
          <Feather name={icon} size={25} color={tint} />
        )}
      </View>
      {count !== undefined && count > 0 ? (
        <Text style={{ fontFamily: 'PlusJakartaSans_600SemiBold', fontSize: 10, color: onMedia ? 'rgba(255,255,255,0.9)' : colors.muted, letterSpacing: -0.1 }}>
          {formatActionCount(count)}
        </Text>
      ) : (
        <Text style={{ fontFamily: 'PlusJakartaSans_600SemiBold', fontSize: 9, color: onMedia ? 'rgba(255,255,255,0.78)' : colors.mutedLight }}>
          {label === 'Save' || label === 'Remove from saved' ? 'Save' : label}
        </Text>
      )}
    </Pressable>
  );
}

function RoundControl({ icon, label, onPress, disabled = false }: { icon: keyof typeof Feather.glyphMap; label: string; onPress: () => void; disabled?: boolean }) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      style={{
        width: 42,
        height: 42,
        borderRadius: 15,
        backgroundColor: disabled ? colors.disabled : colors.backgroundAlt,
        borderWidth: 1,
        borderColor: disabled ? colors.line : colors.lineStrong,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: disabled ? 0.4 : 1,
      }}
    >
      <Feather name={icon} size={17} color={disabled ? colors.disabledText : colors.accent} />
    </Pressable>
  );
}

export function generateMetadata() {
  return privatePageMetadata({
    title: "Reelyx",
    description: "Watch and share short videos in the TachiReel Reelyx feed.",
    path: "/reelyx",
  });
}
