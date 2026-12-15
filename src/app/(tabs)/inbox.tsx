import { privatePageMetadata } from '../../lib/seo';
import { useCallback, useEffect, useState } from 'react';
import {
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { router } from 'expo-router';
import Feather from '@expo/vector-icons/Feather';
import { Avatar, ClayButton, ClayCard, ClayInput, Dialog, EmptyState, ErrorState, LoadingState, PageHeader, SearchField, PressableScale } from '../../components/ui';
import { ChatWindow } from '../../components/ChatWindow';
import { DEMO_CONVERSATIONS, DEMO_PEOPLE, isDemoMode } from '../../lib/demo-data';
import { fetchConversations, mapConversationRows, markConversationRead, startConversation, type Conversation } from '../../lib/messages';
import { fetchSuggestedPeople } from '../../lib/posts';
import { formatRelativeTime } from '../../lib/format';
import { useSession } from '../../lib/session';
import { readPreference, writePreference } from '../../lib/storage';
import { api, backend } from '../../lib/backend';
import { isPresenceOnline, isTypingRecent } from '../../lib/presence';
import { useTheme } from '../../theme/theme';
import { useCallContext } from '../../components/Call';
import type { Id } from '../../lib/backend';

type Person = { id: string; username: string; display_name: string; avatar_url: string | null };
type ReadMap = Record<string, string>;

export default function InboxScreen() {
  const { colors, type, radii } = useTheme();
  const { width } = useWindowDimensions();
  const { userId } = useSession();
  const { startCall, busy: callBusy, activeCall, isSupported } = useCallContext();
  const wide = width >= 1024;
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [readMap, setReadMap] = useState<ReadMap>({});
  const [composeOpen, setComposeOpen] = useState(false);
  const [people, setPeople] = useState<Person[]>([]);
  const [peopleLoading, setPeopleLoading] = useState(false);
  const [composeSearch, setComposeSearch] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const beginCall = async (conversationId: string, callType: 'audio' | 'video') => {
    try {
      await startCall(conversationId as Id<'conversations'>, callType);
    } catch (callError) {
      setNotice(callError instanceof Error ? callError.message : 'Could not start the call.');
    }
  };

  // Re-evaluate presence locally so a peer who stops heart-beating drops
  // offline even though no new Convex write arrives.
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const readKey = `tachireel.read.${userId ?? 'demo'}`;

  const load = useCallback(async () => {
    if (isDemoMode) {
      const mapped: Conversation[] = DEMO_CONVERSATIONS.map((conversation) => ({
        id: conversation.id,
        peerId: conversation.peer.id,
        name: conversation.peer.display_name,
        username: conversation.peer.username,
        avatarUrl: conversation.peer.avatar_url,
        lastMessage: conversation.last_message,
        lastMessageAt: conversation.last_message_at,
        lastSenderId: conversation.last_message.startsWith('You:') ? 'demo-me' : conversation.peer.id,
        unreadCount: conversation.last_message.startsWith('You:') ? 0 : 1,
        peerOnline: false,
        peerLastSeenAt: null,
        peerActivityVisible: true,
        peerTypingAt: null,
      }));
      setConversations(mapped);
      setSelectedId((current) => current ?? mapped[0]?.id ?? null);
      setError(null);
      return;
    }
    const client = backend;
    if (!client) throw new Error('Connect the TachiReel backend to load messages.');
    if (!userId) throw new Error('Log in to see your messages.');
    const rows = await fetchConversations(client, userId);
    setConversations(rows);
    setSelectedId((current) => (current && rows.some((row) => row.id === current) ? current : rows[0]?.id ?? null));
    setError(null);
  }, [userId]);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const stored = await readPreference(readKey);
        if (active && stored) {
          try {
            setReadMap(JSON.parse(stored) as ReadMap);
          } catch {
            setReadMap({});
          }
        }
        await load();
      } catch (loadError) {
        if (active) setError(loadError instanceof Error ? loadError.message : 'Could not load your messages.');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [load, readKey]);

  useEffect(() => {
    if (isDemoMode || !backend || !userId) return;
    const watch = backend.watchQuery(api.messages.get_my_conversations, {});
    const unsubscribe = watch.onUpdate(() => {
      try {
        const rows = watch.localQueryResult();
        if (!rows) return;
        const next = mapConversationRows(rows, userId);
        setConversations(next);
        setSelectedId((current) => current && next.some((row) => row.id === current) ? current : next[0]?.id ?? null);
        setError(null);
        setLoading(false);
      } catch (watchError) {
        setError(watchError instanceof Error ? watchError.message : 'Could not load your conversations.');
        setLoading(false);
      }
    });
    return unsubscribe;
  }, [userId]);

  const markRead = useCallback((id: string) => {
    if (!isDemoMode && backend) {
      void markConversationRead(backend, id).catch((readError) => {
        setNotice(readError instanceof Error ? readError.message : 'Could not update the conversation read status.');
      });
    }
    // Clear the row immediately so the Inbox tab badge drops as soon as the
    // conversation opens, instead of waiting for the next list refresh.
    setConversations((current) => current.map((conversation) => (
      conversation.id === id && conversation.unreadCount > 0
        ? { ...conversation, unreadCount: 0 }
        : conversation
    )));
    setReadMap((current) => {
      if (current[id]) return current;
      const next = { ...current, [id]: new Date().toISOString() };
      void writePreference(readKey, JSON.stringify(next));
      return next;
    });
  }, [readKey]);

  const refresh = async () => {
    setRefreshing(true);
    try {
      await load();
    } catch (loadError) {
      setNotice(loadError instanceof Error ? loadError.message : 'Could not refresh messages.');
    } finally {
      setRefreshing(false);
    }
  };

  const openCompose = async () => {
    setComposeOpen(true);
    setComposeSearch('');
    setPeopleLoading(true);
    try {
      if (isDemoMode) {
        setPeople(DEMO_PEOPLE);
      } else if (backend && userId) {
        setPeople(await fetchSuggestedPeople(backend, userId, 12));
      }
    } catch {
      setNotice('Could not load people right now.');
    } finally {
      setPeopleLoading(false);
    }
  };

  const startWith = async (person: Person) => {
    setComposeOpen(false);
    if (isDemoMode) {
      const existing = conversations.find((conversation) => conversation.peerId === person.id);
      if (existing) {
        setSelectedId(existing.id);
        if (!wide) router.push({ pathname: '/(tabs)/chat/[id]', params: { id: existing.id } });
        return;
      }
      const id = `demo-new-${person.id}`;
      const conversation: Conversation = {
        id,
        peerId: person.id,
        name: person.display_name,
        username: person.username,
        avatarUrl: person.avatar_url,
        lastMessage: 'No messages yet',
        lastMessageAt: new Date().toISOString(),
        lastSenderId: null,
        unreadCount: 0,
        peerOnline: false,
        peerLastSeenAt: null,
        peerActivityVisible: true,
        peerTypingAt: null,
      };
      setConversations((current) => [conversation, ...current]);
      setSelectedId(id);
      if (!wide) {
        router.push({
          pathname: '/(tabs)/chat/[id]',
          params: { id, demo: '1', name: person.display_name, username: person.username },
        });
      }
      return;
    }
    if (!backend) return;
    try {
      const id = await startConversation(backend, person.id);
      await load();
      setSelectedId(id);
      if (!wide) router.push({ pathname: '/(tabs)/chat/[id]', params: { id } });
    } catch (startError) {
      setNotice(startError instanceof Error ? startError.message : 'Could not start that conversation.');
    }
  };

  const selected = conversations.find((conversation) => conversation.id === selectedId) ?? null;
  const selectedForRead = selected?.id;
  const handleRead = useCallback(() => {
    if (selectedForRead) markRead(selectedForRead);
  }, [markRead, selectedForRead]);
  const demoConversation = selected ? DEMO_CONVERSATIONS.find((conversation) => conversation.id === selected.id) : undefined;
  const filtered = conversations.filter((conversation) => {
    const haystack = `${conversation.name} ${conversation.username ?? ''} ${conversation.lastMessage}`.toLowerCase();
    return haystack.includes(query.trim().toLowerCase());
  });

  const isUnread = (conversation: Conversation) => {
    if (!isDemoMode) return conversation.unreadCount > 0;
    if (conversation.lastSenderId === userId) return false;
    const readAt = readMap[conversation.id];
    return !readAt || new Date(conversation.lastMessageAt).getTime() > new Date(readAt).getTime();
  };

  const list = (
    <View style={{ width: wide ? 330 : '100%', borderRightWidth: wide ? 1 : 0, borderRightColor: colors.line, backgroundColor: colors.surface, minHeight: 0 }}>
      <View style={{ padding: 14, gap: 10, borderBottomWidth: 1, borderBottomColor: colors.line }}>
        <SearchField value={query} onChangeText={setQuery} placeholder="Search messages" compact />
        {notice ? (
          <Pressable onPress={() => setNotice(null)}>
            <Text style={[type.small, { color: colors.danger, fontSize: 10 }]}>{notice}</Text>
          </Pressable>
        ) : null}
      </View>
      {loading ? (
        <LoadingState label="Loading conversations…" />
      ) : error ? (
        <ErrorState message={error} onRetry={() => void refresh()} />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon="message-circle"
          title={conversations.length === 0 ? 'No conversations yet.' : 'No matches.'}
          description={conversations.length === 0 ? 'Start one from someone’s profile and it will appear here.' : 'Try a different name or message.'}
        />
      ) : (
        <ScrollView showsVerticalScrollIndicator={false} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={colors.accent} />}>
          {filtered.map((conversation) => {
            const active = conversation.id === selectedId && wide;
            const unread = isUnread(conversation);
            const online = isPresenceOnline(conversation.peerLastSeenAt, now);
            const typing = isTypingRecent(conversation.peerTypingAt, now);
            return (
              <Pressable
                key={conversation.id}
                onPress={() => {
                  setSelectedId(conversation.id);
                  markRead(conversation.id);
                  if (!wide) router.push({ pathname: '/(tabs)/chat/[id]', params: { id: conversation.id } });
                }}
                accessibilityLabel={`Open conversation with ${conversation.name}`}
                style={({ pressed }) => ({
                  flexDirection: 'row',
                  gap: 10,
                  paddingHorizontal: 13,
                  paddingVertical: 13,
                  backgroundColor: active ? colors.accentSoft : pressed ? colors.backgroundAlt : 'transparent',
                  borderLeftWidth: 3,
                  borderLeftColor: active ? colors.accent : 'transparent',
                  borderBottomWidth: 1,
                  borderBottomColor: colors.line,
                })}
              >
                <View style={{ position: 'relative' }}>
                  <Avatar uri={conversation.avatarUrl} name={conversation.name} size={44} />
                  {online ? (
                    <View
                      accessibilityLabel={`${conversation.name} is active now`}
                      style={{
                        position: 'absolute',
                        right: -1,
                        bottom: -1,
                        width: 12,
                        height: 12,
                        borderRadius: 6,
                        backgroundColor: colors.success,
                        borderWidth: 2,
                        borderColor: colors.surface,
                      }}
                    />
                  ) : null}
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <Text numberOfLines={1} style={[type.smallMedium, { color: colors.ink, flex: 1, fontWeight: unread ? '700' : '500' }]}>{conversation.name}</Text>
                    <Text style={[type.small, { color: unread ? colors.accent : colors.mutedLight, fontSize: 9 }]}>{formatRelativeTime(conversation.lastMessageAt)}</Text>
                  </View>
                  <Text numberOfLines={1} style={[type.small, { color: typing ? colors.accent : unread ? colors.inkSoft : colors.muted, fontSize: 10.5, marginTop: 3, fontWeight: unread ? '600' : '400' }]}>
                    {typing ? 'typing…' : conversation.lastMessage}
                  </Text>
                </View>
                {unread ? (
                  <View
                    accessibilityLabel={`${conversation.unreadCount} unread ${conversation.unreadCount === 1 ? 'message' : 'messages'}`}
                    style={{ minWidth: 22, height: 22, borderRadius: 11, paddingHorizontal: 6, alignSelf: 'center', alignItems: 'center', justifyContent: 'center', flexShrink: 0, backgroundColor: colors.accent }}
                  >
                    <Text style={{ color: colors.accentContrast, fontSize: 10, fontWeight: '700', lineHeight: 14 }}>
                      {conversation.unreadCount > 99 ? '99+' : conversation.unreadCount}
                    </Text>
                  </View>
                ) : null}
                {!wide && !isDemoMode && backend && userId && conversation.peerId && (
                  <View style={{ flexDirection: 'row', gap: 6, marginLeft: 8 }}>
                    <PressableScale
                      onPress={(e) => {
                        e?.stopPropagation?.();
                        void beginCall(conversation.id, 'audio');
                      }}
                      disabled={!isSupported || callBusy || Boolean(activeCall)}
                      accessibilityLabel="Voice call"
                      style={{ padding: 8 }}
                    >
                      <Feather name="phone" size={18} color={colors.success} />
                    </PressableScale>
                    <PressableScale
                      onPress={(e) => {
                        e?.stopPropagation?.();
                        void beginCall(conversation.id, 'video');
                      }}
                      disabled={!isSupported || callBusy || Boolean(activeCall)}
                      accessibilityLabel="Video call"
                      style={{ padding: 8 }}
                    >
                      <Feather name="video" size={18} color={colors.accent} />
                    </PressableScale>
                  </View>
                )}
              </Pressable>
            );
          })}
        </ScrollView>
      )}
    </View>
  );

  const chat = selected ? (
    <ChatWindow
      key={selected.id}
      conversationId={selected.id}
      peer={{ name: selected.name, username: selected.username, avatarUrl: selected.avatarUrl }}
      demoMessages={demoConversation?.messages}
      onRead={handleRead}
      onSent={(message) => {
        setConversations((current) => current.map((conversation) => conversation.id === selected.id
          ? { ...conversation, lastMessage: `You: ${message}`, lastMessageAt: new Date().toISOString(), lastSenderId: userId ?? 'demo-me', unreadCount: 0 }
          : conversation));
      }}
    />
  ) : (
    <View style={{ flex: 1, backgroundColor: colors.surface }}>
      <EmptyState icon="message-square" title="Choose a conversation." description="Your messages live here, away from the noise." />
    </View>
  );

  if (!wide) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.background }}>
        <View style={{ paddingHorizontal: 16, paddingTop: 20, paddingBottom: 12 }}>
          <PageHeader
            eyebrow="Your little corner"
            title="Messages."
            subtitle="Conversations that feel like you."
            actions={<ClayButton label="New" icon="edit-3" size="sm" onPress={() => void openCompose()} />}
          />
        </View>
        <View style={{ flex: 1, minHeight: 0, paddingHorizontal: 16, paddingBottom: 10 }}>
          <ClayCard style={{ flex: 1, minHeight: 0, padding: 0, overflow: 'hidden' }}>{list}</ClayCard>
        </View>
        <ComposeDialog
          visible={composeOpen}
          onClose={() => setComposeOpen(false)}
          people={people}
          loading={peopleLoading}
          query={composeSearch}
          onQuery={setComposeSearch}
          onSelect={(person) => void startWith(person)}
        />
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.background, padding: 20 }}>
      <View style={{ width: '100%', maxWidth: 1240, alignSelf: 'center', flex: 1, minHeight: 0, gap: 16 }}>
        <PageHeader
          eyebrow="Your little corner"
          title="Messages."
          subtitle="Private conversations, kept between the people in them."
          actions={
            <ClayButton label="New message" icon="edit-3" size="sm" onPress={() => void openCompose()} />
          }
        />
        <ClayCard style={{ flex: 1, minHeight: 0, flexDirection: 'row', overflow: 'hidden', padding: 0 }} elevated="soft">
          {list}
          <View style={{ flex: 1, minWidth: 0, backgroundColor: colors.surface, borderRadius: radii.card }}>
            {chat}
          </View>
        </ClayCard>
      </View>
      <ComposeDialog
        visible={composeOpen}
        onClose={() => setComposeOpen(false)}
        people={people}
        loading={peopleLoading}
        query={composeSearch}
        onQuery={setComposeSearch}
        onSelect={(person) => void startWith(person)}
      />
    </View>
  );
}

function ComposeDialog({
  visible,
  onClose,
  people,
  loading,
  query,
  onQuery,
  onSelect,
}: {
  visible: boolean;
  onClose: () => void;
  people: Person[];
  loading: boolean;
  query: string;
  onQuery: (value: string) => void;
  onSelect: (person: Person) => void;
}) {
  const { colors, type } = useTheme();
  const filtered = people.filter((person) => `${person.display_name} ${person.username}`.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <Dialog visible={visible} title="Start a conversation" message="Choose someone to message. Keep it kind." cancelLabel="Close" onCancel={onClose}>
      <ClayInput value={query} onChangeText={onQuery} placeholder="Search people" icon="search" />
      <ScrollView style={{ maxHeight: 300 }} contentContainerStyle={{ gap: 4 }}>
        {loading ? <LoadingState label="Finding people…" /> : filtered.length === 0 ? (
          <Text style={[type.small, { color: colors.muted, padding: 12 }]}>No people found.</Text>
        ) : filtered.map((person) => (
          <Pressable
            key={person.id}
            onPress={() => onSelect(person)}
            accessibilityLabel={`Message ${person.display_name}`}
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              gap: 10,
              padding: 9,
              borderRadius: 12,
              backgroundColor: pressed ? colors.backgroundAlt : 'transparent',
            })}
          >
            <Avatar uri={person.avatar_url} name={person.display_name} size={36} />
            <View style={{ flex: 1 }}>
              <Text style={[type.smallMedium, { color: colors.ink }]}>{person.display_name}</Text>
              <Text style={[type.small, { color: colors.muted, fontSize: 10 }]}>@{person.username}</Text>
            </View>
            <Feather name="chevron-right" size={15} color={colors.muted} />
          </Pressable>
        ))}
      </ScrollView>
      {isDemoMode ? <Text style={[type.small, { color: colors.mutedLight, fontSize: 9 }]}>Preview mode: conversations are local to this session.</Text> : null}
    </Dialog>
  );
}

export function generateMetadata() {
  return privatePageMetadata({
    title: "Inbox",
    description: "Your private TachiReel conversations.",
    path: "/inbox",
  });
}
