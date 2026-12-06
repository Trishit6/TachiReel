import { adminPageMetadata } from '../../lib/seo';
import { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import { Avatar, ClayButton, SearchField, Select } from '../../components/ui';
import { useAdmin } from '../../components/admin/AdminProvider';
import {
  AdminCard,
  AdminPage,
  AdminRestricted,
  DataTable,
  FilterRow,
  LoadingCard,
  Pagination,
  StatCard,
  StatusBadge,
} from '../../components/admin/AdminUI';
import {
  adminApi,
  formatDateTime,
  friendlyError,
  type AdminFollowRequest,
  type AdminFollowRequestPage,
} from '../../lib/admin';
import { useTheme } from '../../theme/theme';

const PAGE_SIZE = 25;

export default function AdminFollowRequestsScreen() {
  const { can } = useAdmin();
  const { colors, type } = useTheme();
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [status, setStatus] = useState('pending');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<AdminFollowRequestPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search.trim());
      setPage(1);
    }, 350);
    return () => clearTimeout(timer);
  }, [search]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await adminApi.listFollowRequests({
        p_status: status,
        p_search: debouncedSearch,
        p_limit: PAGE_SIZE,
        p_offset: (page - 1) * PAGE_SIZE,
      });
      setData(result);
    } catch (caught) {
      setError(friendlyError(caught));
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [debouncedSearch, page, status]);

  useEffect(() => {
    const timer = setTimeout(() => void load(), 0);
    return () => clearTimeout(timer);
  }, [load]);

  // The admin_list_follow_requests RPC writes the throttled
  // oversight.follow_requests_view audit entry itself, so every API caller is
  // covered, not only this screen.

  if (!can('users.view')) return <AdminRestricted permission="users.view" />;

  const rows: AdminFollowRequest[] = data?.items ?? [];

  return (
    <AdminPage
      title="Follow Request Oversight"
      subtitle="A read-only view of follow requests for abuse and support review. Decisions stay with the account owner."
      actions={<ClayButton label="Refresh" variant="secondary" size="sm" icon="refresh-cw" loading={loading} onPress={() => void load()} />}
    >
      <AdminCard>
        <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
          <Feather name="shield" size={16} color={colors.accent} style={{ marginTop: 2 }} />
          <Text style={[type.small, { color: colors.muted, flex: 1 }]}>
            Privacy safeguard: this table shows public profile summaries and request metadata only. Administrators cannot accept or reject a request on someone else&apos;s behalf, and no private posts, messages, email addresses or guardian records are exposed.
          </Text>
        </View>
      </AdminCard>

      <View style={{ flexDirection: 'row', gap: 12, flexWrap: 'wrap' }}>
        <StatCard label="Pending requests" value={data?.summary.pending ?? 0} icon="clock" accent />
        <StatCard label="Accepted follows" value={data?.summary.accepted ?? 0} icon="user-check" />
        <StatCard label="Rejected requests" value={data?.summary.rejected ?? 0} icon="x-circle" />
      </View>

      <AdminCard>
        <FilterRow>
          <View style={{ minWidth: 240, flex: 2 }}>
            <SearchField value={search} onChangeText={setSearch} placeholder="Search requester or account" />
          </View>
          <View style={{ width: 190 }}>
            <Select
              label="Status"
              value={status || null}
              onValueChange={(next) => { setStatus(next === 'all' ? '' : next); setPage(1); }}
              options={[
                { label: 'All statuses', value: 'all' },
                { label: 'Pending', value: 'pending' },
                { label: 'Accepted', value: 'accepted' },
                { label: 'Rejected', value: 'rejected' },
              ]}
            />
          </View>
        </FilterRow>
      </AdminCard>

      {loading ? <LoadingCard label="Loading follow requests" /> : null}
      {!loading && error ? <AdminCard><Text style={[type.body, { color: colors.danger }]}>{error}</Text></AdminCard> : null}
      {!loading && !error ? (
        <AdminCard>
          <DataTable
            columns={[
              {
                key: 'requester', label: 'Requester', width: 230,
                render: (row) => (
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                    <Avatar uri={row.requester.avatar_url} name={row.requester.display_name} size={30} />
                    <View style={{ minWidth: 0 }}>
                      <Text style={[type.smallMedium, { color: colors.ink }]} numberOfLines={1}>{row.requester.display_name}</Text>
                      <Text style={[type.tiny, { color: colors.muted }]} numberOfLines={1}>@{row.requester.username}</Text>
                    </View>
                  </View>
                ),
              },
              {
                key: 'target', label: 'Requested account', width: 230,
                render: (row) => (
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                    <Avatar uri={row.target.avatar_url} name={row.target.display_name} size={30} />
                    <View style={{ minWidth: 0 }}>
                      <Text style={[type.smallMedium, { color: colors.ink }]} numberOfLines={1}>{row.target.display_name}</Text>
                      <Text style={[type.tiny, { color: colors.muted }]} numberOfLines={1}>@{row.target.username}</Text>
                    </View>
                  </View>
                ),
              },
              { key: 'status', label: 'Status', width: 130, render: (row) => <StatusBadge status={row.status} /> },
              { key: 'created', label: 'Requested', width: 190, render: (row) => <Text style={[type.small, { color: colors.inkSoft }]}>{formatDateTime(row.created_at)}</Text> },
            ]}
            rows={rows}
            rowKey={(row) => row.id}
            emptyTitle="No follow requests found"
            emptyDescription="Try a different status or search term."
          />
          <Pagination page={page} pageSize={PAGE_SIZE} total={data?.total ?? 0} onPageChange={setPage} />
        </AdminCard>
      ) : null}
    </AdminPage>
  );
}

export function generateMetadata() {
  return adminPageMetadata('Follow Request Oversight', '/admin/follow-requests');
}
