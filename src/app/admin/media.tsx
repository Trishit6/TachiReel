import { adminPageMetadata } from '../../lib/seo';
import { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import { ClayButton, ClayInput, Dialog, useToast } from '../../components/ui';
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
import { friendlyError } from '../../lib/admin';
import {
  deleteOrphanedMedia,
  fetchMediaUsage,
  isMediaConfigured,
  type MediaUsage,
  type MediaUsageOrphan,
} from '../../lib/media';
import { useTheme } from '../../theme/theme';

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const exponent = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** exponent;
  return `${value.toFixed(value >= 10 || exponent === 0 ? 0 : 1)} ${units[exponent]}`;
}

const BUCKET_LABELS: Record<string, string> = {
  avatars: 'Profile avatars',
  'post-media': 'Posts and Reelyx media',
  'support-attachments': 'Support attachments',
};

export default function AdminMediaScreen() {
  const { can } = useAdmin();
  const toast = useToast();
  const { colors, type } = useTheme();
  const [usage, setUsage] = useState<MediaUsage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deleteTargets, setDeleteTargets] = useState<MediaUsageOrphan[] | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState('');
  const [deleting, setDeleting] = useState(false);

  const canDelete = can('posts.delete');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setUsage(await fetchMediaUsage());
    } catch (caught) {
      setError(friendlyError(caught));
      setUsage(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => void load(), 0);
    return () => clearTimeout(timer);
  }, [load]);

  const openDelete = (targets: MediaUsageOrphan[]) => {
    setDeleteConfirm('');
    setDeleteTargets(targets);
  };

  const confirmDelete = async () => {
    if (!deleteTargets?.length || deleteConfirm.trim().toUpperCase() !== 'DELETE') return;
    setDeleting(true);
    try {
      const keys = deleteTargets.map((item) => `${item.bucket}/${item.path}`);
      // The Worker accepts at most 100 keys per request; delete every selected
      // object in sequential batches instead of silently truncating.
      let deleted = 0;
      let skipped = 0;
      let failed = 0;
      for (let index = 0; index < keys.length; index += 100) {
        const batch = await deleteOrphanedMedia(keys.slice(index, index + 100));
        deleted += batch.deleted;
        skipped += batch.skipped;
        failed += batch.failed;
      }
      toast.show(
        `Deleted ${deleted} object(s). ${skipped} still referenced or too recent, ${failed} failed.`,
        failed ? 'error' : 'success',
      );
      setDeleteTargets(null);
      setDeleteConfirm('');
      await load();
    } catch (caught) {
      toast.show(friendlyError(caught), 'error');
      // Earlier batches may have completed; re-read storage so the counts and list
      // reflect what was actually deleted.
      void load();
    } finally {
      setDeleting(false);
    }
  };

  const copyOrphans = async () => {
    if (!usage?.orphans.items.length) return;
    try {
      const Clipboard = await import('expo-clipboard');
      const lines = usage.orphans.items.map((item) => `${item.bucket}/${item.path}\t${item.size}`);
      await Clipboard.setStringAsync(lines.join('\n'));
      toast.show(`Copied ${lines.length} orphaned object keys.`, 'success');
    } catch {
      toast.show('Could not copy the object list.', 'error');
    }
  };

  if (!can('posts.view')) return <AdminRestricted permission="posts.view" />;

  return (
    <AdminPage
      title="Media Management"
      subtitle="Object storage usage and orphaned objects. The worker verifies your admin permission before listing the bucket."
      actions={
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {usage?.orphans.items.length ? (
            <ClayButton label="Copy orphan keys" variant="outline" size="sm" icon="copy" onPress={() => void copyOrphans()} />
          ) : null}
          {canDelete && usage?.orphans.items.length ? (
            <ClayButton label="Delete visible orphans" variant="danger" size="sm" icon="trash-2" onPress={() => openDelete(usage.orphans.items)} />
          ) : null}
          <ClayButton label="Run audit" variant="secondary" size="sm" icon="refresh-cw" loading={loading} onPress={() => void load()} />
        </View>
      }
    >
      {!isMediaConfigured ? (
        <AdminCard>
          <Text style={[type.body, { color: colors.danger }]}>Media storage is not configured. Set EXPO_PUBLIC_MEDIA_SIGN_URL.</Text>
        </AdminCard>
      ) : null}

      {loading ? <LoadingCard label="Scanning object storage" /> : null}

      {!loading && error ? (
        <AdminCard>
          <Text style={[type.body, { color: colors.danger }]}>{error}</Text>
          <Text style={[type.small, { color: colors.muted }]}>
            The media audit needs the updated workers/media deployment with a server-only DATABASE_URL secret. Apply neon/oversight_v10.sql, redeploy the Worker, then try again.
          </Text>
        </AdminCard>
      ) : null}

      {usage ? (
        <>
          <View style={{ flexDirection: 'row', gap: 12, flexWrap: 'wrap' }}>
            <StatCard label="Objects in storage" value={usage.totals.objects} icon="database" />
            <StatCard label="Storage used" value={formatBytes(usage.totals.bytes)} icon="hard-drive" />
            <StatCard label="Known in database" value={usage.known_objects} icon="check-circle" />
            <StatCard label="Orphaned objects" value={usage.orphans.count} icon="alert-triangle" accent={usage.orphans.count > 0} />
          </View>

          <AdminCard>
            <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
              <Feather name="info" size={15} color={colors.accent} style={{ marginTop: 2 }} />
              <Text style={[type.small, { color: colors.muted, flex: 1 }]}>
                An object is orphaned when it exists in object storage but no profile, post or support attachment references it. Objects newer than 24 hours are withheld to avoid deleting in-flight uploads, and the Worker re-checks every key (including age) immediately before deletion. Checked {new Date(usage.checked_at).toLocaleString()}.
              </Text>
            </View>
          </AdminCard>

          <AdminCard>
            <Text style={[type.h3, { color: colors.ink }]}>Usage by prefix</Text>
            <DataTable
              columns={[
                { key: 'bucket', label: 'Bucket / prefix', width: 260, render: (row) => <Text style={[type.smallMedium, { color: colors.ink }]}>{BUCKET_LABELS[row.bucket] ?? row.bucket}</Text> },
                { key: 'bucketKey', label: 'Prefix', width: 200, render: (row) => <Text style={[type.small, { color: colors.muted }]}>{row.bucket}</Text> },
                { key: 'objects', label: 'Objects', width: 130, render: (row) => <Text style={[type.small, { color: colors.inkSoft }]}>{row.objects.toLocaleString()}</Text> },
                { key: 'bytes', label: 'Size', width: 130, render: (row) => <Text style={[type.small, { color: colors.inkSoft }]}>{formatBytes(row.bytes)}</Text> },
              ]}
              rows={usage.buckets}
              rowKey={(row) => row.bucket}
              emptyTitle="No media found"
              emptyDescription="The bucket is empty or not reachable."
            />
          </AdminCard>

          <AdminCard>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <Text style={[type.h3, { color: colors.ink }]}>Orphaned objects</Text>
              <Text style={[type.small, { color: colors.muted }]}>{formatBytes(usage.orphans.bytes)}</Text>
            </View>
            {usage.orphans.pending ? (
              <Text style={[type.small, { color: colors.muted }]}>
                {usage.orphans.pending.toLocaleString()} unreferenced object(s) are inside the {usage.orphans.grace_hours ?? 24}-hour upload safety window and are excluded from deletion.
              </Text>
            ) : null}
            {usage.orphans.truncated ? (
              <Text style={[type.small, { color: colors.muted }]}>
                Showing the first {usage.orphans.counted.toLocaleString()} of {usage.orphans.count.toLocaleString()} orphans. Copy the visible keys and re-run after cleanup.
              </Text>
            ) : null}
            <DataTable
              columns={[
                { key: 'path', label: 'Object key', width: 420, render: (row) => <Text style={[type.small, { color: colors.ink }]} numberOfLines={1}>{row.path}</Text> },
                { key: 'bucket', label: 'Prefix', width: 170, render: (row) => <StatusBadge status={row.bucket} /> },
                { key: 'size', label: 'Size', width: 110, render: (row) => <Text style={[type.small, { color: colors.inkSoft }]}>{formatBytes(row.size)}</Text> },
                { key: 'modified', label: 'Last modified', width: 190, render: (row) => <Text style={[type.small, { color: colors.muted }]}>{row.last_modified ? new Date(row.last_modified).toLocaleString() : '—'}</Text> },
                {
                  key: 'actions', label: 'Actions', width: 110,
                  render: (row) => canDelete ? (
                    <ClayButton label="Delete" size="sm" variant="outline" icon="trash-2" onPress={() => openDelete([row])} />
                  ) : <Text style={[type.small, { color: colors.muted }]}>—</Text>,
                },
              ]}
              rows={usage.orphans.items}
              rowKey={(row) => `${row.bucket}:${row.path}`}
              emptyTitle="No orphaned objects"
              emptyDescription="Every object in storage is referenced by a database row."
            />
          </AdminCard>
        </>
      ) : null}

      <Dialog
        visible={Boolean(deleteTargets)}
        title={deleteTargets && deleteTargets.length > 1 ? `Delete ${deleteTargets.length} orphaned objects?` : 'Delete this orphaned object?'}
        message="The media Worker re-checks every key against the database first and refuses any object still referenced by a profile, post or support attachment. This cannot be undone."
        confirmLabel={deleting ? 'Deleting…' : 'Delete objects'}
        cancelLabel="Keep them"
        onConfirm={deleteConfirm.trim().toUpperCase() === 'DELETE' && !deleting ? () => void confirmDelete() : undefined}
        onCancel={() => { setDeleteTargets(null); setDeleteConfirm(''); }}
        destructive
        loading={deleting}
      >
        <Text style={[type.small, { color: colors.muted }]}>
          {deleteTargets?.slice(0, 3).map((item) => `${item.bucket}/${item.path}`).join('\n')}
          {deleteTargets && deleteTargets.length > 3 ? `\n…and ${deleteTargets.length - 3} more` : ''}
        </Text>
        <ClayInput
          label="Confirmation"
          value={deleteConfirm}
          onChangeText={setDeleteConfirm}
          placeholder="Type DELETE"
          autoCapitalize="characters"
          autoCorrect={false}
        />
      </Dialog>
    </AdminPage>
  );
}

export function generateMetadata() {
  return adminPageMetadata('Media Management', '/admin/media');
}
