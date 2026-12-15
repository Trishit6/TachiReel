import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Animated,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
  useWindowDimensions,
  type ScrollViewInstance,
  type TextInputProps,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Id } from '../lib/backend';
import * as Clipboard from 'expo-clipboard';
import { router } from 'expo-router';
import Feather from '@expo/vector-icons/Feather';
import { MediaImage } from './MediaImage';
import { SemanticHeading } from './SemanticHeading';
import { Avatar, Dialog, EmptyState, ErrorState, Notice, PressableScale } from './ui';
import { isKeyboardFocus } from '../lib/a11y';
import { useShellBottomInset } from './AppShell';
import { useMobileKeyboard } from '../hooks/useMobileKeyboard';
import { newClientMessageId } from '../lib/ids';
import {
  fetchMessages,
  messageDay,
  messageTime,
  sendMessage,
  setTyping,
  unsendMessage,
  deleteMessageForMe,
  editMessage,
  toggleMessageReaction,
  type ChatSnapshot,
  type Message,
  type MessageReaction,
  type MessageReply,
  type PeerPresence,
  type SharedContent,
} from '../lib/messages';
import { createSignedUrls } from '../lib/media';
import { postHref, reelyxHref } from '../lib/routes';
import { isPresenceOnline, isTypingRecent, presenceLabel, readReceiptLabel } from '../lib/presence';
import { useSession } from '../lib/session';
import { api, backend } from '../lib/backend';
import { readPreference, writePreference } from '../lib/storage';
import { useCallContext } from './Call';
import { surfaceTransition, useTheme } from '../theme/theme';

const EMOJIS = ['😊', '🌿', '✨', '💛', '☕', '🌙', '🫶', '🌼'];
/** Quick reactions offered on long press, matching the backend allowlist. */
const REACTIONS = ['❤️', '😂', '😮', '😢', '🙏', '👍'];
/** Edit/unsend are only offered while the backend still accepts them. */
const MODIFY_WINDOW_MS = 5 * 60 * 1000;
/** Drag past this distance (either direction) to select a message for reply. */
const REPLY_SWIPE_THRESHOLD = 56;

/** Toggle one emoji locally so the bubble updates before the request lands. */
function nextReactionState(reactions: MessageReaction[] | undefined, emoji: string): MessageReaction[] {
  const current = reactions ?? [];
  const found = current.find((reaction) => reaction.emoji === emoji);
  if (found?.mine) {
    if (found.count <= 1) return current.filter((reaction) => reaction.emoji !== emoji);
    return current.map((reaction) => (
      reaction.emoji === emoji ? { ...reaction, count: reaction.count - 1, mine: false } : reaction
    ));
  }
  if (found) {
    return current.map((reaction) => (
      reaction.emoji === emoji ? { ...reaction, count: reaction.count + 1, mine: true } : reaction
    ));
  }
  return [...current, { emoji, count: 1, mine: true }];
}

/** One-line summary of a message for the reply bar and quoted block. */
function replySnippet(message: Message): string {
  if (message.kind === 'unsent') return 'Original message unavailable';
  if (message.kind === 'shared_reel') return 'Video';
  if (message.kind === 'shared_post') return 'Photo';
  return (message.body ?? '').trim().slice(0, 120) || 'Message';
}

/** Per-conversation bubble themes. The default is the app accent (sage). */
const CHAT_THEMES = [
  { id: 'sage', label: 'Sage', color: '#657457', contrast: '#FFFFFF' },
  { id: 'rose', label: 'Rose', color: '#A6575B', contrast: '#FFFFFF' },
  { id: 'sky', label: 'Sky', color: '#4F7299', contrast: '#FFFFFF' },
  { id: 'amber', label: 'Amber', color: '#8A6229', contrast: '#FFFFFF' },
  { id: 'plum', label: 'Plum', color: '#6E5078', contrast: '#FFFFFF' },
] as const;

type ChatThemeId = (typeof CHAT_THEMES)[number]['id'];
type ChatPreferences = { nickname?: string; theme?: ChatThemeId };

export type DemoChatMessage = { id: string; sender: 'me' | 'peer'; body: string; created_at: string };

export function ChatWindow({
  conversationId,
  peer,
  demoMessages,
  onBack,
  onSent,
  onRead,
}: {
  conversationId: string;
  peer: { name: string; username: string | null; avatarUrl: string | null };
  demoMessages?: DemoChatMessage[];
  onBack?: () => void;
  onSent?: (message: string) => void;
  onRead?: () => void;
}) {
  const { colors, type } = useTheme();
  const { userId, isDemo } = useSession();
  const { startCall, busy: callBusy, activeCall, isSupported } = useCallContext();
  const insets = useSafeAreaInsets();
  const footerInset = useShellBottomInset();
  const keyboard = useMobileKeyboard();
  // Android edge-to-edge: the window is not always resized when the keyboard
  // opens, so track the real keyboard height and lift the whole thread by it.
  const [androidKeyboardHeight, setAndroidKeyboardHeight] = useState(0);
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const show = Keyboard.addListener('keyboardDidShow', (event) => {
      setAndroidKeyboardHeight(event.endCoordinates?.height ?? 0);
    });
    const hide = Keyboard.addListener('keyboardDidHide', () => {
      setAndroidKeyboardHeight(0);
    });
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  // With the keyboard open the composer sits on the keyboard edge, so the home
  // indicator inset would only add a gap. A visible footer already reserves
  // its own height, so the inset is not needed twice either.
  const keyboardOpen =
    Platform.OS === 'android' ? androidKeyboardHeight > 0 : keyboard.visible;
  const composerBottomPadding = keyboardOpen
    ? 10
    : footerInset > 0
      ? 12
      : Math.max(insets.bottom, 12);
  const scrollRef = useRef<ScrollViewInstance | null>(null);
  const nearBottomRef = useRef(true);
  const me = userId ?? 'demo-me';
  const initial = demoMessages
    ? demoMessages.map((message) => ({
        id: message.id,
        sender_id: message.sender === 'me' ? me : 'peer',
        body: message.body,
        created_at: message.created_at,
        kind: 'text' as const,
        shared: null,
      }))
    : [];

  const [messages, setMessages] = useState<Message[]>(initial);
  const [loading, setLoading] = useState(!demoMessages && Boolean(backend));
  const [error, setError] = useState<string | null>(null);
  const [peerPresence, setPeerPresence] = useState<PeerPresence>({
    online: false,
    last_seen_at: null,
    activity_visible: true,
  });
  const [peerReadAt, setPeerReadAt] = useState<string | null>(null);
  const [peerTypingAt, setPeerTypingAt] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const peerTyping = isTypingRecent(peerTypingAt, now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  const typingActiveRef = useRef(false);
  const typingSentAtRef = useRef(0);
  const typingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [replying, setReplying] = useState<Message | null>(null);
  const [editing, setEditing] = useState<Message | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const inputRef = useRef<{ focus: () => void } | null>(null);
  const rowOffsetsRef = useRef<Record<string, number>>({});
  const [keyboardFocus, setKeyboardFocus] = useState(false);
  const [pointerFocus, setPointerFocus] = useState(false);
  const [composing, setComposing] = useState(false);
  const sendingRef = useRef(false);
  const pointerProps = Platform.OS === 'web'
    ? ({ onPointerDown: () => setPointerFocus(true) } as unknown as TextInputProps)
    : {};
  const compositionProps = Platform.OS === 'web'
    ? ({
        onCompositionStart: () => setComposing(true),
        onCompositionEnd: () => setComposing(false),
      } as unknown as TextInputProps)
    : {};
  const showKeyboardRing = keyboardFocus && !pointerFocus;
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const retryMessageRef = useRef<{ body: string; id: string } | null>(null);
  const [sharedMedia, setSharedMedia] = useState<Record<string, string>>({});
  const [actionMessage, setActionMessage] = useState<Message | null>(null);
  const [confirmUnsend, setConfirmUnsend] = useState<Message | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [nicknameDraft, setNicknameDraft] = useState('');
  const [themeDraft, setThemeDraft] = useState<ChatThemeId>('sage');
  const [chatPrefs, setChatPrefs] = useState<ChatPreferences>({});
  const chatPrefsKey = `tachireel.chat.settings.${userId ?? 'demo'}`;
  const { width } = useWindowDimensions();
  const activeTheme = CHAT_THEMES.find((theme) => theme.id === chatPrefs.theme) ?? CHAT_THEMES[0];
  const displayName = chatPrefs.nickname?.trim() || peer.name;

  const beginCall = async (callType: 'audio' | 'video') => {
    try {
      await startCall(conversationId as Id<'conversations'>, callType);
    } catch (callError) {
      setNotice(callError instanceof Error ? callError.message : 'Could not start the call.');
    }
  };

  // Nickname and bubble theme are local per-account, per-conversation choices.
  useEffect(() => {
    let active = true;
    void readPreference(chatPrefsKey).then((raw) => {
      if (!active || !raw) return;
      try {
        const all = JSON.parse(raw) as Record<string, ChatPreferences>;
        setChatPrefs(all[conversationId] ?? {});
      } catch {
        setChatPrefs({});
      }
    });
    return () => {
      active = false;
    };
  }, [chatPrefsKey, conversationId]);

  const openSettings = () => {
    setNicknameDraft(chatPrefs.nickname ?? '');
    setThemeDraft(chatPrefs.theme ?? 'sage');
    setSettingsOpen(true);
  };

  const persistChatPrefs = async (next: ChatPreferences) => {
    setChatPrefs(next);
    try {
      const raw = await readPreference(chatPrefsKey);
      const all = raw ? (JSON.parse(raw) as Record<string, ChatPreferences>) : {};
      all[conversationId] = next;
      await writePreference(chatPrefsKey, JSON.stringify(all));
    } catch {
      // Preferences are local-only; a storage failure only affects this view.
    }
  };

  const saveSettings = () => {
    const nickname = nicknameDraft.trim().slice(0, 40);
    void persistChatPrefs({
      ...(nickname ? { nickname } : {}),
      ...(themeDraft !== 'sage' ? { theme: themeDraft } : {}),
    });
    setSettingsOpen(false);
  };

  const resetSettings = () => {
    setNicknameDraft('');
    setThemeDraft('sage');
    void persistChatPrefs({});
    setSettingsOpen(false);
  };

  // Per-conversation in-memory cache with timestamp
  const cacheRef = useRef<Map<string, { data: ChatSnapshot; timestamp: number }>>(new Map());
  const CACHE_TTL = 5 * 60 * 1000; // 5 minutes

  const applySnapshot = useCallback((snapshot: ChatSnapshot) => {
    setMessages(snapshot.messages ?? []);
    setPeerPresence(snapshot.peer ?? { online: false, last_seen_at: null, activity_visible: true });
    setPeerReadAt(snapshot.peer_read_at ?? null);
    setPeerTypingAt(snapshot.peer_typing_at ?? null);
    setError(null);
    setLoading(false);
    // Update cache
    cacheRef.current.set(conversationId, { data: snapshot, timestamp: Date.now() });
  }, [conversationId]);

  const load = useCallback(async () => {
    if (!backend || isDemo) return;
    // Check cache first
    const cached = cacheRef.current.get(conversationId);
    if (cached && Date.now() - cached.timestamp < CACHE_TTL) {
      applySnapshot(cached.data);
      return;
    }
    try {
      const snapshot = await fetchMessages(backend, conversationId);
      applySnapshot(snapshot);
    } catch (loadError) {
      // If cached data exists, use it even if stale
      if (cached) {
        applySnapshot(cached.data);
      } else {
        setError(loadError instanceof Error ? loadError.message : 'Could not load this conversation.');
        setLoading(false);
      }
    }
  }, [applySnapshot, backend, conversationId, isDemo]);

  // Initial load + watch for updates
  useEffect(() => {
    if (!backend || demoMessages) return;
    let active = true;
    void load();
    const watch = backend.watchQuery(api.messages.fetch_messages, {
      conversation_id: conversationId as Id<'conversations'>,
      limit: 300,
    });
    const unsubscribe = watch.onUpdate(() => {
      if (!active) return;
      try {
        const result = watch.localQueryResult();
        if (!result) return;
        applySnapshot(result as ChatSnapshot);
        onRead?.();
      } catch (watchError) {
        setError(watchError instanceof Error ? watchError.message : 'Could not load this conversation.');
        setLoading(false);
      }
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [applySnapshot, backend, conversationId, demoMessages, load, onRead]);

  const stopTyping = useCallback(() => {
    if (typingTimerRef.current) {
      clearTimeout(typingTimerRef.current);
      typingTimerRef.current = null;
    }
    if (!typingActiveRef.current) return;
    typingActiveRef.current = false;
    if (backend && !isDemo) {
      void setTyping(backend, conversationId, false).catch(() => undefined);
    }
  }, [conversationId, isDemo]);

  // Debounce typing writes: refresh at most every few seconds while the draft
  // keeps changing, and let the row expire if the composer goes quiet.
  const notifyTyping = useCallback(() => {
    if (!backend || isDemo) return;
    const now = Date.now();
    if (!typingActiveRef.current || now - typingSentAtRef.current > 3000) {
      typingActiveRef.current = true;
      typingSentAtRef.current = now;
      void setTyping(backend, conversationId, true).catch(() => undefined);
    }
    if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
    typingTimerRef.current = setTimeout(stopTyping, 3500);
  }, [conversationId, isDemo, stopTyping]);

  useEffect(() => () => stopTyping(), [stopTyping]);

  useEffect(() => {
    if (demoMessages) onRead?.();
  }, [demoMessages, onRead]);

  // Shared cards use the original post media through the authenticated B2
  // delivery path, never a copied file.
  useEffect(() => {
    if (!backend) return;
    const keys = messages.flatMap((message) => message.shared
      ? [message.shared.media_storage_id, message.shared.thumbnail_storage_id]
      : []);
    if (keys.length === 0) return;
    let active = true;
    void createSignedUrls(backend, 'post-media', keys)
      .then((urls) => { if (active) setSharedMedia((current) => ({ ...current, ...urls })); })
      .catch(() => undefined);
    return () => { active = false; };
  }, [messages]);

  // Follow the newest message when the reader is already at the bottom, and
  // keep the composer in view when the keyboard opens (Android resize mode
  // already shrinks the window, so the list only needs to re-anchor).
  useEffect(() => {
    if (messages.length === 0 || !nearBottomRef.current) return;
    const frame = requestAnimationFrame(() => scrollRef.current?.scrollToEnd({ animated: true }));
    return () => cancelAnimationFrame(frame);
  }, [messages.length]);
  useEffect(() => {
    if (!keyboard.visible || !nearBottomRef.current) return;
    const timer = setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 60);
    return () => clearTimeout(timer);
  }, [keyboard.visible]);
  // Android: once the composer has been lifted, re-anchor the newest message.
  useEffect(() => {
    if (androidKeyboardHeight <= 0) return;
    const timer = setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 90);
    return () => clearTimeout(timer);
  }, [androidKeyboardHeight]);

  const canModifyMessage = (message: Message) =>
    message.sender_id === me
    && message.kind !== 'unsent'
    && Date.now() - new Date(message.created_at).getTime() <= MODIFY_WINDOW_MS;

  const selectReply = (message: Message) => {
    if (editing) {
      setEditing(null);
      setText('');
    }
    setReplying(message);
    setActionMessage(null);
    setTimeout(() => inputRef.current?.focus(), 0);
  };

  const cancelReply = () => setReplying(null);

  const startEdit = (message: Message) => {
    if (!canModifyMessage(message)) return;
    setEditing(message);
    setReplying(null);
    setActionMessage(null);
    setText(message.body ?? '');
    setTimeout(() => inputRef.current?.focus(), 0);
  };

  const cancelEdit = () => {
    setEditing(null);
    setText('');
  };

  /** Optimistic reaction toggle, then reconcile with the backend totals. */
  const reactToMessage = async (message: Message, emoji: string) => {
    const previous = message.reactions ?? [];
    const optimistic = nextReactionState(previous, emoji);
    setMessages((current) => current.map((item) => (
      item.id === message.id ? { ...item, reactions: optimistic } : item
    )));
    setActionMessage(null);
    if (isDemo || !backend) return;
    try {
      const reactions = await toggleMessageReaction(backend, message.id, emoji);
      setMessages((current) => current.map((item) => (
        item.id === message.id ? { ...item, reactions } : item
      )));
    } catch (reactionError) {
      setMessages((current) => current.map((item) => (
        item.id === message.id ? { ...item, reactions: previous } : item
      )));
      setNotice(reactionError instanceof Error ? reactionError.message : 'Could not update that reaction.');
    }
  };

  const scrollToOriginal = (reply: MessageReply) => {
    if (!reply.available) {
      setNotice('Original message unavailable');
      return;
    }
    const y = rowOffsetsRef.current[reply.message_id];
    if (typeof y !== 'number') {
      setNotice('The original message is not loaded yet.');
      return;
    }
    scrollRef.current?.scrollTo({ y: Math.max(0, y - 12), animated: true });
  };

  const send = async () => {
    const body = text.trim();
    if (!body || sending || sendingRef.current) return;
    stopTyping();
    if (body.length > 4000) {
      setNotice('Messages can be up to 4,000 characters.');
      return;
    }
    const replyTarget = replying;
    setEmojiOpen(false);
    setNotice(null);

    if (editing) {
      const target = editing;
      sendingRef.current = true;
      setSending(true);
      const editedAt = new Date().toISOString();
      if (isDemo || !backend) {
        setMessages((current) => current.map((item) => (
          item.id === target.id ? { ...item, body, edited_at: editedAt } : item
        )));
        setEditing(null);
        setText('');
        sendingRef.current = false;
        setSending(false);
        setNotice('Message edited.');
        return;
      }
      try {
        const saved = await editMessage(backend, target.id, body);
        setMessages((current) => current.map((item) => (
          item.id === target.id ? { ...item, ...saved } : item
        )));
        setEditing(null);
        setText('');
        setNotice('Message edited.');
      } catch (editError) {
        setNotice(editError instanceof Error ? editError.message : 'Could not edit that message.');
      } finally {
        sendingRef.current = false;
        setSending(false);
      }
      return;
    }

    setText('');
    sendingRef.current = true;
    const createdAt = new Date().toISOString();
    const optimisticReply: MessageReply | null = replyTarget
      ? {
          message_id: replyTarget.id,
          sender_id: replyTarget.sender_id,
          sender_name: replyTarget.sender_id === me ? 'You' : peer.name,
          snippet: replySnippet(replyTarget),
          kind: replyTarget.kind ?? 'text',
          available: replyTarget.kind !== 'unsent',
        }
      : null;

    if (isDemo || !backend) {
      setMessages((current) => [...current, { id: `demo-${Date.now()}`, sender_id: me, body, created_at: createdAt, reply: optimisticReply }]);
      setReplying(null);
      onSent?.(body);
      sendingRef.current = false;
      return;
    }

    const retry = retryMessageRef.current?.body === body ? retryMessageRef.current : null;
    const clientMessageId = retry?.id ?? newClientMessageId();
    retryMessageRef.current = { body, id: clientMessageId };
    const tempId = `temp-${clientMessageId}`;
    setMessages((current) => [...current, { id: tempId, sender_id: me, body, created_at: createdAt, reply: optimisticReply }]);
    setReplying(null);
    setSending(true);
    try {
      const saved = await sendMessage(backend, conversationId, me, body, clientMessageId, replyTarget?.id ?? null);
      retryMessageRef.current = null;
      // The live subscription may already have delivered the saved message.
      // Replace the optimistic row without creating a duplicate key.
      setMessages((current) => {
        const withoutOptimistic = current.filter((message) => message.id !== tempId);
        if (withoutOptimistic.some((message) => message.id === saved.id)) return withoutOptimistic;
        return [...withoutOptimistic, saved];
      });
      onSent?.(body);
    } catch (sendError) {
      setMessages((current) => current.filter((message) => message.id !== tempId));
      setText(body);
      if (replyTarget) setReplying(replyTarget);
      setNotice(sendError instanceof Error ? sendError.message : 'Could not send that message.');
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  };

  const again = async () => {
    setError(null);
    setLoading(true);
    try {
      await load();
      onRead?.();
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Could not load this conversation.');
    } finally {
      setLoading(false);
    }
  };

  const copyMessage = async (message: Message) => {
    const text = message.body?.trim();
    if (!text) return;
    await Clipboard.setStringAsync(text);
    setActionMessage(null);
    setNotice('Message copied.');
  };

  const deleteForMe = async (message: Message) => {
    setActionMessage(null);
    if (isDemo || !backend) {
      setMessages((current) => current.filter((item) => item.id !== message.id));
      return;
    }
    try {
      await deleteMessageForMe(backend, message.id);
      setMessages((current) => current.filter((item) => item.id !== message.id));
    } catch (deleteError) {
      setNotice(deleteError instanceof Error ? deleteError.message : 'Could not delete that message.');
    }
  };

  const doUnsend = async (message: Message) => {
    if (actionBusy) return;
    setActionBusy(true);
    try {
      if (isDemo || !backend) {
        setMessages((current) => current.map((item) => item.id === message.id
          ? { ...item, body: '', shared: null, kind: 'unsent' as const }
          : item));
      } else {
        await unsendMessage(backend, message.id);
      }
      setConfirmUnsend(null);
    } catch (unsendError) {
      setNotice(unsendError instanceof Error ? unsendError.message : 'Could not unsend that message.');
    } finally {
      setActionBusy(false);
    }
  };

  const lastMineId = (() => {
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      if (messages[index].sender_id === me) return messages[index].id;
    }
    return null;
  })();
  const activityLine = demoMessages
    ? peer.username ? `@${peer.username}` : 'Conversation'
    : presenceLabel({
        online: isPresenceOnline(peerPresence.last_seen_at, now),
        lastSeenAt: peerPresence.last_seen_at,
        activityVisible: peerPresence.activity_visible,
        typing: peerTyping,
      });

  const editingBar = editing ? (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        marginHorizontal: 12,
        marginBottom: 2,
        paddingVertical: 8,
        paddingLeft: 10,
        paddingRight: 4,
        borderRadius: 12,
        borderLeftWidth: 3,
        borderLeftColor: colors.accent,
        backgroundColor: colors.backgroundAlt,
      }}
    >
      <Feather name="edit-2" size={14} color={colors.accent} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={1} style={[type.smallMedium, { color: colors.ink }]}>Editing message</Text>
        <Text numberOfLines={1} style={[type.small, { color: colors.muted, fontSize: 10 }]}>
          {editing.body || 'Message'}
        </Text>
      </View>
      <Pressable
        onPress={cancelEdit}
        accessibilityRole="button"
        accessibilityLabel="Cancel editing"
        style={{ width: 36, height: 36, borderRadius: 12, alignItems: 'center', justifyContent: 'center' }}
      >
        <Feather name="x" size={16} color={colors.muted} />
      </Pressable>
    </View>
  ) : null;

  const replyBar = replying ? (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        marginHorizontal: 12,
        marginBottom: 2,
        paddingVertical: 8,
        paddingLeft: 10,
        paddingRight: 4,
        borderRadius: 12,
        borderLeftWidth: 3,
        borderLeftColor: activeTheme.color,
        backgroundColor: colors.backgroundAlt,
      }}
    >
      <Feather name="corner-up-left" size={14} color={activeTheme.color} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={1} style={[type.smallMedium, { color: colors.ink }]}>
          {replying.sender_id === me ? 'Replying to yourself' : `Replying to ${displayName}`}
        </Text>
        <Text numberOfLines={1} style={[type.small, { color: colors.muted, fontSize: 10 }]}>
          {replySnippet(replying)}
        </Text>
      </View>
      <Pressable
        onPress={cancelReply}
        accessibilityRole="button"
        accessibilityLabel="Cancel reply"
        style={{ width: 36, height: 36, borderRadius: 12, alignItems: 'center', justifyContent: 'center' }}
      >
        <Feather name="x" size={16} color={colors.muted} />
      </Pressable>
    </View>
  ) : null;

  const inputBar = (
    <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 7, paddingHorizontal: 12, paddingTop: 10, paddingBottom: composerBottomPadding, borderTopWidth: 1, borderTopColor: colors.line, backgroundColor: colors.surface }}>
      <Pressable
        onPress={() => setEmojiOpen((open) => !open)}
        accessibilityLabel="Add an emoji"
        style={{ width: 38, height: 38, borderRadius: 13, alignItems: 'center', justifyContent: 'center', backgroundColor: emojiOpen ? colors.accentSoft : colors.backgroundAlt }}
      >
        <Feather name="smile" size={17} color={emojiOpen ? colors.accent : colors.muted} />
      </Pressable>
      <TextInput
        ref={inputRef as never}
        {...pointerProps}
        {...compositionProps}
        value={text}
        onChangeText={(value) => {
          setText(value);
          if (notice) setNotice(null);
          if (value.trim()) notifyTyping();
          else stopTyping();
        }}
        placeholder={editing ? 'Edit your message…' : 'Write a message…'}
        placeholderTextColor={colors.mutedLight}
        multiline
        maxLength={4000}
        onSubmitEditing={() => {
          if (Platform.OS !== 'web' && !sending && text.trim()) void send();
        }}
        onFocus={(event) => setKeyboardFocus(isKeyboardFocus(event))}
        onBlur={() => {
          setKeyboardFocus(false);
          setPointerFocus(false);
          setComposing(false);
        }}
        onKeyPress={(event) => {
          if (Platform.OS !== 'web' || composing) return;
          const native = event.nativeEvent as unknown as { key?: string; shiftKey?: boolean; isComposing?: boolean };
          if (native.key === 'Enter' && !native.shiftKey && !native.isComposing) {
            (event as unknown as { preventDefault?: () => void }).preventDefault?.();
            if (!sending && text.trim()) void send();
          }
        }}
        style={[
          type.small,
          surfaceTransition(),
          {
            flex: 1,
            minHeight: 38,
            maxHeight: 110,
            color: colors.ink,
            backgroundColor: colors.backgroundAlt,
            borderRadius: 14,
            borderWidth: 1,
            borderColor: showKeyboardRing ? colors.focus : colors.line,
            paddingHorizontal: 12,
            paddingVertical: 9,
            textAlignVertical: 'top',
            outlineStyle: 'solid' as const,
            outlineWidth: showKeyboardRing ? 2 : 0,
            outlineColor: showKeyboardRing ? colors.focus : 'transparent',
            outlineOffset: 2,
          },
        ]}
      />
      <PressableScale onPress={() => void send()} disabled={!text.trim() || sending} accessibilityLabel="Send message">
        <View style={{ width: 40, height: 40, borderRadius: 14, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center', opacity: !text.trim() ? 0.45 : 1 }}>
          {sending ? <ActivityIndicator size="small" color={colors.accentContrast} /> : <Feather name="arrow-up" size={18} color={colors.accentContrast} />}
        </View>
      </PressableScale>
    </View>
  );

  const content = (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: colors.surface, minHeight: 0 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: colors.line, backgroundColor: colors.surface }}>
        {onBack ? (
          <Pressable onPress={onBack} accessibilityLabel="Back to messages" style={{ width: 36, height: 36, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.backgroundAlt }}>
            <Feather name="chevron-left" size={20} color={colors.ink} />
          </Pressable>
        ) : null}
        <Avatar uri={peer.avatarUrl} name={displayName} size={40} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <SemanticHeading level={2} numberOfLines={1} style={[type.smallMedium, { color: colors.ink }]}>{displayName}</SemanticHeading>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
            {!demoMessages ? (
              <View
                style={{
                  width: 6,
                  height: 6,
                  borderRadius: 3,
                  backgroundColor: peerTyping ? activeTheme.color : isPresenceOnline(peerPresence.last_seen_at, now) ? colors.success : colors.mutedLight,
                }}
              />
            ) : null}
            <Text numberOfLines={1} style={[type.small, { color: peerTyping ? activeTheme.color : colors.muted, fontSize: 10 }]}>
              {activityLine}
            </Text>
          </View>
        </View>
        {!isDemo && !demoMessages && backend && userId && (
          <View style={{ flexDirection: 'row', gap: 4 }}>
            <PressableScale
              onPress={() => void beginCall('audio')}
              disabled={!isSupported || callBusy || Boolean(activeCall)}
              accessibilityLabel="Voice call"
              style={{ width: 36, height: 36, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.backgroundAlt }}
            >
              <Feather name="phone" size={18} color={colors.success} />
            </PressableScale>
            <PressableScale
              onPress={() => void beginCall('video')}
              disabled={!isSupported || callBusy || Boolean(activeCall)}
              accessibilityLabel="Video call"
              style={{ width: 36, height: 36, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.backgroundAlt }}
            >
              <Feather name="video" size={18} color={colors.accent} />
            </PressableScale>
          </View>
        )}
        {__DEV__ && (
          <PressableScale
            onPress={openSettings}
            accessibilityLabel="Chat settings"
            style={{ width: 36, height: 36, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.backgroundAlt }}
          >
            <Feather name="more-vertical" size={18} color={colors.inkSoft} />
          </PressableScale>
        )}
        <Feather name="lock" size={13} color={colors.mutedLight} />
      </View>

      {loading ? (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10 }}>
          <ActivityIndicator color={colors.accent} />
          <Text style={[type.small, { color: colors.muted }]}>Loading messages…</Text>
        </View>

      ) : error ? (
        <View style={{ flex: 1, justifyContent: 'center', padding: 20, gap: 12 }}>
          <ErrorState message={error} onRetry={() => void again()} />
        </View>
      ) : messages.length === 0 ? (
        <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', padding: 20 }}>
          <EmptyState
            icon="message-circle"
            title="Say hello."
            description="This is the beginning of your conversation. Keep it kind and keep it yours."
          />
        </View>
      ) : (
        <ScrollView
          ref={scrollRef}
          style={{ flex: 1 }}
          contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 12, paddingBottom: 16, gap: 3, flexGrow: 1 }}
          showsVerticalScrollIndicator={false}
          onScroll={(event) => {
            const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
            nearBottomRef.current = contentSize.height - contentOffset.y - layoutMeasurement.height < 80;
          }}
          scrollEventThrottle={16}
          onContentSizeChange={() => {
            if (nearBottomRef.current) scrollRef.current?.scrollToEnd({ animated: true });
          }}
        >
          {messages.map((message, index) => {
            const mine = message.sender_id === me;
            const previous = messages[index - 1];
            const newDay = !previous || messageDay(previous.created_at) !== messageDay(message.created_at);
            const grouped = Boolean(previous && previous.sender_id === message.sender_id && !newDay);
            return (
              <View
                key={message.id}
                onLayout={(event) => {
                  rowOffsetsRef.current[message.id] = event.nativeEvent.layout.y;
                }}
              >
                {newDay ? (
                  <View style={{ alignItems: 'center', marginVertical: 12 }}>
                    <Text style={[type.tiny, { color: colors.mutedLight, fontSize: 8, backgroundColor: colors.backgroundAlt, borderRadius: 8, paddingHorizontal: 9, paddingVertical: 4 }]}>
                      {messageDay(message.created_at)}
                    </Text>
                  </View>
                ) : null}
                <View
                  {...(Platform.OS === 'web'
                    ? ({
                        onContextMenu: (event: { preventDefault?: () => void }) => {
                          event.preventDefault?.();
                          setActionMessage(message);
                        },
                      } as never)
                    : {})}
                  onMouseEnter={Platform.OS === 'web' ? () => setHoveredId(message.id) : undefined}
                  onMouseLeave={Platform.OS === 'web' ? () => setHoveredId((current) => (current === message.id ? null : current)) : undefined}
                  style={{ flexDirection: 'row', justifyContent: mine ? 'flex-end' : 'flex-start', gap: 7, marginTop: grouped ? 2 : 8, alignItems: 'flex-end' }}
                >
                  {!mine ? (
                    grouped ? <View style={{ width: 26 }} /> : <Avatar uri={peer.avatarUrl} name={peer.name} size={26} />
                  ) : null}
                  {mine && hoveredId === message.id ? (
                    <HoverReplyButton label="Reply to this message" onPress={() => selectReply(message)} />
                  ) : null}
                  <View style={{ maxWidth: message.shared ? Math.min(300, width * 0.72) : '78%' }}>
                    {message.kind === 'unsent' ? (
                      <Pressable
                        onLongPress={() => setActionMessage(message)}
                        delayLongPress={350}
                        accessibilityLabel="Unsent message"
                        accessibilityHint="Long press for message actions"
                        style={{ borderWidth: 1, borderStyle: 'dashed', borderColor: colors.lineStrong, borderRadius: 16, paddingHorizontal: 13, paddingVertical: 8, backgroundColor: colors.backgroundAlt }}
                      >
                        <Text style={[type.small, { color: colors.mutedLight, fontStyle: 'italic', fontSize: 10 }]}>Message unsent</Text>
                      </Pressable>
                    ) : (
                      <SwipeToReply onReply={() => selectReply(message)}>
                      <Pressable
                        onLongPress={() => setActionMessage(message)}
                        delayLongPress={350}
                        accessibilityLabel={message.shared ? 'Shared content' : 'Message'}
                        accessibilityHint="Long press for message actions"
                        accessibilityActions={[{ name: 'reply', label: 'Reply' }]}
                        onAccessibilityAction={(event) => {
                          if (event.nativeEvent.actionName === 'reply') selectReply(message);
                        }}
                        style={{
                          backgroundColor: message.shared ? colors.surface : mine ? activeTheme.color : colors.backgroundAlt,
                          borderRadius: 18,
                          borderBottomRightRadius: mine ? 6 : 18,
                          borderBottomLeftRadius: mine ? 18 : 6,
                          paddingHorizontal: message.shared ? 7 : 13,
                          paddingVertical: message.shared ? 7 : 9,
                          borderWidth: mine && !message.shared ? 0 : 1,
                          borderColor: colors.line,
                          gap: 6,
                        }}
                      >
                        {message.reply ? (
                          <QuotedMessage
                            reply={message.reply}
                            mine={mine}
                            onPress={() => scrollToOriginal(message.reply as MessageReply)}
                          />
                        ) : null}
                        {message.body ? (
                          <Text style={[type.small, { color: message.shared ? colors.ink : mine ? activeTheme.contrast : colors.ink, flexShrink: 1, paddingHorizontal: message.shared ? 6 : 0, paddingTop: message.shared ? 4 : 0 }]}>{message.body}</Text>
                        ) : null}
                        {message.shared ? (
                          <SharedMessageCard
                            shared={message.shared}
                            mediaUrl={sharedMedia[message.shared.media_storage_id] ?? null}
                            posterUrl={message.shared.thumbnail_storage_id ? sharedMedia[message.shared.thumbnail_storage_id] ?? null : null}
                          />
                        ) : message.kind === 'shared_post' || message.kind === 'shared_reel' ? (
                          <View style={{ alignItems: 'center', gap: 5, padding: 14 }}>
                            <Feather name="slash" size={16} color={colors.muted} />
                            <Text style={[type.small, { color: colors.muted, fontSize: 10, textAlign: 'center' }]}>This content is no longer available.</Text>
                          </View>
                        ) : null}
                      </Pressable>
                      </SwipeToReply>
                    )}
                    {message.reactions && message.reactions.length > 0 ? (
                      <View
                        style={{
                          flexDirection: 'row',
                          flexWrap: 'wrap',
                          gap: 4,
                          marginTop: -7,
                          marginBottom: 2,
                          paddingHorizontal: 6,
                          alignSelf: mine ? 'flex-end' : 'flex-start',
                          zIndex: 2,
                        }}
                      >
                        {message.reactions.map((reaction) => (
                          <Pressable
                            key={reaction.emoji}
                            onPress={() => void reactToMessage(message, reaction.emoji)}
                            accessibilityRole="button"
                            accessibilityLabel={`React with ${reaction.emoji}`}
                            accessibilityState={{ selected: reaction.mine }}
                            style={{
                              flexDirection: 'row',
                              alignItems: 'center',
                              gap: 2,
                              paddingHorizontal: 6,
                              paddingVertical: 2,
                              borderRadius: 999,
                              borderWidth: 1,
                              borderColor: reaction.mine ? activeTheme.color : colors.line,
                              backgroundColor: colors.surface,
                            }}
                          >
                            <Text style={{ fontSize: 11 }}>{reaction.emoji}</Text>
                            {reaction.count > 1 ? (
                              <Text style={[type.small, { fontSize: 9, color: colors.muted }]}>{reaction.count}</Text>
                            ) : null}
                          </Pressable>
                        ))}
                      </View>
                    ) : null}
                    {!mine && hoveredId === message.id ? (
                      <HoverReplyButton label={`Reply to ${peer.name}`} onPress={() => selectReply(message)} />
                    ) : null}
                    <Text style={[type.small, { color: colors.mutedLight, fontSize: 8, marginTop: 3, textAlign: mine ? 'right' : 'left' }]}>
                      {messageTime(message.created_at)}
                      {message.edited_at && message.kind !== 'unsent' ? ' · Edited' : ''}
                      {mine && message.kind !== 'unsent'
                        ? ` · ${message.id.startsWith('temp-')
                            ? 'Sending…'
                            : message.id === lastMineId
                              ? readReceiptLabel(message.created_at, peerReadAt)
                              : 'Sent'}`
                        : ''}
                    </Text>
                  </View>
                </View>
              </View>
            );
          })}
        </ScrollView>
      )}

      {notice ? <View style={{ paddingHorizontal: 14, paddingBottom: 6 }}><Notice text={notice} tone="error" /></View> : null}

      {emojiOpen ? (
        <View style={{ flexDirection: 'row', gap: 4, paddingHorizontal: 14, paddingBottom: 8, flexWrap: 'wrap' }}>
          {EMOJIS.map((emoji) => (
            <Pressable
              key={emoji}
              onPress={() => { setText((value) => `${value}${emoji}`); setEmojiOpen(false); }}
              accessibilityLabel={`Add ${emoji}`}
              style={{ width: 34, height: 34, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.backgroundAlt }}
            >
              <Text style={{ fontSize: 16 }}>{emoji}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}

      {editingBar}

      {replyBar}

      {inputBar}

      <Modal
        visible={Boolean(actionMessage)}
        transparent
        animationType="fade"
        onRequestClose={() => setActionMessage(null)}
      >
        <View style={{ flex: 1, backgroundColor: 'rgba(12,10,14,0.5)', justifyContent: width < 720 ? 'flex-end' : 'center', padding: 16 }}>
          <Pressable style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }} onPress={() => setActionMessage(null)} accessibilityLabel="Close message options" />
          <View
            style={{
              width: '100%',
              maxWidth: 380,
              alignSelf: 'center',
              backgroundColor: colors.surface,
              borderRadius: 22,
              borderWidth: 1,
              borderColor: colors.line,
              padding: 8,
              paddingBottom: Math.max(insets.bottom, 8),
              gap: 2,
            }}
          >
            {actionMessage && actionMessage.kind !== 'unsent' ? (
              <>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 4, paddingTop: 4, paddingBottom: 8, gap: 2 }}>
                  {REACTIONS.map((emoji) => {
                    const active = Boolean(actionMessage.reactions?.some((reaction) => reaction.emoji === emoji && reaction.mine));
                    return (
                      <Pressable
                        key={emoji}
                        onPress={() => void reactToMessage(actionMessage, emoji)}
                        accessibilityRole="button"
                        accessibilityLabel={`React with ${emoji}`}
                        accessibilityState={{ selected: active }}
                        style={{
                          width: 44,
                          height: 44,
                          borderRadius: 14,
                          alignItems: 'center',
                          justifyContent: 'center',
                          backgroundColor: active ? colors.accentSoft : colors.backgroundAlt,
                        }}
                      >
                        <Text style={{ fontSize: 21 }}>{emoji}</Text>
                      </Pressable>
                    );
                  })}
                </View>
                <View style={{ height: 1, backgroundColor: colors.line, marginBottom: 4 }} />
              </>
            ) : null}
            <View style={{ paddingHorizontal: 12, paddingVertical: 9 }}>
              <Text style={[type.smallMedium, { color: colors.ink }]}>Message options</Text>
              <Text numberOfLines={1} style={[type.small, { color: colors.muted, fontSize: 10 }]}>
                {actionMessage?.kind === 'unsent'
                  ? 'Message unsent'
                  : actionMessage?.shared
                    ? actionMessage.body || (actionMessage.shared.media_type === 'video' ? 'Shared Reel' : 'Shared post')
                    : actionMessage?.body}
              </Text>
            </View>
            {actionMessage && actionMessage.kind !== 'unsent' ? (
              <MenuItem icon="corner-up-left" label="Reply" onPress={() => actionMessage && selectReply(actionMessage)} />
            ) : null}
            {actionMessage?.body?.trim() ? (
              <MenuItem icon="copy" label="Copy text" onPress={() => actionMessage && void copyMessage(actionMessage)} />
            ) : null}
            {actionMessage && canModifyMessage(actionMessage) && (actionMessage.kind === 'text' || !actionMessage.kind) ? (
              <MenuItem
                icon="edit-2"
                label="Edit"
                onPress={() => actionMessage && startEdit(actionMessage)}
              />
            ) : null}
            {actionMessage && canModifyMessage(actionMessage) ? (
              <MenuItem
                icon="rotate-ccw"
                label="Unsend"
                destructive
                onPress={() => {
                  const message = actionMessage;
                  setActionMessage(null);
                  setConfirmUnsend(message);
                }}
              />
            ) : null}
            <MenuItem
              icon="trash-2"
              label="Delete for me"
              destructive
              onPress={() => actionMessage && void deleteForMe(actionMessage)}
            />
            <MenuItem icon="x" label="Cancel" onPress={() => setActionMessage(null)} />
          </View>
        </View>
      </Modal>

      <Dialog
        visible={Boolean(confirmUnsend)}
        title="Unsend this message?"
        message="It will be removed for everyone in this conversation. The original text or shared content cannot be recovered."
        confirmLabel={actionBusy ? 'Unsending…' : 'Unsend'}
        cancelLabel="Keep message"
        destructive
        loading={actionBusy}
        onConfirm={() => confirmUnsend && void doUnsend(confirmUnsend)}
        onCancel={() => setConfirmUnsend(null)}
      />

      <Modal
        visible={settingsOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setSettingsOpen(false)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={{
            flex: 1,
            backgroundColor: 'rgba(12,10,14,0.5)',
            justifyContent: width < 720 ? 'flex-end' : 'center',
            padding: 16,
          }}
        >
          <Pressable
            style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}
            onPress={() => setSettingsOpen(false)}
            accessibilityLabel="Close chat settings"
          />
          <View
            style={{
              width: '100%',
              maxWidth: 380,
              alignSelf: 'center',
              backgroundColor: colors.surface,
              borderRadius: 22,
              borderWidth: 1,
              borderColor: colors.line,
              padding: 18,
              paddingBottom: Math.max(insets.bottom, 18),
              gap: 14,
            }}
          >
            <View style={{ gap: 3 }}>
              <Text style={[type.h3, { color: colors.ink }]}>Chat settings</Text>
              <Text style={[type.small, { color: colors.muted, fontSize: 11 }]}>
                Personal to this conversation and this device.
              </Text>
            </View>
            <View style={{ gap: 6 }}>
              <Text style={[type.tiny, { color: colors.muted }]}>NICKNAME</Text>
              <TextInput
                value={nicknameDraft}
                onChangeText={setNicknameDraft}
                placeholder={peer.name}
                placeholderTextColor={colors.mutedLight}
                maxLength={40}
                style={[
                  type.small,
                  {
                    color: colors.ink,
                    backgroundColor: colors.backgroundAlt,
                    borderRadius: 12,
                    borderWidth: 1,
                    borderColor: colors.line,
                    paddingHorizontal: 12,
                    paddingVertical: 9,
                  },
                ]}
              />
            </View>
            <View style={{ gap: 8 }}>
              <Text style={[type.tiny, { color: colors.muted }]}>CHAT THEME</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {CHAT_THEMES.map((theme) => {
                  const selected = theme.id === themeDraft;
                  return (
                    <Pressable
                      key={theme.id}
                      onPress={() => setThemeDraft(theme.id)}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      accessibilityLabel={`${theme.label} chat theme`}
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 6,
                        paddingHorizontal: 10,
                        paddingVertical: 7,
                        borderRadius: 999,
                        borderWidth: 1,
                        borderColor: selected ? theme.color : colors.line,
                        backgroundColor: selected ? colors.backgroundAlt : 'transparent',
                      }}
                    >
                      <View style={{ width: 14, height: 14, borderRadius: 7, backgroundColor: theme.color }} />
                      <Text style={[type.small, { color: selected ? colors.ink : colors.muted, fontSize: 10 }]}>
                        {theme.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 2 }}>
              <Pressable
                onPress={resetSettings}
                accessibilityRole="button"
                style={{ flex: 1, alignItems: 'center', paddingVertical: 11, borderRadius: 12, backgroundColor: colors.backgroundAlt }}
              >
                <Text style={[type.smallMedium, { color: colors.muted }]}>Reset</Text>
              </Pressable>
              <Pressable
                onPress={saveSettings}
                accessibilityRole="button"
                style={{ flex: 1, alignItems: 'center', paddingVertical: 11, borderRadius: 12, backgroundColor: activeTheme.color }}
              >
                <Text style={[type.smallMedium, { color: activeTheme.contrast }]}>Done</Text>
              </Pressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
  );

  if (Platform.OS === 'web') return content;
  if (Platform.OS === 'android') {
    // Android edge-to-edge does not reliably resize the window for the
    // keyboard, so the explicit keyboard listener owns the lift. 16dp of the
    // IME sits under the system navigation area on several devices, so add the
    // bottom inset and a small breathing gap; otherwise the composer's last
    // line is clipped by the keyboard's top edge.
    return (
      <View
        style={{
          flex: 1,
          backgroundColor: colors.surface,
          paddingBottom:
            androidKeyboardHeight > 0
              ? androidKeyboardHeight + Math.max(insets.bottom, 0) + 12
              : 0,
        }}
      >
        {content}
      </View>
    );
  }
  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: colors.surface }}
      behavior="padding"
      keyboardVerticalOffset={0}
    >
      {content}
    </KeyboardAvoidingView>
  );
}

/**
 * Swipe a bubble left to select it for reply. The pan only claims horizontal
 * movement that is clearly larger than the vertical movement, so scrolling the
 * thread never gets blocked.
 */
function SwipeToReply({ children, onReply }: { children: ReactNode; onReply: () => void }) {
  const { colors } = useTheme();
  // Animated values live in state so they keep one identity without being read
  // from a ref during render.
  const [translateX] = useState(() => new Animated.Value(0));
  const [progress] = useState(() => new Animated.Value(0));
  const onReplyRef = useRef(onReply);
  const armedRef = useRef(false);
  const [armed, setArmed] = useState(false);

  useEffect(() => {
    onReplyRef.current = onReply;
  }, [onReply]);

  // The responder reads refs only from its gesture handlers, which run after
  // render.
  // eslint-disable-next-line react-hooks/refs
  const [responder] = useState(() => {
    const setArmedState = (next: boolean) => {
      if (armedRef.current === next) return;
      armedRef.current = next;
      setArmed(next);
    };
    const settle = (fire: boolean) => {
      if (fire) onReplyRef.current();
      setArmedState(false);
      Animated.parallel([
        Animated.spring(translateX, {
          toValue: 0,
          useNativeDriver: Platform.OS !== 'web',
          bounciness: 4,
          speed: 18,
        }),
        Animated.timing(progress, { toValue: 0, duration: 120, useNativeDriver: Platform.OS !== 'web' }),
      ]).start();
    };
    return PanResponder.create({
      onMoveShouldSetPanResponder: (_event, gesture) =>
        gesture.dx < -12 && Math.abs(gesture.dx) > Math.abs(gesture.dy) * 1.4,
      onPanResponderMove: (_event, gesture) => {
        const dx = Math.max(-96, Math.min(0, gesture.dx));
        translateX.setValue(dx);
        progress.setValue(Math.min(1, Math.abs(dx) / REPLY_SWIPE_THRESHOLD));
        setArmedState(dx <= -REPLY_SWIPE_THRESHOLD);
      },
      onPanResponderRelease: (_event, gesture) => settle(gesture.dx <= -REPLY_SWIPE_THRESHOLD),
      onPanResponderTerminate: () => settle(false),
      onPanResponderTerminationRequest: () => true,
    });
  });

  const scale = progress.interpolate({ inputRange: [0, 1], outputRange: [0.7, 1] });

  return (
    <View style={{ position: 'relative' }}>
      <Animated.View {...responder.panHandlers} style={{ transform: [{ translateX }] }}>
        {children}
      </Animated.View>
      <Animated.View
        pointerEvents="none"
        style={{
          position: 'absolute',
          right: -2,
          top: '50%',
          marginTop: -16,
          width: 32,
          height: 32,
          borderRadius: 16,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: colors.backgroundAlt,
          opacity: progress,
          transform: [{ scale }],
        }}
      >
        <Feather name="corner-up-left" size={16} color={armed ? colors.accent : colors.muted} />
      </Animated.View>
    </View>
  );
}

/** Mouse-only "Reply" affordance shown while a bubble is hovered. */
function HoverReplyButton({
  label,
  onPress,
}: {
  label: string;
  onPress: () => void;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={{
        width: 30,
        height: 30,
        borderRadius: 10,
        alignItems: 'center',
        justifyContent: 'center',
        marginBottom: 2,
        alignSelf: 'flex-end',
        backgroundColor: colors.backgroundAlt,
      }}
    >
      <Feather name="corner-up-left" size={14} color={colors.muted} />
    </Pressable>
  );
}

/** Compact quoted block above a message body. */
function QuotedMessage({
  reply,
  mine,
  onPress,
}: {
  reply: MessageReply;
  mine: boolean;
  onPress: () => void;
}) {
  const { colors, type } = useTheme();
  const accent = mine ? colors.accentContrast : colors.accent;
  const text = mine ? colors.accentContrast : colors.inkSoft;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`Quoted message from ${reply.sender_name}: ${reply.snippet}`}
      style={{
        flexDirection: 'row',
        gap: 7,
        paddingVertical: 5,
        paddingHorizontal: 8,
        borderRadius: 10,
        backgroundColor: mine ? 'rgba(255,255,255,0.18)' : colors.backgroundAlt,
      }}
    >
      <View style={{ width: 3, borderRadius: 2, backgroundColor: accent }} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={1} style={[type.smallMedium, { fontSize: 9, color: accent }]}>
          {reply.sender_name}
        </Text>
        <Text numberOfLines={2} style={[type.small, { fontSize: 10, color: text }]}>
          {reply.snippet}
        </Text>
      </View>
    </Pressable>
  );
}

function MenuItem({
  icon,
  label,
  onPress,
  destructive = false,
}: {
  icon: keyof typeof Feather.glyphMap;
  label: string;
  onPress: () => void;
  destructive?: boolean;
}) {
  const { colors, type } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        minHeight: 46,
        paddingHorizontal: 12,
        borderRadius: 12,
        backgroundColor: pressed ? colors.backgroundAlt : 'transparent',
      })}
    >
      <Feather name={icon} size={16} color={destructive ? colors.danger : colors.inkSoft} />
      <Text style={[type.smallMedium, { color: destructive ? colors.danger : colors.ink }]}>{label}</Text>
    </Pressable>
  );
}

function SharedMessageCard({
  shared,
  mediaUrl,
  posterUrl,
}: {
  shared: SharedContent;
  mediaUrl: string | null;
  posterUrl: string | null;
}) {
  const { colors, type } = useTheme();
  const isVideo = shared.media_type === 'video';
  const imageUrl = isVideo ? posterUrl : mediaUrl;
  const open = () => {
    router.push(isVideo ? reelyxHref(shared.id) : postHref(shared.id));
  };
  return (
    <Pressable onPress={open} accessibilityRole="button" accessibilityLabel={`Open shared ${isVideo ? 'Reel' : 'post'}`} style={{ borderRadius: 13, overflow: 'hidden', backgroundColor: colors.surfaceDeep }}>
      <View style={{ position: 'relative' }}>
        {imageUrl ? (
          <MediaImage uri={imageUrl} style={{ width: '100%', height: 178 }} contentFit="cover" transition={180} />
        ) : (
          <View style={{ width: '100%', height: 130, alignItems: 'center', justifyContent: 'center', gap: 6, backgroundColor: colors.ink }}>
            <Feather name={isVideo ? 'film' : 'image'} size={24} color={colors.surface} />
            <Text style={[type.small, { color: colors.surface, fontSize: 9, opacity: 0.8 }]}>
              {isVideo ? 'Reel preview' : 'Post preview'}
            </Text>
          </View>
        )}
        <View style={{ position: 'absolute', top: 8, left: 8, borderRadius: 8, paddingHorizontal: 7, paddingVertical: 3, backgroundColor: 'rgba(20,18,18,0.72)' }}>
          <Text style={{ fontFamily: 'PlusJakartaSans_700Bold', fontSize: 8, color: '#F5F1E9', letterSpacing: 0.4 }}>
            {isVideo ? 'REELYX' : 'POST'}
          </Text>
        </View>
      </View>
      <View style={{ padding: 9, gap: 5 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Avatar uri={shared.author?.avatar_url} name={shared.author?.display_name ?? 'TachiReel'} size={20} />
          <Text numberOfLines={1} style={[type.smallMedium, { color: colors.ink, fontSize: 10, flex: 1 }]}>
            {shared.author?.username ? `@${shared.author.username}` : shared.author?.display_name ?? 'TachiReel'}
          </Text>
          <Feather name="chevron-right" size={12} color={colors.muted} />
        </View>
        {shared.caption ? (
          <Text numberOfLines={2} style={[type.small, { color: colors.inkSoft, fontSize: 10 }]}>{shared.caption}</Text>
        ) : null}
      </View>
    </Pressable>
  );
}
