import { adminPageMetadata } from '../../lib/seo';
import { Text, View } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import { AdminCard, AdminPage, AdminRestricted } from '../../components/admin/AdminUI';
import { useAdmin } from '../../components/admin/AdminProvider';
import { useTheme } from '../../theme/theme';

export default function AdminMediaScreen() {
  const { can } = useAdmin();
  const { colors, type } = useTheme();
  if (!can('posts.view')) return <AdminRestricted permission="posts.view" />;

  return (
    <AdminPage
      title="Media Management"
      subtitle="TachiReel uploads are stored in Convex File Storage."
    >
      <AdminCard>
        <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12 }}>
          <Feather name="database" size={18} color={colors.accent} style={{ marginTop: 2 }} />
          <View style={{ flex: 1, gap: 8 }}>
            <Text style={[type.h3, { color: colors.ink }]}>Convex native storage</Text>
            <Text style={[type.body, { color: colors.inkSoft }]}>
              Profile pictures, post photos, Reelyx videos and support attachments use authenticated Convex upload URLs and storage IDs.
            </Text>
            <Text style={[type.small, { color: colors.muted }]}>
              The backend does not provide a storage-listing API, so this page does not invent bucket totals or offer unsafe orphan deletion. Unreferenced uploads are removed by their owning upload flow when a save fails.
            </Text>
          </View>
        </View>
      </AdminCard>
    </AdminPage>
  );
}

export function generateMetadata() {
  return adminPageMetadata('Media Management', '/admin/media');
}
