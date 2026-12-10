import { useEffect } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { Slot, usePathname, useRouter, type Href } from 'expo-router';
import { useConvexAuth } from 'convex/react';
import { AppShell } from '../../components/AppShell';
import { useTheme } from '../../theme/theme';

export default function TabsLayout() {
  const { isLoading, isAuthenticated } = useConvexAuth();
  const router = useRouter();
  const pathname = usePathname();
  const { colors } = useTheme();

  const publicRoute = pathname.startsWith('/support/articles');

  useEffect(() => {
    if (!isLoading && !isAuthenticated && !publicRoute) {
      router.replace({ pathname: '/auth', params: { next: pathname } } as Href);
    }
  }, [isAuthenticated, isLoading, pathname, publicRoute, router]);

  // Never render app data for a signed-out visitor, even for one frame.
  if (!publicRoute && (isLoading || !isAuthenticated)) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.background }}>
        <ActivityIndicator color={colors.accent} />
      </View>
    );
  }

  return (
    <AppShell>
      <Slot />
    </AppShell>
  );
}
