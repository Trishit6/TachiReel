import { useEffect, useRef, useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { useQuery } from '../lib/backend';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Feather from '@expo/vector-icons/Feather';
import { Avatar, ClayButton, ClayInput, Notice, Skeleton } from './ui';
import { MediaImage } from './MediaImage';
import { api, backend, isDemoMode } from '../lib/backend';
import { useSession } from '../lib/session';
import {
  sharePost,
  type ShareRecipient,
  type ShareResult,
} from '../lib/messages';
import { useTheme } from '../theme/theme';

export type ShareTarget = {
  id: string;
  media_type: 'image' | 'video';
  caption: string;
  authorName?: string | null;
  previewUri?: string | null;
};

type Props = {
  visible: boolean;
  target: ShareTarget | null;
  onClose: () => void;
  onSent?: (results: ShareResult[]) => void;
};

function newClientMessageId(): string {
  return `share-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function ShareSheet({ visible, target, onClose, onSent }: Props) {
  const { colors, type } = useTheme();
  const { userId } = useSession();
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const compact = width < 720;

  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [selectedDetails, setSelectedDetails] = useState<Record<string, ShareRecipient>>({});
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  const [results, setResults] = useState<ShareResult[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const sendingRef = useRef(false);
  const clientIdRef = useRef<string | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(query), 250);
    return () => clearTimeout(timer);
  }, [query]);

  const recipients = useQuery(
    api.messages.share_recipients,
    visible && userId && !isDemoMode
      ? { ...(debounced.trim() ? { q: debounced.trim() } : {}) }
      : 'skip',
  ) as ShareRecipient[] | undefined;

  const toggle = (person: ShareRecipient) => {
    if (sending) return;
    setResults(null);
    const isSelected = selected.has(person.id);
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(person.id)) next.delete(person.id);
      else next.add(person.id);
      return next;
    });
    setSelectedDetails((current) => {
      if (isSelected) {
        const next = { ...current };
        delete next[person.id];
        return next;
      }
      return { ...current, [person.id]: person };
    });
  };

  const send = async () => {
    if (!target || selected.size === 0 || sending || sendingRef.current) return;
    if (!userId || isDemoMode) {
      setError('Log in with a connected Tachireel account to share.');
      return;
    }
    sendingRef.current = true;
    setSending(true);
    setError(null);
    try {
      if (!clientIdRef.current) clientIdRef.current = newClientMessageId();
      const outcome = await sharePost(backend, {
        recipientIds: [...selected],
        postId: target.id,
        message,
        clientMessageId: clientIdRef.current,
      });
      setResults(outcome);
      const sent = outcome.filter((row) => row.status === 'sent');
      onSent?.(outcome);
      if (sent.length > 0) {
        setSelected(new Set());
        setSelectedDetails({});
        setMessage('');
        clientIdRef.current = null;
      }
    } catch (sendError) {
      setError(sendError instanceof Error ? sendError.message : 'Could not share this content. Please try again.');
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  };

  if (!visible || !target) return null;

  const sentResults = results?.filter((row) => row.status === 'sent') ?? [];
  const failedResults = results?.filter((row) => row.status !== 'sent') ?? [];
  const done = Boolean(results) && sentResults.length > 0 && selected.size === 0;
  const recipientLoading = !isDemoMode && Boolean(userId) && recipients === undefined;

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <View style={[styles.root, { justifyContent: compact ? 'flex-end' : 'center' }]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close share sheet" />
        <View
          style={{
            width: compact ? '100%' : Math.min(520, width - 40),
            maxHeight: Math.min(height * 0.86, 720),
            alignSelf: 'center',
            marginBottom: compact ? 0 : 0,
            backgroundColor: colors.surface,
            borderRadius: compact ? 26 : 28,
            borderWidth: 1,
            borderColor: colors.line,
            overflow: 'hidden',
            paddingBottom: Math.max(insets.bottom, 12),
          }}
        >
          <View style={{ alignItems: 'center', paddingTop: 8 }}>
            <View style={{ width: 40, height: 4, borderRadius: 2, backgroundColor: colors.lineStrong }} />
          </View>

          <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18, paddingVertical: 12, gap: 10 }}>
            <View style={{ flex: 1 }}>
              <Text style={[type.h3, { color: colors.ink }]}>Share to</Text>
              <Text style={[type.small, { color: colors.muted, fontSize: 10 }]}>
                {target.media_type === 'video' ? 'Send this Reel into a conversation.' : 'Send this post into a conversation.'}
              </Text>
            </View>
            <Pressable onPress={onClose} accessibilityLabel="Close share sheet" hitSlop={10} style={{ width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.backgroundAlt }}>
              <Feather name="x" size={17} color={colors.muted} />
            </Pressable>
          </View>

          <View style={{ gap: 10, paddingHorizontal: 18 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10, borderRadius: 14, backgroundColor: colors.backgroundAlt, borderWidth: 1, borderColor: colors.line }}>
              <View style={{ width: 38, height: 38, borderRadius: 10, overflow: 'hidden', backgroundColor: colors.surfaceDeep, alignItems: 'center', justifyContent: 'center' }}>
                {target.previewUri ? (
                  <MediaImage uri={target.previewUri} style={{ width: '100%', height: '100%' }} contentFit="cover" />
                ) : (
                  <Feather name={target.media_type === 'video' ? 'film' : 'image'} size={16} color={colors.muted} />
                )}
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text numberOfLines={1} style={[type.smallMedium, { color: colors.ink }]}>
                  {target.caption.trim() || (target.media_type === 'video' ? 'A Reel on TachiReel' : 'A post on TachiReel')}
                </Text>
                <Text numberOfLines={1} style={[type.small, { color: colors.muted, fontSize: 10 }]}>
                  {target.authorName ? `by ${target.authorName}` : target.media_type === 'video' ? 'Reelyx' : 'Post'}
                </Text>
              </View>
            </View>

            <ClayInput
              value={message}
              onChangeText={setMessage}
              placeholder="Write a message (optional)"
              multiline
              maxLength={4000}
              style={{ minHeight: 46 }}
            />

            <ClayInput value={query} onChangeText={setQuery} placeholder="Search people" icon="search" />
          </View>

          {selected.size > 0 ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingHorizontal: 18, paddingTop: 12 }}>
              {[...selected].map((id) => {
                const person = selectedDetails[id];
                const name = person?.display_name ?? 'Recipient';
                return (
                  <Pressable
                    key={id}
                    onPress={() => {
                      if (person) toggle(person);
                    }}
                    accessibilityLabel={`Remove ${name}`}
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 5, paddingLeft: 4, paddingRight: 9, paddingVertical: 4, borderRadius: 18, backgroundColor: colors.accentSoft }}
                  >
                    <Avatar uri={person?.avatar_url} name={name} size={24} />
                    <Text numberOfLines={1} style={[type.small, { color: colors.accent, maxWidth: 110, fontSize: 10 }]}>{name}</Text>
                    <Feather name="x" size={11} color={colors.accent} />
                  </Pressable>
                );
              })}
            </ScrollView>
          ) : null}

          <View style={{ flex: 1, minHeight: 0, marginTop: 12 }}>
            {recipientLoading ? (
              <View style={{ gap: 10, paddingHorizontal: 18, paddingVertical: 8 }}>
                {[0, 1, 2].map((item) => (
                  <View key={item} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                    <Skeleton width={40} height={40} radius={20} />
                    <View style={{ gap: 5, flex: 1 }}>
                      <Skeleton width="55%" height={10} />
                      <Skeleton width="35%" height={8} />
                    </View>
                  </View>
                ))}
              </View>
            ) : (recipients ?? []).length === 0 ? (
              <View style={{ alignItems: 'center', gap: 8, paddingHorizontal: 24, paddingVertical: 28 }}>
                <View style={{ width: 48, height: 48, borderRadius: 24, backgroundColor: colors.backgroundAlt, alignItems: 'center', justifyContent: 'center' }}>
                  <Feather name="users" size={20} color={colors.muted} />
                </View>
                <Text style={[type.smallMedium, { color: colors.ink, textAlign: 'center' }]}>
                  {query.trim() ? 'No matching people.' : 'No one to share with yet.'}
                </Text>
                <Text style={[type.small, { color: colors.muted, textAlign: 'center', fontSize: 10 }]}>
                  {query.trim()
                    ? 'Try a different name or username.'
                    : 'Follow people, or accept a follower, and they will appear here.'}
                </Text>
              </View>
            ) : (
              <ScrollView style={{ maxHeight: compact ? Math.max(130, height * 0.27) : 300 }} contentContainerStyle={{ paddingHorizontal: 8, paddingBottom: 6 }} showsVerticalScrollIndicator={false}>
                {(recipients ?? []).map((person) => {
                  const isSelected = selected.has(person.id);
                  const result = results?.find((row) => row.recipient_id === person.id);
                  return (
                    <Pressable
                      key={person.id}
                      onPress={() => toggle(person)}
                      accessibilityLabel={`${isSelected ? 'Remove' : 'Select'} ${person.display_name}`}
                      accessibilityState={{ selected: isSelected }}
                      style={({ pressed }) => ({
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 10,
                        paddingHorizontal: 10,
                        paddingVertical: 9,
                        borderRadius: 13,
                        backgroundColor: pressed ? colors.backgroundAlt : 'transparent',
                      })}
                    >
                      <Avatar uri={person.avatar_url} name={person.display_name} size={40} />
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text numberOfLines={1} style={[type.smallMedium, { color: colors.ink }]}>{person.display_name}</Text>
                        <Text numberOfLines={1} style={[type.small, { color: colors.muted, fontSize: 10 }]}>
                          @{person.username}
                          {person.relationship === 'mutual' ? ' · you follow each other' : person.relationship === 'following' ? ' · following' : ' · follower'}
                        </Text>
                      </View>
                      {result ? (
                        <Feather
                          name={result.status === 'sent' ? 'check-circle' : 'alert-circle'}
                          size={16}
                          color={result.status === 'sent' ? colors.success : colors.danger}
                        />
                      ) : (
                        <View
                          style={{
                            width: 22,
                            height: 22,
                            borderRadius: 11,
                            borderWidth: isSelected ? 0 : 1.5,
                            borderColor: colors.lineStrong,
                            backgroundColor: isSelected ? colors.accent : 'transparent',
                            alignItems: 'center',
                            justifyContent: 'center',
                          }}
                        >
                          {isSelected ? <Feather name="check" size={13} color={colors.accentContrast} /> : null}
                        </View>
                      )}
                    </Pressable>
                  );
                })}
              </ScrollView>
            )}
          </View>

          {error ? <View style={{ paddingHorizontal: 18, paddingTop: 8 }}><Notice text={error} tone="error" /></View> : null}
          {results ? (
            <View style={{ paddingHorizontal: 18, paddingTop: 8, gap: 4 }}>
              <Text style={[type.small, { color: colors.inkSoft, fontSize: 10 }]}>
                Sent to {sentResults.length} {sentResults.length === 1 ? 'person' : 'people'}.
              </Text>
              {failedResults.map((row) => {
                const person = recipients?.find((item) => item.id === row.recipient_id);
                return (
                  <Text key={row.recipient_id} style={[type.small, { color: colors.danger, fontSize: 10 }]}>
                    {person?.display_name ?? 'Recipient'}: {row.message ?? 'Not sent.'}
                  </Text>
                );
              })}
            </View>
          ) : null}

          <View style={{ paddingHorizontal: 18, paddingTop: 10 }}>
            {done ? (
              <ClayButton label="Done" full onPress={onClose} />
            ) : (
              <ClayButton
                label={sending ? 'Sending…' : selected.size > 0 ? `Send (${selected.size})` : 'Send'}
                full
                disabled={selected.size === 0 || sending}
                loading={sending}
                iconRight="send"
                onPress={() => void send()}
              />
            )}
            <Text style={[type.small, { color: colors.mutedLight, textAlign: 'center', fontSize: 9, marginTop: 7 }]}>
              Shares stay inside TachiReel Inbox. Recipients only see content they are allowed to view.
            </Text>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: 'rgba(12, 10, 14, 0.55)',
    justifyContent: 'flex-end',
    padding: 10,
  },
});
