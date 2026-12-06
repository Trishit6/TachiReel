import { adminPageMetadata } from '../../lib/seo';
import { useCallback, useEffect, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { Avatar, ClayButton, ModalCard, Select, useToast } from '../../components/ui';
import { useAdmin } from '../../components/admin/AdminProvider';
import {
  AdminCard,
  AdminPage,
  AdminRestricted,
  DataTable,
  FilterRow,
  KeyValue,
  LoadingCard,
  Pagination,
  ReasonDialog,
  StatusBadge,
} from '../../components/admin/AdminUI';
import {
  adminApi,
  formatDateTime,
  friendlyError,
  truncate,
  type AdminDeletionRequest,
} from '../../lib/admin';
import { useTheme } from '../../theme/theme';

const PAGE_SIZE = 25;
const STATUSES = ['pending', 'approved', 'completed', 'rejected', 'cancelled'];
type Action = 'approve' | 'reject' | 'execute' | 'cancel';

const ACTION_LABELS: Record<Action, string> = {
  approve: 'Approve request',
  reject: 'Decline and restore',
  execute: 'Execute deletion',
  cancel: 'Cancel request',
};

export default function AdminDeletionRequestsScreen() {
  const { can } = useAdmin();
  const toast = useToast();
  const { colors, type } = useTheme();
  const [status, setStatus] = useState('pending');
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<AdminDeletionRequest[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [detail, setDetail] = useState<AdminDeletionRequest | null>(null);
  const [pending, setPending] = useState<{ request: AdminDeletionRequest; action: Action } | null>(null);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await adminApi.listDeletionRequests(status, PAGE_SIZE, (page - 1) * PAGE_SIZE);
      setRows(result.items ?? []);
      setTotal(result.total ?? 0);
    } catch (caught) {
      setError(friendlyError(caught));
      setRows([]);
      setTotal(0);
    } finally {
      setLoading(false);
    }
  }, [page, status]);

  useEffect(() => {
    const timer = setTimeout(() => void load(), 0);
    return () => clearTimeout(timer);
  }, [load]);

  const startAction = (request: AdminDeletionRequest, action: Action) => {
    setNote('');
    setPending({ request, action });
  };

  const confirmAction = async () => {
    if (!pending) return;
    setSaving(true);
    try {
      await adminApi.mutateDeletionRequest(pending.request.id, pending.action, note);
      toast.show(
        pending.action === 'execute'
          ? 'Account deletion completed.'
          : pending.action === 'approve'
            ? 'Request approved. Execute it when the grace period has passed.'
            : 'Request updated.',
        'success',
      );
      setPending(null);
      setDetail(null);
      void load();
    } catch (caught) {
      toast.show(friendlyError(caught), 'error');
    } finally {
      setSaving(false);
    }
  };

  if (!can('users.delete')) return <AdminRestricted permission="users.delete" />;

  const destructive = pending?.action === 'execute' || pending?.action === 'reject';

  return (
    <AdminPage
      title="Account Lifecycle"
      subtitle="Review deactivation and deletion requests. Deletions honour the configured grace period and keep the audit trail."
      actions={<ClayButton label="Refresh" variant="secondary" size="sm" icon="refresh-cw" loading={loading} onPress={() => void load()} />}
    >
      <AdminCard>
        <FilterRow>
          <View style={{ width: 200 }}>
            <Select
              label="Status"
              value={status || null}
              onValueChange={(next) => { setStatus(next === 'all' ? '' : next); setPage(1); }}
              options={[{ label: 'All statuses', value: 'all' }, ...STATUSES.map((item) => ({ label: item.replace(/^./, (c) => c.toUpperCase()), value: item }))]}
            />
          </View>
        </FilterRow>
      </AdminCard>

      {loading ? <LoadingCard label="Loading deletion requests" /> : null}
      {!loading && error ? <AdminCard><Text style={[type.body, { color: colors.danger }]}>{error}</Text></AdminCard> : null}
      {!loading && !error ? (
        <AdminCard>
          <DataTable
            columns={[
              {
                key: 'user', label: 'Account', width: 220,
                render: (row) => (
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                    <Avatar uri={row.avatar_url} name={row.display_name ?? row.username ?? 'Deleted account'} size={32} />
                    <View style={{ minWidth: 0 }}>
                      <Text style={[type.smallMedium, { color: colors.ink }]} numberOfLines={1}>{row.display_name ?? 'Deleted account'}</Text>
                      <Text style={[type.tiny, { color: colors.muted }]} numberOfLines={1}>{row.username ? `@${row.username}` : 'Account removed'}</Text>
                    </View>
                  </View>
                ),
              },
              { key: 'status', label: 'Status', width: 120, render: (row) => <StatusBadge status={row.status} /> },
              { key: 'requested', label: 'Requested', width: 180, render: (row) => <Text style={[type.small, { color: colors.inkSoft }]}>{formatDateTime(row.requested_at)}</Text> },
              { key: 'scheduled', label: 'Scheduled', width: 180, render: (row) => <Text style={[type.small, { color: colors.inkSoft }]}>{formatDateTime(row.scheduled_for)}</Text> },
              {
                key: 'actions', label: 'Actions', width: 210,
                render: (row) => (
                  <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
                    <ClayButton label="Review" size="sm" variant="outline" icon="eye" onPress={() => setDetail(row)} />
                    {(row.status === 'pending') ? (
                      <ClayButton label="Approve" size="sm" variant="secondary" icon="check" onPress={() => startAction(row, 'approve')} />
                    ) : null}
                    {(row.status === 'pending' || row.status === 'approved') ? (
                      <ClayButton label="Execute" size="sm" variant="outline" icon="trash-2" onPress={() => startAction(row, 'execute')} />
                    ) : null}
                  </View>
                ),
              },
            ]}
            rows={rows}
            rowKey={(row) => row.id}
            emptyTitle="No deletion requests"
            emptyDescription="Requests appear here when users ask to permanently delete their account."
          />
          <Pagination page={page} pageSize={PAGE_SIZE} total={total} onPageChange={setPage} />
        </AdminCard>
      ) : null}

      <ModalCard visible={Boolean(detail)} onClose={() => setDetail(null)} width={620}>
        {detail ? (
          <ScrollView style={{ maxHeight: '84%' }} showsVerticalScrollIndicator>
            <View style={{ gap: 4 }}>
              <Text style={[type.h3, { color: colors.ink }]}>Deletion request</Text>
              <Text style={[type.small, { color: colors.muted }]}>{detail.username ? `@${detail.username}` : 'Account removed'}</Text>
              <View style={{ marginTop: 10 }}>
                <KeyValue label="Status" value={<StatusBadge status={detail.status} />} />
                <KeyValue label="Current account state" value={<StatusBadge status={detail.account_status ?? 'removed'} />} />
                <KeyValue label="Requested" value={formatDateTime(detail.requested_at)} />
                <KeyValue label="Scheduled" value={formatDateTime(detail.scheduled_for)} />
                <KeyValue label="Processed" value={detail.processed_at ? formatDateTime(detail.processed_at) : '—'} />
                <KeyValue label="User reason" value={truncate(detail.reason, 300)} />
                <KeyValue label="Decision note" value={detail.decision_note ? truncate(detail.decision_note, 300) : '—'} />
              </View>
              {detail.status === 'pending' || detail.status === 'approved' ? (
                <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap', marginTop: 14 }}>
                  {detail.status === 'pending' ? (
                    <ClayButton label="Approve" size="sm" variant="secondary" icon="check" onPress={() => startAction(detail, 'approve')} />
                  ) : null}
                  <ClayButton label="Execute deletion" size="sm" variant="outline" icon="trash-2" onPress={() => startAction(detail, 'execute')} />
                  <ClayButton label="Decline" size="sm" variant="outline" icon="x" onPress={() => startAction(detail, 'reject')} />
                </View>
              ) : null}
            </View>
          </ScrollView>
        ) : null}
      </ModalCard>

      <ReasonDialog
        visible={Boolean(pending)}
        title={pending ? ACTION_LABELS[pending.action] : 'Update request'}
        message={
          pending?.action === 'execute'
            ? `Permanently delete ${pending?.request.username ? `@${pending.request.username}` : 'this account'} and cascade their data. This cannot be undone.`
            : pending?.action === 'reject'
              ? 'Decline the request and restore the account to active.'
              : 'The note is stored on the request and in the audit log.'
        }
        confirmLabel={pending ? ACTION_LABELS[pending.action] : 'Confirm'}
        destructive={destructive}
        loading={saving}
        reason={note}
        onReasonChange={setNote}
        requireReason={pending?.action !== 'approve'}
        reasonLabel="Internal note (saved to the audit log)"
        reasonPlaceholder="Explain the decision for the next reviewer"
        onConfirm={() => void confirmAction()}
        onCancel={() => setPending(null)}
      />
    </AdminPage>
  );
}

export function generateMetadata() {
  return adminPageMetadata('Account Lifecycle', '/admin/deletion-requests');
}
