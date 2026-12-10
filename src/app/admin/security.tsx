import { adminPageMetadata } from '../../lib/seo';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { ClayButton } from '../../components/ui';
import { useAdmin } from '../../components/admin/AdminProvider';
import {
  AdminCard,
  AdminPage,
  AdminRestricted,
  DataTable,
  LoadingCard,
  StatCard,
  StatusBadge,
} from '../../components/admin/AdminUI';
import {
  adminApi,
  formatDateTime,
  friendlyError,
  titleCase,
  type AdminAccount,
  type AdminAudit,
} from '../../lib/admin';
import { useTheme } from '../../theme/theme';

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

export default function AdminSecurityScreen() {
  const { can } = useAdmin();
  const { colors, type } = useTheme();
  const [admins, setAdmins] = useState<AdminAccount[]>([]);
  const [events, setEvents] = useState<AdminAudit[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [loadedAt, setLoadedAt] = useState(0);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    setWarning(null);
    const [adminsResult, auditResult] = await Promise.allSettled([
      adminApi.listAdmins(),
      adminApi.listAudit({ p_resource: 'admin', p_limit: 100, p_offset: 0 }),
    ]);

    if (adminsResult.status === 'fulfilled') {
      setAdmins(adminsResult.value.items ?? []);
    } else {
      setAdmins([]);
    }

    if (auditResult.status === 'fulfilled') {
      setEvents(
        (auditResult.value.items ?? []).filter(
          (entry) => entry.action === 'auth.login' || entry.action === 'auth.logout',
        ),
      );
    } else {
      setEvents([]);
    }

    const failures = [adminsResult, auditResult]
      .filter((result): result is PromiseRejectedResult => result.status === 'rejected')
      .map((result) => friendlyError(result.reason));
    if (failures.length === 2) {
      setError(failures[0]);
    } else if (failures.length === 1) {
      setWarning(failures[0]);
    }
    setLoadedAt(Date.now());
    setLoading(false);
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => void load(), 0);
    return () => clearTimeout(timer);
  }, [load]);

  const stats = useMemo(() => {
    const weekAgo = loadedAt - WEEK_MS;
    return {
      active: admins.filter((account) => account.is_active).length,
      inactive: admins.filter((account) => !account.is_active).length,
      protectedAccounts: admins.filter((account) => account.is_protected).length,
      recentSessions: admins.filter(
        (account) => account.last_sign_in_at && new Date(account.last_sign_in_at).getTime() >= weekAgo,
      ).length,
    };
  }, [admins, loadedAt]);

  if (!can('audit.view') && !can('audit_logs.view') && !can('admins.view') && !can('admin.manage')) {
    return <AdminRestricted permission="audit.view or admins.view" />;
  }

  return (
    <AdminPage
      title="Security Center"
      subtitle="Staff access, protected accounts and authentication events read from backend Auth and the append-only admin audit log."
      actions={<ClayButton label="Refresh" variant="secondary" size="sm" icon="refresh-cw" loading={loading} onPress={() => void load()} />}
    >
      {loading ? <LoadingCard label="Loading security data" /> : null}
      {!loading && error ? (
        <AdminCard>
          <Text style={[type.body, { color: colors.danger }]}>{error}</Text>
        </AdminCard>
      ) : null}
      {!loading && warning ? (
        <AdminCard>
          <Text style={[type.small, { color: colors.muted }]}>{warning}</Text>
        </AdminCard>
      ) : null}

      {!loading ? (
        <>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
            <StatCard label="Active administrators" value={stats.active} icon="shield" accent />
            <StatCard label="Inactive administrators" value={stats.inactive} icon="user-x" />
            <StatCard label="Protected accounts" value={stats.protectedAccounts} icon="lock" />
            <StatCard label="Signed in this week" value={stats.recentSessions} icon="log-in" />
          </View>

          <AdminCard>
            <Text style={[type.h3, { color: colors.ink }]}>Administrator access</Text>
            <Text style={[type.small, { color: colors.muted }]}>
              Roles are enforced by Postgres. The protected bootstrap Super Admin cannot be demoted, deactivated or removed by another administrator.
            </Text>
            <DataTable
              columns={[
                {
                  key: 'admin',
                  label: 'Administrator',
                  width: 230,
                  render: (row) => (
                    <View style={{ gap: 2 }}>
                      <Text style={[type.smallMedium, { color: colors.ink }]} numberOfLines={1}>{row.display_name}</Text>
                      <Text style={[type.tiny, { color: colors.muted }]} numberOfLines={1}>@{row.username}</Text>
                    </View>
                  ),
                },
                { key: 'role', label: 'Role', width: 170, render: (row) => <StatusBadge status={row.role} /> },
                {
                  key: 'status',
                  label: 'Status',
                  width: 120,
                  render: (row) => <StatusBadge status={row.is_active ? 'active' : 'suspended'} />,
                },
                {
                  key: 'protected',
                  label: 'Protection',
                  width: 140,
                  render: (row) => (
                    <Text style={[type.small, { color: row.is_protected ? colors.accent : colors.muted }]}>
                      {row.is_protected ? 'Protected' : 'Standard'}
                    </Text>
                  ),
                },
                {
                  key: 'login',
                  label: 'Last sign-in',
                  width: 190,
                  render: (row) => <Text style={[type.small, { color: colors.inkSoft }]}>{formatDateTime(row.last_sign_in_at)}</Text>,
                },
              ]}
              rows={admins}
              rowKey={(row) => row.user_id}
              emptyTitle="No administrator records"
              emptyDescription="Staff accounts will appear after an administrator role is granted."
            />
          </AdminCard>

          <AdminCard>
            <Text style={[type.h3, { color: colors.ink }]}>Authentication events</Text>
            <Text style={[type.small, { color: colors.muted }]}>
              The latest 100 admin-resource audit entries, filtered to sign-in and sign-out events.
            </Text>
            <DataTable
              columns={[
                {
                  key: 'action',
                  label: 'Event',
                  width: 170,
                  render: (row) => <Text style={[type.smallMedium, { color: colors.ink }]}>{titleCase(row.action)}</Text>,
                },
                {
                  key: 'actor',
                  label: 'Administrator',
                  width: 190,
                  render: (row) => <Text style={[type.small, { color: colors.inkSoft }]}>@{row.actor_username ?? 'system'}</Text>,
                },
                { key: 'role', label: 'Role', width: 170, render: (row) => <StatusBadge status={row.actor_role ?? 'system'} /> },
                {
                  key: 'when',
                  label: 'When',
                  width: 200,
                  render: (row) => <Text style={[type.small, { color: colors.muted }]}>{formatDateTime(row.created_at)}</Text>,
                },
              ]}
              rows={events}
              rowKey={(row) => row.id}
              emptyTitle="No authentication events yet"
              emptyDescription="Admin sign-in and sign-out events are recorded here once the audit migration is applied."
            />
          </AdminCard>
        </>
      ) : null}
    </AdminPage>
  );
}

export function generateMetadata() {
  return adminPageMetadata('Security Center', '/admin/security');
}
