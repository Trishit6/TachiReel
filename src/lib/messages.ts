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
};

type ConversationRow = {
  conversation_id: string;
  peer_id: string | null;
  peer_display_name: string | null;
  peer_username: string | null;
  peer_avatar_url: string | null;
  last_message: string | null;
  last_message_sender_id: string | null;
  last_message_at: string | null;
  conversation_created_at: string;
  unread_count: number;
};

export type Message = {
  id: string;
  sender_id: string;
  body: string;
  created_at: string;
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

export async function fetchMessages(client: BackendClient | null, conversationId: string): Promise<Message[]> {
  const backend = requireBackend(client);
  const result = (await backend.query(api.messages.fetch_messages, {
    conversation_id: conversationId as Id<'conversations'>,
    limit: 300,
  })) as { messages: Message[]; next_cursor: number | null };
  return result.messages ?? [];
}

export async function sendMessage(
  client: BackendClient | null,
  conversationId: string,
  senderId: string,
  body: string,
  clientMessageId: string,
): Promise<Message> {
  const backend = requireBackend(client);
  void senderId; // the server derives the sender from the auth session
  return (await backend.mutation(api.messages.send_message, {
    conversation_id: conversationId as Id<'conversations'>,
    body,
    client_message_id: clientMessageId,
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
