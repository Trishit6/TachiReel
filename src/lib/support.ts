import type { ImagePickerAsset } from 'expo-image-picker';
import type { Id } from '../../convex/_generated/dataModel';
import { api, type BackendClient } from './convex';
import { fileExtension, readAssetBody } from './upload';
import { privateMediaUrl } from './media';

export type SupportCategory = 'account' | 'safety' | 'content' | 'reelyx' | 'other';
export type SupportStatus = 'open' | 'pending' | 'resolved' | 'closed';

export type SupportTicket = {
  id: string;
  user_id: string;
  subject: string;
  category: SupportCategory;
  status: SupportStatus;
  created_at: string;
  updated_at: string;
  message_count: number;
  last_message: { body: string; created_at: string; author_role: 'user' | 'support' } | null;
};

export type SupportTicketMessage = {
  id: string;
  ticket_id: string;
  author_id: string | null;
  author_role: 'user' | 'support';
  body: string;
  created_at: string;
  author: { display_name: string; username: string } | null;
};

export type SupportAttachment = {
  id: string;
  ticket_id: string;
  file_name: string;
  content_type: string;
  byte_size: number;
  created_at: string;
  storage_path: string;
  signed_url?: string | null;
};

export type SupportStats = {
  open: number;
  pending: number;
  resolved: number;
  closed: number;
  total: number;
};

export type SupportChatMessage = {
  id: string;
  role: 'user' | 'assistant';
  body: string;
  created_at: string;
};

export function validateTicketInput(input: { subject: string; body: string }): string | null {
  const subject = input.subject.trim();
  const body = input.body.trim();
  if (subject.length < 3 || subject.length > 140) return 'Use a subject between 3 and 140 characters.';
  if (body.length < 10 || body.length > 4000) return 'Describe the problem in 10 to 4,000 characters.';
  return null;
}

function requireClient(client: BackendClient | null): BackendClient {
  if (!client) throw new Error('Connect a Convex project in .env to use support.');
  return client;
}

export async function fetchSupportStats(
  client: BackendClient | null,
  tickets?: SupportTicket[],
): Promise<SupportStats> {
  const empty: SupportStats = { open: 0, pending: 0, resolved: 0, closed: 0, total: 0 };
  if (!client) return empty;
  if (tickets) {
    return {
      open: tickets.filter((ticket) => ticket.status === 'open').length,
      pending: tickets.filter((ticket) => ticket.status === 'pending').length,
      resolved: tickets.filter((ticket) => ticket.status === 'resolved').length,
      closed: tickets.filter((ticket) => ticket.status === 'closed').length,
      total: tickets.length,
    };
  }
  return (await client.query(api.support.myStats, {})) as SupportStats;
}

export async function fetchSupportTickets(
  client: BackendClient | null,
  _userId: string,
): Promise<SupportTicket[]> {
  const active = requireClient(client);
  return (await active.query(api.support.myTickets, {})) as SupportTicket[];
}

export async function createSupportTicket(options: {
  client: BackendClient;
  userId: string;
  subject: string;
  category: SupportCategory;
  body: string;
}): Promise<SupportTicket> {
  const invalid = validateTicketInput(options);
  if (invalid) throw new Error(invalid);

  const id = (await options.client.mutation(api.support.createTicket, {
    subject: options.subject.trim(),
    category: options.category,
    body: options.body.trim(),
  })) as string;
  const now = new Date().toISOString();
  return {
    id,
    user_id: options.userId,
    subject: options.subject.trim(),
    category: options.category,
    status: 'open',
    created_at: now,
    updated_at: now,
    message_count: 1,
    last_message: { body: options.body.trim(), created_at: now, author_role: 'user' },
  };
}

export async function fetchSupportTicketDetail(client: BackendClient | null, ticketId: string) {
  const active = requireClient(client);
  const detail = (await active.query(api.support.ticketDetail, {
    ticketId: ticketId as Id<'support_tickets'>,
  })) as {
    ticket: {
      id: string;
      user_id: string;
      subject: string;
      category: SupportCategory;
      status: SupportStatus;
      created_at: string;
      updated_at: string;
    };
    messages: SupportTicketMessage[];
    attachments: SupportAttachment[];
  };
  return {
    ...detail,
    attachments: detail.attachments.map((attachment) => ({
      ...attachment,
      signed_url: attachment.signed_url?.startsWith('tachireel-private-media:')
        ? privateMediaUrl(attachment.storage_path)
        : null,
    })),
  };
}

export async function addSupportReply(
  client: BackendClient | null,
  options: { userId: string; ticketId: string; body: string },
): Promise<void> {
  const active = requireClient(client);
  const body = options.body.trim();
  if (body.length < 1 || body.length > 4000) throw new Error('Replies must be between 1 and 4,000 characters.');
  await active.mutation(api.support.addReply, {
    ticketId: options.ticketId as Id<'support_tickets'>,
    body,
  });
}

export async function setSupportTicketStatus(
  client: BackendClient | null,
  ticketId: string,
  status: 'open' | 'resolved' | 'closed',
): Promise<void> {
  const active = requireClient(client);
  await active.mutation(api.support.setStatus, {
    ticketId: ticketId as Id<'support_tickets'>,
    status,
  });
}

const ALLOWED_ATTACHMENT_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf', 'text/plain'];
const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;

const ATTACHMENT_TYPES_BY_EXTENSION: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  pdf: 'application/pdf',
  txt: 'text/plain',
};

/** Browsers sometimes omit `File.type`; infer an allowed type from the name. */
function supportFileContentType(file: File): string {
  if (file.type && ALLOWED_ATTACHMENT_TYPES.includes(file.type)) return file.type;
  const extension = file.name.split('.').pop()?.toLowerCase();
  return (extension && ATTACHMENT_TYPES_BY_EXTENSION[extension]) || file.type || '';
}

async function storeAttachment(
  client: BackendClient,
  ticketId: string,
  storageId: string,
  name: string,
  contentType: string,
  size: number,
): Promise<SupportAttachment> {
  const id = (await client.mutation(api.support.addAttachment, {
    ticketId: ticketId as Id<'support_tickets'>,
    storageId,
    name: name.slice(0, 180),
    content_type: contentType,
    size,
  })) as string;
  return {
    id,
    ticket_id: ticketId,
    file_name: name.slice(0, 180),
    content_type: contentType,
    byte_size: size,
    created_at: new Date().toISOString(),
    storage_path: storageId,
  };
}

export async function uploadSupportFile(options: {
  client: BackendClient;
  userId: string;
  ticketId: string;
  file: File;
}): Promise<SupportAttachment> {
  const { client, userId, ticketId, file } = options;
  if (file.size > MAX_ATTACHMENT_BYTES) throw new Error('That file is larger than 10 MB.');
  const contentType = supportFileContentType(file);
  if (!ALLOWED_ATTACHMENT_TYPES.includes(contentType)) {
    throw new Error('Choose an image, PDF or text file.');
  }
  const { uploadFile } = await import('./media');
  const uploaded = await uploadFile(
    client,
    userId,
    'support-attachments',
    file.name,
    await file.arrayBuffer(),
    contentType,
  );
  return storeAttachment(
    client,
    ticketId,
    uploaded.path,
    file.name,
    contentType,
    file.size,
  );
}

export async function uploadSupportImageAsset(options: {
  client: BackendClient;
  userId: string;
  ticketId: string;
  asset: ImagePickerAsset;
}): Promise<SupportAttachment> {
  const { client, userId, ticketId, asset } = options;
  const contentType = asset.mimeType ?? 'image/jpeg';
  if (!ALLOWED_ATTACHMENT_TYPES.includes(contentType)) throw new Error('Choose a JPEG, PNG or WebP image.');
  if (asset.fileSize && asset.fileSize > MAX_ATTACHMENT_BYTES) throw new Error('That file is larger than 10 MB.');

  const name = asset.fileName ?? `image.${fileExtension(asset)}`;
  const { uploadFile } = await import('./media');
  const uploaded = await uploadFile(
    client,
    userId,
    'support-attachments',
    name,
    await readAssetBody(asset),
    contentType,
  );
  return storeAttachment(client, ticketId, uploaded.path, name, contentType, asset.fileSize ?? 0);
}

/**
 * The AI support assistant is a separate service (it needs a server-only model
 * key). Until it is deployed, the help articles and tickets remain available.
 */
export async function fetchSupportChatHistory(
  _client: BackendClient | null,
  _userId: string,
): Promise<SupportChatMessage[]> {
  return [];
}

export async function sendSupportChatMessage(_client: BackendClient | null, message: string): Promise<string> {
  const text = message.trim();
  if (!text) throw new Error('Write a message before sending.');
  if (text.length > 2000) throw new Error('Messages must be 2,000 characters or fewer.');
  throw new Error(
    'The support assistant is not deployed. Open a support ticket or read the help articles instead.',
  );
}
