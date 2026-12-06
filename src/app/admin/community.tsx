import { adminPageMetadata } from '../../lib/seo';
import { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { router } from 'expo-router';
import { ClayButton } from '../../components/ui';
import { useAdmin } from '../../components/admin/AdminProvider';
import {
  AdminCard,
  AdminPage,
  AdminRestricted,
  DataTable,
  LoadingCard,
  StatCard,
} from '../../components/admin/AdminUI';
import {
  adminApi,
  formatDateTime,
  friendlyError,
  truncate,
  type CommunityOverview,
} from '../../lib/admin';
import { useTheme } from '../../theme/theme';

export default function AdminCommunityScreen() {
  const { can } = useAdmin();
  const { colors, type } = useTheme();
  const [data, setData] = useState<CommunityOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await adminApi.communityOverview());
    } catch (caught) {
      setError(friendlyError(caught));
      setData(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => void load(), 0);
    return () => clearTimeout(timer);
  }, [load]);

  if (!can('users.view')) return <AdminRestricted permission="users.view" />;

  return (
    <AdminPage
      title="Community Management"
      subtitle="A live view of account restrictions, pending follow requests, blocks and moderation warnings."
      actions={
        <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
          <ClayButton label="Refresh" variant="secondary" size="sm" icon="refresh-cw" loading={loading} onPress={() => void load()} />
          <ClayButton label="Open users" variant="outline" size="sm" icon="users" onPress={() => router.push('/admin/users')} />
          <ClayButton label="Open reports" variant="outline" size="sm" icon="flag" onPress={() => router.push('/admin/reports')} />
        </View>
      }
    >
      {loading ? <LoadingCard label="Loading community health" /> : null}
      {!loading && error ? (
        <AdminCard>
          <Text style={[type.body, { color: colors.danger }]}>{error}</Text>
          <Text style={[type.small, { color: colors.muted, marginTop: 8 }]}>
            Community Management needs the v3 migration. Apply neon/features_v3.sql after neon/admin_rbac_v2.sql.
          </Text>
        </AdminCard>
      ) : null}

      {!loading && data ? (
        <>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
            <StatCard label="Suspended accounts" value={data.suspended_accounts} icon="slash" accent />
            <StatCard label="Pending follow requests" value={data.pending_follow_requests} icon="user-plus" />
            <StatCard label="Blocks" value={data.blocks} icon="user-x" />
            <StatCard label="Warnings issued" value={data.warnings} icon="alert-triangle" />
          </View>

          <AdminCard>
            <Text style={[type.h3, { color: colors.ink }]}>Recent blocks</Text>
            <Text style={[type.small, { color: colors.muted }]}>
              Blocks are mutual visibility barriers enforced by RLS. This list is read-only and never exposes private content.
            </Text>
            <DataTable
              columns={[
                {
                  key: 'blocker',
                  label: 'Blocked by',
                  width: 220,
                  render: (row) => <Text style={[type.smallMedium, { color: colors.ink }]}>@{row.blocker_username ?? 'member'}</Text>,
                },
                {
                  key: 'blocked',
                  label: 'Blocked account',
                  width: 220,
                  render: (row) => <Text style={[type.small, { color: colors.inkSoft }]}>@{row.blocked_username ?? 'member'}</Text>,
                },
                {
                  key: 'created',
                  label: 'When',
                  width: 200,
                  render: (row) => <Text style={[type.small, { color: colors.muted }]}>{formatDateTime(row.created_at)}</Text>,
                },
              ]}
              rows={data.recent_blocks}
              rowKey={(row) => `${row.blocker_username}-${row.blocked_username}-${row.created_at}`}
              emptyTitle="No blocks recorded"
              emptyDescription="Member blocks will appear here as they are created."
            />
          </AdminCard>

          <AdminCard>
            <Text style={[type.h3, { color: colors.ink }]}>Recent warnings</Text>
            <Text style={[type.small, { color: colors.muted }]}>
              Warnings are issued by moderators from reports or the user detail screen and recorded in the audit log.
            </Text>
            <DataTable
              columns={[
                {
                  key: 'member',
                  label: 'Member',
                  width: 210,
                  render: (row) => (
                    <View style={{ gap: 2 }}>
                      <Text style={[type.smallMedium, { color: colors.ink }]} numberOfLines={1}>{row.display_name ?? 'Member'}</Text>
                      <Text style={[type.tiny, { color: colors.muted }]} numberOfLines={1}>@{row.username ?? 'unknown'}</Text>
                    </View>
                  ),
                },
                {
                  key: 'reason',
                  label: 'Reason',
                  width: 340,
                  render: (row) => <Text style={[type.small, { color: colors.inkSoft }]} numberOfLines={2}>{truncate(row.reason, 160)}</Text>,
                },
                {
                  key: 'staff',
                  label: 'Issued by',
                  width: 170,
                  render: (row) => <Text style={[type.small, { color: colors.inkSoft }]}>@{row.issued_by_username ?? 'system'}</Text>,
                },
                {
                  key: 'created',
                  label: 'When',
                  width: 200,
                  render: (row) => <Text style={[type.small, { color: colors.muted }]}>{formatDateTime(row.created_at)}</Text>,
                },
              ]}
              rows={data.recent_warnings}
              rowKey={(row) => `${row.username}-${row.created_at}`}
              emptyTitle="No warnings recorded"
              emptyDescription="Warnings issued from moderation will appear here."
            />
          </AdminCard>
        </>
      ) : null}
    </AdminPage>
  );
}

export function generateMetadata() {
  return adminPageMetadata('Community Management', '/admin/community');
}
