import type { Id } from '../../convex/_generated/dataModel';
import { api, type BackendClient, requireBackend } from './convex';
import { formatRelativeTime } from './format';

export type Conversation = {
  id: string;
  peerId: string | null;
  name: string;
  username: string | null;
  avatarUrl: string | null;
  lastMessage: string;
  lastMessageAt: string;
  lastSenderId: string | null;
  unreadCount: number;
  peerOnline: boolean;
  peerLastSeenAt: string | null;
  peerActivityVisible: boolean;
  peerTypingAt: string | null;
};

export type PeerPresence = {
  online: boolean;
  last_seen_at: string | null;
  activity_visible: boolean;
};

type ConversationRow = {
  conversation_id: string;
  peer_id: string | null;
  peer_display_name: string | null;
  peer_username: string | null;
  peer_avatar_url: string | null;
  peer_online?: boolean;
  peer_last_seen_at?: string | null;
  peer_activity_visible?: boolean;
  peer_typing_at?: string | null;
  last_message: string | null;
  last_message_sender_id: string | null;
  last_message_at: string | null;
  conversation_created_at: string;
  unread_count: number;
};

export type SharedContent = {
  id: string;
  media_type: 'image' | 'video';
  caption: string;
  media_storage_id: string;
  thumbnail_storage_id: string | null;
  author: { id: string; username: string; display_name: string; avatar_url: string | null } | null;
};

export type MessageKind = 'text' | 'shared_post' | 'shared_reel' | 'unsent';

export type MessageReply = {
  message_id: string;
  sender_id: string;
  /** Display name of the quoted message's sender. */
  sender_name: string;
  snippet: string;
  kind: string;
  /** false when the quoted message was deleted or unsent. */
  available: boolean;
};

export type Message = {
  id: string;
  sender_id: string;
  body: string;
  created_at: string;
  kind?: MessageKind;
  /** null when the referenced post is deleted or no longer visible. */
  shared?: SharedContent | null;
  /** Quoted message context, or null/absent for a normal message. */
  reply?: MessageReply | null;
};

export type ShareRecipient = {
  id: string;
  display_name: string;
  username: string;
  avatar_url: string | null;
  relationship: 'mutual' | 'following' | 'follower';
};

export type ShareResult = {
  recipient_id: string;
  conversation_id: string | null;
  status: 'sent' | 'unavailable' | 'skipped';
  message?: string;
};

export function mapConversationRows(rows: ConversationRow[], userId: string): Conversation[] {
  return (rows ?? []).map((row) => {
    const isMine = Boolean(row.last_message_sender_id && row.last_message_sender_id === userId);
    return {
      id: row.conversation_id,
      peerId: row.peer_id,
      name: row.peer_display_name ?? (row.peer_username ? `@${row.peer_username}` : 'Unknown account'),
      username: row.peer_username,
      avatarUrl: row.peer_avatar_url,
      lastMessage: row.last_message ? `${isMine ? 'You: ' : ''}${row.last_message}` : 'No messages yet',
      lastMessageAt: row.last_message_at ?? row.conversation_created_at,
      lastSenderId: row.last_message_sender_id,
      unreadCount: row.unread_count ?? 0,
      peerOnline: Boolean(row.peer_online),
      peerLastSeenAt: row.peer_last_seen_at ?? null,
      peerActivityVisible: row.peer_activity_visible !== false,
      peerTypingAt: row.peer_typing_at ?? null,
    };
  });
}

export async function fetchConversations(client: BackendClient | null, userId: string): Promise<Conversation[]> {
  const active = requireBackend(client);
  const rows = (await active.query(api.messages.get_my_conversations, {})) as ConversationRow[];
  return mapConversationRows(rows, userId);
}

export async function fetchConversation(client: BackendClient | null, userId: string, id: string): Promise<Conversation | null> {
  const conversations = await fetchConversations(client, userId);
  return conversations.find((conversation) => conversation.id === id) ?? null;
}

export type ChatSnapshot = {
  messages: Message[];
  next_cursor: number | null;
  peer: PeerPresence;
  peer_read_at: string | null;
  peer_typing_at: string | null;
};

export async function fetchMessages(
  client: BackendClient | null,
  conversationId: string,
): Promise<ChatSnapshot> {
  const backend = requireBackend(client);
  return (await backend.query(api.messages.fetch_messages, {
    conversation_id: conversationId as Id<'conversations'>,
    limit: 300,
  })) as ChatSnapshot;
}

export async function fetchShareRecipients(
  client: BackendClient | null,
  query: string,
): Promise<ShareRecipient[]> {
  const backend = requireBackend(client);
  return (await backend.query(api.messages.share_recipients, {
    ...(query.trim() ? { q: query.trim() } : {}),
  })) as ShareRecipient[];
}

export async function sharePost(
  client: BackendClient | null,
  options: {
    recipientIds: string[];
    postId: string;
    message?: string;
    clientMessageId: string;
  },
): Promise<ShareResult[]> {
  const backend = requireBackend(client);
  return (await backend.mutation(api.messages.share_post, {
    recipient_ids: options.recipientIds as Id<'users'>[],
    post_id: options.postId as Id<'posts'>,
    ...(options.message?.trim() ? { message: options.message.trim() } : {}),
    client_message_id: options.clientMessageId,
  })) as ShareResult[];
}

export async function unsendMessage(
  client: BackendClient | null,
  messageId: string,
): Promise<void> {
  const backend = requireBackend(client);
  await backend.mutation(api.messages.unsend_message, {
    message_id: messageId as Id<'messages'>,
  });
}

export async function deleteMessageForMe(
  client: BackendClient | null,
  messageId: string,
): Promise<void> {
  const backend = requireBackend(client);
  await backend.mutation(api.messages.delete_message_for_me, {
    message_id: messageId as Id<'messages'>,
  });
}

export async function setTyping(
  client: BackendClient | null,
  conversationId: string,
  typing: boolean,
): Promise<void> {
  const backend = requireBackend(client);
  await backend.mutation(api.messages.set_typing, {
    conversation_id: conversationId as Id<'conversations'>,
    typing,
  });
}

export async function sendHeartbeat(client: BackendClient | null): Promise<void> {
  const backend = requireBackend(client);
  await backend.mutation(api.messages.heartbeat, {});
}

export async function setActivityVisibility(
  client: BackendClient | null,
  visible: boolean,
): Promise<void> {
  const backend = requireBackend(client);
  await backend.mutation(api.messages.set_activity_status, { visible });
}

export async function sendMessage(
  client: BackendClient | null,
  conversationId: string,
  senderId: string,
  body: string,
  clientMessageId: string,
  replyToMessageId?: string | null,
): Promise<Message> {
  const backend = requireBackend(client);
  void senderId; // the server derives the sender from the auth session
  return (await backend.mutation(api.messages.send_message, {
    conversation_id: conversationId as Id<'conversations'>,
    body,
    client_message_id: clientMessageId,
    ...(replyToMessageId ? { reply_to_message_id: replyToMessageId as Id<'messages'> } : {}),
  })) as Message;
}

export async function markConversationRead(client: BackendClient | null, conversationId: string): Promise<void> {
  const active = requireBackend(client);
  await active.mutation(api.messages.mark_read, {
    conversation_id: conversationId as Id<'conversations'>,
  });
}

export async function startConversation(client: BackendClient | null, peerId: string): Promise<string> {
  const backend = requireBackend(client);
  return (await backend.mutation(api.messages.start_conversation, {
    peer_profile_id: peerId as Id<'users'>,
  })) as string;
}

export function messageDay(iso: string): string {
  const date = new Date(iso);
  const today = new Date();
  if (date.toDateString() === today.toDateString()) return 'Today';
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function messageTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

export { formatRelativeTime };
