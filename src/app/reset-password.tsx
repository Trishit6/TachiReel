import { privatePageMetadata } from '../lib/seo';
import { useEffect } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { router } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { TachiReelMark, TachiReelWordmark } from '../components/Brand';
import { SemanticHeading } from '../components/SemanticHeading';
import { ClayButton, ClayCard, IconButton } from '../components/ui';
import { backend } from '../lib/backend';
import { useTheme } from '../theme/theme';

export default function ResetPasswordScreen() {
  const { colors, type, resolved, toggleTheme } = useTheme();

  useEffect(() => {
    // Clerk's reset flow runs on the sign-in screen via an emailed code.
    // Keep this route as a friendly pointer so old links still land somewhere.
  }, []);

  return (
    <SafeAreaView edges={['top', 'bottom']} style={{ flex: 1, backgroundColor: colors.background }}>
      <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', padding: 20 }} keyboardShouldPersistTaps="handled">
        <View style={{ width: '100%', maxWidth: 460, alignSelf: 'center', gap: 18 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <Pressable onPress={() => router.replace('/')} style={{ flexDirection: 'row', alignItems: 'center', gap: 9 }}>
              <TachiReelMark size={34} />
              <TachiReelWordmark size={22} />
            </Pressable>
            <IconButton icon={resolved === 'dark' ? 'sun' : 'moon'} label="Toggle theme" variant="ghost" size={36} onPress={toggleTheme} />
          </View>

          <ClayCard style={{ padding: 24 }} elevated="lifted" radius={28}>
            <View style={{ gap: 12 }}>
              <SemanticHeading style={[type.h1, { color: colors.ink }]}>Reset your password.</SemanticHeading>
              <Text style={[type.body, { color: colors.muted }]}>
                Password reset uses a code sent to your email. Go to the sign-in screen, choose “Forgot password?”, and enter your email to receive it.
              </Text>
              {backend ? null : <Text style={[type.small, { color: colors.muted }]}>Set EXPO_PUBLIC_API_URL in .env to enable account recovery.</Text>}
              <View style={{ marginTop: 8 }}>
                <ClayButton label="Go to sign in" full iconRight="arrow-right" onPress={() => router.replace('/auth')} />
              </View>
            </View>
          </ClayCard>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

export function generateMetadata() {
  return privatePageMetadata({
    title: 'Reset password',
    description: 'Choose a new password for your TachiReel account.',
    path: '/reset-password',
  });
}
