import { privatePageMetadata } from '../lib/seo';
import { useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import Feather from '@expo/vector-icons/Feather';
import { LinearGradient } from 'expo-linear-gradient';
import * as Linking from 'expo-linking';
import { ClayHeart } from '../components/ClayIllustration';
import { TachiReelMark, TachiReelWordmark } from '../components/Brand';
import { SemanticHeading } from '../components/SemanticHeading';
import { Checkbox, ClayButton, ClayCard, ClayInput, Dialog, IconButton, Notice, PasswordInput } from '../components/ui';
import { DEMO_EMAIL, DEMO_PASSWORD, isDemoCredentials, startDemoSession } from '../lib/demo-session';
import { isNeonConfigured, isTeen as checkIsTeen, neon } from '../lib/neon';
import { isKeyboardFocus } from '../lib/a11y';
import { useSession } from '../lib/session';
import { writePreference } from '../lib/storage';
import { useTheme } from '../theme/theme';

type Mode = 'signIn' | 'signUp';
type View_ = 'form' | 'forgot' | 'verify';
type Field = 'fullName' | 'username' | 'email' | 'password' | 'confirmPassword' | 'birthDate';

const USERNAME_PATTERN = /^[A-Za-z0-9._]{3,30}$/;
const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[A-Za-z]{2,}$/;

const VALUES = [
  { icon: 'lock' as const, label: 'Private by default' },
  { icon: 'heart' as const, label: 'Kind by design' },
  { icon: 'users' as const, label: 'Small circles' },
];

function resetRedirect(): string {
  const base = process.env.EXPO_PUBLIC_APP_URL?.replace(/\/$/, '');
  if (base) return `${base}/reset-password`;
  if (Platform.OS === 'web' && typeof window !== 'undefined') return `${window.location.origin}/reset-password`;
  return Linking.createURL('/reset-password');
}

export default function AuthScreen() {
  const { colors, type, radii, resolved, toggleTheme } = useTheme();
  const { width } = useWindowDimensions();
  const wide = width >= 1024;
  const gutter = width < 400 ? 16 : 20;
  const params = useLocalSearchParams<{ mode?: string }>();
  const { refresh } = useSession();

  const [mode, setMode] = useState<Mode>(params.mode === 'signup' ? 'signUp' : 'signIn');
  const [view, setView] = useState<View_>('form');
  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState(isNeonConfigured ? '' : DEMO_EMAIL);
  const [password, setPassword] = useState(isNeonConfigured ? '' : DEMO_PASSWORD);
  const [confirmPassword, setConfirmPassword] = useState('');
  const [birthDate, setBirthDate] = useState('');
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [legal, setLegal] = useState<'terms' | 'privacy' | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<Field, string>>>({});
  const [demoHintDismissed, setDemoHintDismissed] = useState(false);
  const [focusedControl, setFocusedControl] = useState<string | null>(null);

  const teenAccount = birthDate.length === 10 && checkIsTeen(birthDate);

  const validateField = (field: Field): string | null => {
    switch (field) {
      case 'fullName':
        return fullName.trim().length >= 2 ? null : 'Add your full name so people know who they are following.';
      case 'username':
        return USERNAME_PATTERN.test(username.trim())
          ? null
          : 'Usernames are 3–30 characters using letters, numbers, dots or underscores.';
      case 'email':
        return EMAIL_PATTERN.test(email.trim()) ? null : 'Enter a valid email address.';
      case 'password':
        if (!password) return 'Enter your password to continue.';
        return mode === 'signUp' && password.length < 8 ? 'Use at least 8 characters for your password.' : null;
      case 'confirmPassword':
        return password === confirmPassword ? null : 'The two passwords do not match.';
      case 'birthDate':
        if (!/^\d{4}-\d{2}-\d{2}$/.test(birthDate)) return 'Enter your date of birth in YYYY-MM-DD format.';
        if (Number.isNaN(new Date(`${birthDate}T00:00:00`).getTime())) return 'That date of birth is not valid.';
        return null;
      default:
        return null;
    }
  };

  const validateFieldOnBlur = (field: Field) => {
    const message = validateField(field);
    setFieldErrors((current) => ({ ...current, [field]: message ?? undefined }));
  };

  const clearFieldError = (field: Field) => {
    setFieldErrors((current) => {
      if (!current[field]) return current;
      const next = { ...current };
      delete next[field];
      return next;
    });
  };

  const validateForm = (): boolean => {
    const fields: Field[] = mode === 'signUp'
      ? ['fullName', 'username', 'email', 'password', 'confirmPassword', 'birthDate']
      : ['email', 'password'];
    const next: Partial<Record<Field, string>> = {};
    for (const field of fields) {
      const message = validateField(field);
      if (message) next[field] = message;
    }
    setFieldErrors(next);
    return Object.keys(next).length === 0;
  };

  const switchMode = (next: Mode) => {
    setMode(next);
    setView('form');
    setError(null);
    setSuccess(null);
    setFieldErrors({});
  };

  const finishSignIn = async (userId: string) => {
    const client = neon;
    if (!client) return;
    const { data: profile, error: profileError } = await client
      .from('profiles')
      .select('account_status')
      .eq('id', userId)
      .maybeSingle();
    if (profileError) throw profileError;
    if (profile?.account_status === 'pending_guardian') router.replace('/guardian-pending');
    else if (profile?.account_status === 'active') router.replace('/(tabs)/home');
    else if (profile?.account_status === 'deactivated' || profile?.account_status === 'banned') {
      router.replace('/(tabs)/settings');
    } else throw new Error('Your account is not active. Contact support for help.');
  };

  const authenticate = async () => {
    setError(null);
    setSuccess(null);

    if (!validateForm()) return;

    if (!neon) {
      if (mode === 'signIn' && isDemoCredentials(email, password)) {
        startDemoSession();
        await writePreference('tachireel.remember', remember ? '1' : '0');
        await refresh();
        router.replace('/(tabs)/home');
        return;
      }
      setError('Connect a Neon project in .env to create accounts. The demo login above works without one.');
      return;
    }

    setBusy(true);
    try {
      await writePreference('tachireel.remember', remember ? '1' : '0');

      if (mode === 'signUp') {
        const result = await neon.auth.signUp({
          email: email.trim(),
          password,
          options: {
            data: { displayName: fullName.trim() },
          },
        });
        if (result.error) throw result.error;
        if (!result.data.session?.user) throw new Error('Sign-up succeeded without a session. Please log in.');
        // Profiles are created server-side so age, consent, and visibility
        // are derived from the verified signup values, not trusted input.
        const { error: profileError } = await neon.rpc('create_profile', {
          p_username: username.trim().toLowerCase(),
          p_display_name: fullName.trim(),
          p_date_of_birth: birthDate,
          p_country: 'IN',
          p_profile_visibility: teenAccount ? 'private' : 'public',
          p_sensitive_content_opt_in: false,
        });
        if (profileError) throw profileError;
        await finishSignIn(result.data.session.user.id);
        return;
      }

      const result = await neon.auth.signInWithPassword({ email: email.trim(), password });
      if (result.error) throw result.error;
      if (!result.data.user) throw new Error('Sign-in succeeded without a user session.');
      await finishSignIn(result.data.user.id);
    } catch (authError) {
      setError(authError instanceof Error ? authError.message : 'Could not continue. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const sendReset = async () => {
    setError(null);
    setSuccess(null);
    if (!EMAIL_PATTERN.test(email.trim())) {
      setFieldErrors({ email: 'Enter the email address on your account.' });
      return;
    }
    if (!neon) {
      setError('Password reset needs a connected Neon project.');
      return;
    }
    setBusy(true);
    try {
      const { error: resetError } = await neon.auth.resetPasswordForEmail(email.trim(), { redirectTo: resetRedirect() });
      if (resetError) throw resetError;
      setSuccess('If that email has a TachiReel account, a secure reset link is on its way.');
    } catch (resetError) {
      setError(resetError instanceof Error ? resetError.message : 'Could not send the reset email.');
    } finally {
      setBusy(false);
    }
  };

  const resendVerification = async () => {
    setError(null);
    setSuccess(null);
    if (!neon) return;
    setBusy(true);
    try {
      const { error: resendError } = await neon.auth.resend({ type: 'signup', email: email.trim() });
      if (resendError) throw resendError;
      setSuccess('Verification email sent. Check your inbox and spam folder.');
    } catch (resendError) {
      setError(resendError instanceof Error ? resendError.message : 'Could not resend the email.');
    } finally {
      setBusy(false);
    }
  };

  const modeTab = (item: Mode, label: string) => {
    const active = mode === item;
    return (
      <Pressable
        key={item}
        onPress={() => switchMode(item)}
        onFocus={(event) => setFocusedControl(isKeyboardFocus(event) ? item : null)}
        onBlur={() => setFocusedControl((current) => (current === item ? null : current))}
        accessibilityRole="tab"
        accessibilityState={{ selected: active }}
        accessibilityLabel={label}
        style={({ pressed, hovered }) => ({
          flex: 1,
          minHeight: 44,
          borderRadius: radii.control,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: active ? colors.surface : hovered || pressed ? colors.backgroundAlt : 'transparent',
          borderWidth: 1,
          borderColor: active ? colors.line : 'transparent',
          ...(Platform.OS === 'web' && !active ? { cursor: 'pointer' as const } : {}),
          ...(Platform.OS === 'web' && focusedControl === item
            ? { outlineStyle: 'solid' as const, outlineWidth: 2, outlineColor: colors.focus, outlineOffset: 2 }
            : {}),
        })}
      >
        <Text style={[type.buttonSmall, { color: active ? colors.ink : colors.muted }]}>{label}</Text>
      </Pressable>
    );
  };

  const field = (name: Field, errorText: string | undefined) => errorText ?? fieldErrors[name] ?? null;

  const form = (
    <>
      <View style={{ marginBottom: 18 }}>
        <Text style={[type.tiny, { color: colors.accent, marginBottom: 6 }]}>
          {mode === 'signUp' ? 'A fresh start' : 'Good to see you'}
        </Text>
        <SemanticHeading style={[type.h1, { color: colors.ink }]}>
          {mode === 'signUp' ? 'Create your account.' : 'Welcome back.'}
        </SemanticHeading>
      </View>

      <View accessibilityRole="tablist" style={{ flexDirection: 'row', backgroundColor: colors.backgroundAlt, borderRadius: radii.input, padding: 4, marginBottom: 20, gap: 4 }}>
        {modeTab('signIn', 'Log in')}
        {modeTab('signUp', 'Create account')}
      </View>

      <View style={{ gap: 14, minHeight: wide ? 200 : 0 }}>
        {mode === 'signUp' ? (
          <>
            <ClayInput
              label="Full name"
              value={fullName}
              onChangeText={(value) => { setFullName(value); clearFieldError('fullName'); }}
              onBlur={() => validateFieldOnBlur('fullName')}
              placeholder="Aanya Sharma"
              autoComplete="name"
              error={field('fullName', undefined)}
            />
            <ClayInput
              label="Username"
              value={username}
              onChangeText={(value) => { setUsername(value); clearFieldError('username'); }}
              onBlur={() => validateFieldOnBlur('username')}
              placeholder="aanya.somewhere"
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="username"
              icon="at-sign"
              error={field('username', undefined)}
            />
          </>
        ) : null}

        <ClayInput
          label="Email address"
          value={email}
          onChangeText={(value) => { setEmail(value); clearFieldError('email'); }}
          onBlur={() => validateFieldOnBlur('email')}
          placeholder="you@example.com"
          autoCapitalize="none"
          keyboardType="email-address"
          autoComplete="email"
          icon="mail"
          error={field('email', undefined)}
        />
        <PasswordInput
          label="Password"
          value={password}
          onChangeText={(value) => { setPassword(value); clearFieldError('password'); }}
          onBlur={() => validateFieldOnBlur('password')}
          placeholder={mode === 'signUp' ? 'At least 8 characters' : 'Your password'}
          autoComplete={mode === 'signUp' ? 'new-password' : 'current-password'}
          error={field('password', undefined)}
        />
        {mode === 'signUp' ? (
          <>
            <PasswordInput
              label="Confirm password"
              value={confirmPassword}
              onChangeText={(value) => { setConfirmPassword(value); clearFieldError('confirmPassword'); }}
              onBlur={() => validateFieldOnBlur('confirmPassword')}
              placeholder="Type it again"
              autoComplete="new-password"
              error={field('confirmPassword', undefined)}
            />
            <ClayInput
              label="Date of birth"
              value={birthDate}
              onChangeText={(value) => { setBirthDate(value); clearFieldError('birthDate'); }}
              onBlur={() => validateFieldOnBlur('birthDate')}
              placeholder="YYYY-MM-DD"
              keyboardType="numbers-and-punctuation"
              autoComplete="birthdate-full"
              icon="calendar"
              error={field('birthDate', undefined)}
            />
            <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 7, paddingHorizontal: 2 }}>
              <Feather name="shield" size={14} color={colors.success} style={{ marginTop: 3 }} />
              <Text style={[type.small, { color: colors.muted, flex: 1 }]}>
                Your birthday stays private. It helps us apply age-appropriate privacy and safety controls.
              </Text>
            </View>
            {teenAccount ? (
              <Notice text="Teen accounts start private, have sensitive content turned off, and need a parent or guardian to approve them before activation." />
            ) : null}
          </>
        ) : null}
      </View>

      {mode === 'signIn' ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 12, flexWrap: 'nowrap', gap: 4 }}>
          <Checkbox checked={remember} onToggle={() => setRemember((value) => !value)} label="Keep me signed in" />
          <Pressable
            onPress={() => { setView('forgot'); setError(null); setSuccess(null); }}
            onFocus={(event) => setFocusedControl(isKeyboardFocus(event) ? 'forgot' : null)}
            onBlur={() => setFocusedControl((current) => (current === 'forgot' ? null : current))}
            accessibilityRole="link"
            style={({ pressed }) => ({
              minHeight: 44,
              justifyContent: 'center',
              borderRadius: radii.control,
              backgroundColor: pressed ? colors.backgroundAlt : 'transparent',
              ...(Platform.OS === 'web' && focusedControl === 'forgot'
                ? { outlineStyle: 'solid' as const, outlineWidth: 2, outlineColor: colors.focus, outlineOffset: 2 }
                : {}),
            })}
          >
            <Text style={[type.smallMedium, { color: colors.accent }]}>Forgot password?</Text>
          </Pressable>
        </View>
      ) : null}

      {error ? <View style={{ marginTop: 12 }}><Notice text={error} tone="error" /></View> : null}
      {success ? <View style={{ marginTop: 12 }}><Notice text={success} tone="success" /></View> : null}

      <View style={{ marginTop: 18 }}>
        <ClayButton
          label={mode === 'signUp' ? 'Create account' : 'Log in'}
          size="lg"
          full
          loading={busy}
          onPress={() => void authenticate()}
        />
      </View>

      {__DEV__ && !isNeonConfigured && mode === 'signIn' && !demoHintDismissed ? (
        <View style={{ marginTop: 14 }}>
          <Notice
            text={`Preview mode. Demo login is prefilled: ${DEMO_EMAIL} / ${DEMO_PASSWORD}`}
            action={
              <Pressable onPress={() => setDemoHintDismissed(true)} accessibilityLabel="Dismiss demo hint" hitSlop={10}>
                <Feather name="x" size={14} color={colors.inkSoft} />
              </Pressable>
            }
          />
        </View>
      ) : null}

      <Text style={[type.caption, { color: colors.muted, textAlign: 'center', marginTop: 14 }]}>
        By continuing, you agree to our{' '}
        <Text onPress={() => setLegal('terms')} style={{ color: colors.accent, textDecorationLine: 'underline' }}>Terms of Service</Text>
        {' '}and{' '}
        <Text onPress={() => setLegal('privacy')} style={{ color: colors.accent, textDecorationLine: 'underline' }}>Privacy Policy</Text>.
      </Text>

      <Pressable
        onPress={() => router.push('/guardian-consent')}
        accessibilityRole="link"
        style={({ hovered, pressed }) => ({
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 7,
          marginTop: 8,
          minHeight: 44,
          borderRadius: radii.control,
          backgroundColor: hovered || pressed ? colors.backgroundAlt : 'transparent',
        })}
      >
        <Feather name="shield" size={14} color={colors.inkSoft} />
        <Text style={[type.smallMedium, { color: colors.inkSoft }]}>Parent or guardian? Review a request</Text>
      </Pressable>
    </>
  );

  const forgot = (
    <>
      <Pressable
        onPress={() => { setView('form'); setError(null); setSuccess(null); }}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 18, minHeight: 44 }}
        accessibilityRole="button"
        accessibilityLabel="Back to log in"
      >
        <Feather name="arrow-left" size={16} color={colors.muted} />
        <Text style={[type.smallMedium, { color: colors.muted }]}>Back to log in</Text>
      </Pressable>
      <Text style={[type.tiny, { color: colors.accent, marginBottom: 6 }]}>Password help</Text>
      <SemanticHeading style={[type.h1, { color: colors.ink }]}>Reset your password.</SemanticHeading>
      <Text style={[type.body, { color: colors.muted, marginTop: 8, marginBottom: 18 }]}>
        Enter the email on your account and we will send a secure link to choose a new password.
      </Text>
      <ClayInput
        label="Email address"
        value={email}
        onChangeText={(value) => { setEmail(value); clearFieldError('email'); }}
        placeholder="you@example.com"
        autoCapitalize="none"
        keyboardType="email-address"
        autoComplete="email"
        icon="mail"
        error={fieldErrors.email ?? null}
      />
      {error ? <View style={{ marginTop: 12 }}><Notice text={error} tone="error" /></View> : null}
      {success ? <View style={{ marginTop: 12 }}><Notice text={success} tone="success" /></View> : null}
      <View style={{ marginTop: 18 }}>
        <ClayButton label="Send reset link" size="lg" full iconRight="send" loading={busy} onPress={() => void sendReset()} />
      </View>
      <Text style={[type.caption, { color: colors.muted, textAlign: 'center', marginTop: 12 }]}>
        For your safety, we do not reveal whether an email is registered.
      </Text>
    </>
  );

  const verify = (
    <View style={{ alignItems: 'center', paddingVertical: 4 }}>
      <View style={{ width: 76, height: 76, borderRadius: 26, backgroundColor: colors.mintSoft, alignItems: 'center', justifyContent: 'center', marginBottom: 16, borderWidth: 1, borderColor: colors.mint }}>
        <Feather name="mail" size={30} color={colors.success} />
      </View>
      <Text style={[type.tiny, { color: colors.accent, marginBottom: 6 }]}>One small step</Text>
      <SemanticHeading style={[type.h1, { color: colors.ink, textAlign: 'center' }]}>Check your inbox.</SemanticHeading>
      <Text style={[type.body, { color: colors.muted, textAlign: 'center', marginTop: 8, marginBottom: 16 }]}>
        We sent a verification link to {email.trim() || 'your email'}. Confirm it, then come back and log in.
      </Text>
      {error ? <View style={{ alignSelf: 'stretch', marginBottom: 12 }}><Notice text={error} tone="error" /></View> : null}
      {success ? <View style={{ alignSelf: 'stretch', marginBottom: 12 }}><Notice text={success} tone="success" /></View> : null}
      <ClayButton label="Resend verification email" variant="secondary" full loading={busy} onPress={() => void resendVerification()} />
      <View style={{ height: 8 }} />
      <ClayButton label="Back to log in" variant="ghost" full onPress={() => { setView('form'); setMode('signIn'); setError(null); setSuccess(null); }} />
    </View>
  );

  const brandPanel = (
    <View
      style={{
        flex: 1,
        backgroundColor: colors.accentSoft,
        padding: 48,
        justifyContent: 'space-between',
        overflow: 'hidden',
        minHeight: 720,
      }}
    >
      <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        <LinearGradient
          colors={['rgba(255,255,255,0.5)', 'rgba(255,255,255,0)']}
          style={{ position: 'absolute', width: 520, height: 520, borderRadius: 260, top: -180, right: -140 }}
        />
        <View style={{ position: 'absolute', width: 260, height: 260, borderRadius: 130, backgroundColor: colors.secondaryAccentSoft, opacity: 0.75, bottom: -60, left: -70 }} />
        <View style={{ position: 'absolute', width: 150, height: 150, borderRadius: 75, backgroundColor: colors.surface, opacity: 0.55, top: 180, right: 30 }} />
      </View>

      <Pressable onPress={() => router.replace('/')} accessibilityLabel="Back to TachiReel home" style={{ flexDirection: 'row', alignItems: 'center', gap: 10, alignSelf: 'flex-start', minHeight: 44 }}>
        <TachiReelMark size={38} />
        <TachiReelWordmark size={26} />
      </Pressable>

      <View style={{ alignItems: 'center', paddingVertical: 24 }}>
        <ClayHeart size={292} />
        <SemanticHeading level={2} style={[type.displaySm, { color: colors.ink, textAlign: 'center', marginTop: 18, maxWidth: 360 }]}>
          A softer place to be online.
        </SemanticHeading>
        <Text style={[type.body, { color: colors.inkSoft, textAlign: 'center', marginTop: 10, maxWidth: 350 }]}>
          Capture the little things, share them with your circle, and keep the noise out.
        </Text>
      </View>

      <View style={{ flexDirection: 'row', gap: 10, justifyContent: 'center', flexWrap: 'wrap' }}>
        {VALUES.map((item) => (
          <View
            key={item.label}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 7,
              backgroundColor: colors.surface,
              borderRadius: radii.pill,
              borderWidth: 1,
              borderColor: colors.highlight,
              paddingHorizontal: 12,
              paddingVertical: 9,
            }}
          >
            <Feather name={item.icon} size={14} color={colors.accent} />
            <Text style={[type.small, { color: colors.inkSoft }]}>{item.label}</Text>
          </View>
        ))}
      </View>
    </View>
  );

  const brandNote = (
    <View style={{ marginTop: 28, alignItems: 'center', gap: 12 }}>
      <Text style={[type.displaySm, { color: colors.ink, textAlign: 'center', maxWidth: 380 }]}>A softer place to be online.</Text>
      <Text style={[type.body, { color: colors.muted, textAlign: 'center', maxWidth: 360 }]}>
        Capture the little things, share them with your circle, and keep the noise out.
      </Text>
      <View style={{ flexDirection: 'row', gap: 8, justifyContent: 'center', flexWrap: 'wrap' }}>
        {VALUES.map((item) => (
          <View key={item.label} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: colors.surface, borderRadius: radii.pill, borderWidth: 1, borderColor: colors.line, paddingHorizontal: 11, paddingVertical: 8 }}>
            <Feather name={item.icon} size={13} color={colors.accent} />
            <Text style={[type.small, { color: colors.inkSoft }]}>{item.label}</Text>
          </View>
        ))}
      </View>
    </View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={{ flexGrow: 1 }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          <View style={{ flex: 1, flexDirection: wide ? 'row' : 'column', width: '100%', maxWidth: 1440, alignSelf: 'center' }}>
            {wide ? brandPanel : null}

            <View style={{ flex: 1, paddingHorizontal: wide ? 48 : gutter, paddingVertical: wide ? 32 : 16, justifyContent: 'center' }}>
              <View style={{ width: '100%', maxWidth: wide ? 460 : 520, alignSelf: 'center' }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: wide ? 24 : 20 }}>
                  {!wide ? (
                    <Pressable onPress={() => router.replace('/')} accessibilityLabel="Back to TachiReel home" style={{ flexDirection: 'row', alignItems: 'center', gap: 9, minHeight: 44 }}>
                      <TachiReelMark size={34} />
                      <TachiReelWordmark size={22} />
                    </Pressable>
                  ) : (
                    <View />
                  )}
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <IconButton icon={resolved === 'dark' ? 'sun' : 'moon'} label="Toggle theme" variant="ghost" size={44} onPress={toggleTheme} />
                    <IconButton icon="x" label="Back to landing page" variant="ghost" size={44} onPress={() => router.replace('/')} />
                  </View>
                </View>

                <ClayCard style={{ padding: wide ? 32 : width < 400 ? 18 : 22 }} radius={28} elevated="lifted">
                  {view === 'form' ? form : view === 'forgot' ? forgot : verify}
                </ClayCard>

                {isNeonConfigured ? (
                  <Text style={[type.caption, { color: colors.muted, textAlign: 'center', marginTop: 12 }]}>
                    Protected by Neon Auth · Your data stays yours.
                  </Text>
                ) : null}

                {!wide ? brandNote : null}
              </View>
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>

      <Dialog
        visible={legal !== null}
        title={legal === 'terms' ? 'Terms of Service' : 'Privacy and age safety'}
        message={
          legal === 'terms'
            ? 'Use TachiReel kindly. Do not harass, impersonate, or post content that harms others. You are responsible for the media you upload, and we may remove content that breaks these rules.'
            : 'Your date of birth is used only to apply age-appropriate privacy and safety controls, and is protected from client-side edits. Teen accounts start private, keep sensitive content off, and need verified guardian consent before activation.'
        }
        confirmLabel="Got it"
        cancelLabel="Close"
        onConfirm={() => setLegal(null)}
        onCancel={() => setLegal(null)}
      />
    </View>
  );
}

export function generateMetadata() {
  return privatePageMetadata({
    title: "Sign in or create an account",
    description: "Sign in to TachiReel or create your corner for photos, short videos and quiet conversations.",
    path: "/auth",
  });
}
