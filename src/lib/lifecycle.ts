import type { Id } from '../../convex/_generated/dataModel';
import { api, type BackendClient, requireBackend } from './convex';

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
export async function deactivateMyAccount(client: BackendClient | null): Promise<void> {
  const backend = requireBackend(client);
  await backend.mutation(api.lifecycle.deactivate_my_account, {});
}

/** Restore a self-deactivated account. Blocked while a deletion request is open. */
export async function reactivateMyAccount(client: BackendClient | null): Promise<void> {
  const backend = requireBackend(client);
  await backend.mutation(api.lifecycle.reactivate_my_account, {});
}

/** Start the deletion grace period. The account is deactivated immediately. */
export async function requestAccountDeletion(client: BackendClient | null, reason: string): Promise<DeletionRequest> {
  const backend = requireBackend(client);
  return (await backend.mutation(api.lifecycle.request_my_account_deletion, {
    reason: reason.trim().slice(0, 1000),
  })) as DeletionRequest;
}

export async function cancelAccountDeletion(client: BackendClient | null): Promise<void> {
  const backend = requireBackend(client);
  await backend.mutation(api.lifecycle.cancel_my_account_deletion, {});
}

export async function fetchMyDeletionRequest(client: BackendClient | null): Promise<DeletionRequest | null> {
  const backend = requireBackend(client);
  return (await backend.query(api.lifecycle.get_my_deletion_request, {})) as DeletionRequest | null;
}

export async function fetchMyNotices(client: BackendClient | null, limit = 30, offset = 0): Promise<AccountNotice[]> {
  const backend = requireBackend(client);
  const rows = (await backend.query(api.lifecycle.get_my_notices, {
    limit: Math.min(limit + offset, 200),
  })) as AccountNotice[];
  return (rows ?? []).slice(offset, offset + limit);
}

export async function markNoticeRead(client: BackendClient | null, noticeId: string): Promise<void> {
  const backend = requireBackend(client);
  await backend.mutation(api.lifecycle.mark_my_notice_read, { notice_id: noticeId as Id<'account_notices'> });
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
