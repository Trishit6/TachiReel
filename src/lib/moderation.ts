import type { NeonClient } from './neon';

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

export async function fetchBlockState(client: NeonClient, userId: string): Promise<BlockState> {
  const { data, error } = await client.rpc('get_block_state', { p_user_id: userId });
  if (error) throw error;
  if (data === 'blocked' || data === 'blocked_by') return data;
  return 'none';
}

export async function blockUser(client: NeonClient, userId: string): Promise<void> {
  const { error } = await client.rpc('block_user', { p_user_id: userId });
  if (error) throw error;
}

export async function unblockUser(client: NeonClient, userId: string): Promise<void> {
  const { error } = await client.rpc('unblock_user', { p_user_id: userId });
  if (error) throw error;
}

export async function fetchBlockedUsers(client: NeonClient): Promise<BlockedUser[]> {
  const { data, error } = await client.rpc('get_my_blocked_users', { p_limit: 100, p_offset: 0 });
  if (error) throw error;
  return (data ?? []) as BlockedUser[];
}

export async function reportUser(
  client: NeonClient,
  userId: string,
  category: ReportCategory,
  reason: string,
): Promise<string> {
  const { data, error } = await client.rpc('report_user', {
    p_user_id: userId,
    p_category: category,
    p_reason: reason,
  });
  if (error) throw error;
  if (typeof data !== 'string') throw new Error('The report was not accepted. Please try again.');
  return data;
}

export async function deleteMyAccount(client: NeonClient): Promise<void> {
  const { error } = await client.rpc('delete_my_account');
  if (error) throw error;
}
