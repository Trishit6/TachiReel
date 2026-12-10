import type { Id } from '../../convex/_generated/dataModel';
import { api, type BackendClient, requireBackend } from './convex';

export type BlockState = 'blocked' | 'blocked_by' | 'none';

export type BlockedUser = {
  id: string;
  username: string;
  display_name: string;
  avatar_url: string | null;
  blocked_at: string;
  total_count?: number;
};

export type ReportCategory =
  | 'inappropriate'
  | 'harassment'
  | 'spam'
  | 'fake_account'
  | 'impersonation'
  | 'copyright'
  | 'other';

export const REPORT_CATEGORIES: { value: ReportCategory; label: string }[] = [
  { value: 'inappropriate', label: 'Inappropriate content' },
  { value: 'harassment', label: 'Harassment' },
  { value: 'spam', label: 'Spam' },
  { value: 'fake_account', label: 'Fake account' },
  { value: 'impersonation', label: 'Impersonation' },
  { value: 'copyright', label: 'Copyright' },
  { value: 'other', label: 'Something else' },
];

export async function fetchBlockState(client: BackendClient | null, userId: string): Promise<BlockState> {
  const backend = requireBackend(client);
  const state = (await backend.query(api.moderation.get_block_state, { user_id: userId as Id<'users'> })) as BlockState;
  if (state === 'blocked' || state === 'blocked_by') return state;
  return 'none';
}

export async function blockUser(client: BackendClient | null, userId: string): Promise<void> {
  const backend = requireBackend(client);
  await backend.mutation(api.moderation.block_user, { user_id: userId as Id<'users'> });
}

export async function unblockUser(client: BackendClient | null, userId: string): Promise<void> {
  const backend = requireBackend(client);
  await backend.mutation(api.moderation.unblock_user, { user_id: userId as Id<'users'> });
}

export async function fetchBlockedUsers(client: BackendClient | null): Promise<BlockedUser[]> {
  const backend = requireBackend(client);
  const rows = (await backend.query(api.moderation.get_my_blocked_users, {})) as {
    id: string;
    username: string | null;
    display_name: string | null;
    avatar_url: string | null;
    blocked_at: string;
  }[];
  return (rows ?? []).map((row) => ({
    id: row.id,
    username: row.username ?? row.id,
    display_name: row.display_name ?? (row.username ? `@${row.username}` : 'Unknown account'),
    avatar_url: row.avatar_url,
    blocked_at: row.blocked_at,
  }));
}

export async function reportUser(
  client: BackendClient | null,
  userId: string,
  category: ReportCategory,
  reason: string,
): Promise<string> {
  const backend = requireBackend(client);
  const reportId = (await backend.mutation(api.moderation.report_user, {
    kind: 'user',
    target_id: userId as Id<'users'>,
    category,
    details: reason,
  })) as string;
  if (typeof reportId !== 'string') throw new Error('The report was not accepted. Please try again.');
  return reportId;
}

export async function deleteMyAccount(client: BackendClient | null): Promise<void> {
  const backend = requireBackend(client);
  await backend.mutation(api.lifecycle.request_my_account_deletion, { reason: '' });
}
