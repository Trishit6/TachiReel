import type { NeonClient } from './neon';

export type DeletionRequest = {
  id: string;
  status: 'pending' | 'approved' | 'cancelled' | 'rejected' | 'completed';
  reason: string;
  requested_at: string;
  scheduled_for: string;
  decision_note: string | null;
};

export type AccountNotice = {
  id: string;
  kind: 'account' | 'moderation' | 'content' | 'security';
  title: string;
  body: string;
  created_at: string;
  read_at: string | null;
};

/** Temporarily hide the account. The user stays signed in and can reactivate. */
export async function deactivateMyAccount(client: NeonClient): Promise<void> {
  const { error } = await client.rpc('deactivate_my_account');
  if (error) throw error;
}

/** Restore a self-deactivated account. Blocked while a deletion request is open. */
export async function reactivateMyAccount(client: NeonClient): Promise<void> {
  const { error } = await client.rpc('reactivate_my_account');
  if (error) throw error;
}

/** Start the deletion grace period. The account is deactivated immediately. */
export async function requestAccountDeletion(client: NeonClient, reason: string): Promise<DeletionRequest> {
  const { data, error } = await client.rpc('request_my_account_deletion', {
    p_reason: reason.trim().slice(0, 1000),
  });
  if (error) throw error;
  return data as DeletionRequest;
}

export async function cancelAccountDeletion(client: NeonClient): Promise<void> {
  const { error } = await client.rpc('cancel_my_account_deletion');
  if (error) throw error;
}

export async function fetchMyDeletionRequest(client: NeonClient): Promise<DeletionRequest | null> {
  const { data, error } = await client.rpc('get_my_deletion_request');
  if (error) throw error;
  const rows = (data ?? []) as DeletionRequest[];
  return rows[0] ?? null;
}

export async function fetchMyNotices(client: NeonClient, limit = 30, offset = 0): Promise<AccountNotice[]> {
  const { data, error } = await client.rpc('get_my_notices', { p_limit: limit, p_offset: offset });
  if (error) throw error;
  return (data ?? []) as AccountNotice[];
}

export async function markNoticeRead(client: NeonClient, noticeId: string): Promise<void> {
  const { error } = await client.rpc('mark_my_notice_read', { p_notice_id: noticeId });
  if (error) throw error;
}

export function deletionStatusLine(request: DeletionRequest | null): string | null {
  if (!request) return null;
  if (request.status === 'pending' || request.status === 'approved') {
    const when = new Date(request.scheduled_for);
    if (Number.isNaN(when.getTime())) return 'Your account is scheduled for deletion.';
    return `Your account is scheduled for deletion on ${when.toLocaleDateString(undefined, {
      day: 'numeric', month: 'short', year: 'numeric',
    })}. You can cancel until then.`;
  }
  return null;
}
