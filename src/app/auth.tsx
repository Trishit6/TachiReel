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
import { ClayHeart } from '../components/ClayIllustration';
import { TachiReelMark, TachiReelWordmark } from '../components/Brand';
import { SemanticHeading } from '../components/SemanticHeading';
import { Checkbox, ClayButton, ClayCard, ClayInput, Dialog, IconButton, Notice, PasswordInput } from '../components/ui';
import { useSignIn, useSignUp } from '@clerk/expo/legacy';
import { api, backend , isTeen as checkIsTeen } from '../lib/convex';

import { isKeyboardFocus } from '../lib/a11y';
import { writePreference } from '../lib/storage';
import { useTheme } from '../theme/theme';

type Mode = 'signIn' | 'signUp';
type Step = 'form' | 'forgot' | 'code';
type Field = 'fullName' | 'email' | 'username' | 'password' | 'confirmPassword' | 'birthDate' | 'code';

const USERNAME_PATTERN = /^[A-Za-z0-9._]{3,30}$/;

const VALUES = [
  { icon: 'lock' as const, label: 'Private by default' },
  { icon: 'heart' as const, label: 'Kind by design' },
  { icon: 'users' as const, label: 'Small circles' },
];


export default function AuthScreen() {
  const { colors, type, radii, resolved, toggleTheme } = useTheme();
  const { width } = useWindowDimensions();
  const wide = width >= 1024;
  const gutter = width < 400 ? 16 : 20;
  const params = useLocalSearchParams<{ mode?: string }>();

  const [mode, setMode] = useState<Mode>(params.mode === 'signup' ? 'signUp' : 'signIn');
  const [step, setStep] = useState<Step>('form');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [codePurpose, setCodePurpose] = useState<'signup' | 'reset'>('signup');

  const [confirmPassword, setConfirmPassword] = useState('');
  const [birthDate, setBirthDate] = useState('');
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [legal, setLegal] = useState<'terms' | 'privacy' | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<Field, string>>>({});
  const [focusedControl, setFocusedControl] = useState<string | null>(null);
  const { isLoaded: signInLoaded, signIn, setActive: setSignInActive } = useSignIn();
  const { isLoaded: signUpLoaded, signUp, setActive: setSignUpActive } = useSignUp();

  const teenAccount = birthDate.length === 10 && checkIsTeen(birthDate);

  const clerkMessage = (error: unknown): string => {
    const e = error as { errors?: { longMessage?: string; message?: string }[] } | undefined;
    return e?.errors?.[0]?.longMessage || e?.errors?.[0]?.message || (error instanceof Error ? error.message : 'Something went wrong.');
  };

  const validateField = (field: Field): string | null => {
    switch (field) {
      case 'fullName':
        return fullName.trim().length >= 2 ? null : 'Add your full name so people know who they are following.';
      case 'email':
        return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ? null : 'Enter a valid email address.';
      case 'username':
        return USERNAME_PATTERN.test(username.trim())
          ? null
          : 'Usernames are 3–30 characters using letters, numbers, dots or underscores.';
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


  const switchMode = (next: Mode) => {
    setMode(next);
    setStep('form');
    setError(null);
    setSuccess(null);
    setFieldErrors({});
  };

  const finishSignIn = async () => {
    if (!backend) throw new Error('The Convex deployment is not configured.');
    const profile = (await backend.query(api.users.me, {})) as { account_status?: string } | null;
    if (profile?.account_status === 'pending_guardian') router.replace('/guardian-pending');
    else if (profile?.account_status === 'active') router.replace('/(tabs)/home');
    else if (profile?.account_status === 'deactivated' || profile?.account_status === 'banned') {
      router.replace('/(tabs)/settings');
    } else throw new Error('Your account is not active. Contact support for help.');
  };

  const authenticate = async () => {
    setError(null);
    setSuccess(null);

    const fields: Field[] = mode === 'signUp'
      ? ['fullName', 'email', 'username', 'password', 'confirmPassword', 'birthDate']
      : ['email', 'password'];
    const next: Partial<Record<Field, string>> = {};
    for (const field of fields) {
      const message = validateField(field);
      if (message) next[field] = message;
    }
    setFieldErrors(next);
    if (Object.keys(next).length > 0) return;

    if (!backend) {
      setError('The Convex deployment is not configured. Set EXPO_PUBLIC_CONVEX_URL in .env.');
      return;
    }
    if (!signInLoaded || !signUpLoaded) {
      setError('Authentication is still loading. Try again in a moment.');
      return;
    }
    if (!signIn || !signUp || !setSignInActive || !setSignUpActive) return;

    setBusy(true);
    try {
      await writePreference('tachireel.remember', remember ? '1' : '0');

      if (mode === 'signUp') {
        await signUp.create({
          emailAddress: email.trim(),
          password,
          firstName: fullName.trim().split(/\s+/)[0],
          lastName: fullName.trim().split(/\s+/).slice(1).join(' ') || undefined,
          username: username.trim() || undefined,
        });
        if (signUp.status === 'complete' && signUp.createdSessionId) {
          await setSignUpActive({ session: signUp.createdSessionId });
          await backend.mutation(api.users.completeProfile, {
            username: username.trim().toLowerCase(),
            display_name: fullName.trim(),
            date_of_birth: birthDate,
          });
          await finishSignIn();
          return;
        }
        await signUp.prepareEmailAddressVerification({ strategy: 'email_code' });
        setCode('');
        setCodePurpose('signup');
        setStep('code');
        setSuccess('We sent a verification code to your email. Enter it below.');
        return;
      }

      await signIn.create({ identifier: email.trim(), password });
      if (signIn.status === 'complete' && signIn.createdSessionId) {
        await setSignInActive({ session: signIn.createdSessionId });
        await finishSignIn();
        return;
      }
      throw new Error('That email and password did not match.');
    } catch (authError) {
      setError(clerkMessage(authError));
    } finally {
      setBusy(false);
    }
  };

  const sendReset = async () => {
    setError(null);
    setSuccess(null);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError('Enter your email address first.');
      return;
    }
    if (!signInLoaded) {
      setError('Authentication is still loading. Try again in a moment.');
      return;
    }
    if (!signIn || !setSignInActive) return;
    setBusy(true);
    try {
      await signIn.create({ strategy: 'reset_password_email_code', identifier: email.trim() });
      setCode('');
      setCodePurpose('reset');
      setStep('code');
      setSuccess('We sent a reset code to your email. Enter it with your new password.');
    } catch (authError) {
      setError(clerkMessage(authError));
    } finally {
      setBusy(false);
    }
  };

  const verifyCode = async () => {
    setError(null);
    setSuccess(null);
    if (!signIn || !signUp || !setSignInActive || !setSignUpActive) return;
    if (!code.trim()) {
      setError('Enter the code we sent you.');
      return;
    }
    setBusy(true);
    try {
      if (codePurpose === 'signup') {
        const result = await signUp.attemptEmailAddressVerification({ code: code.trim() });
        if (result.status === 'complete' && result.createdSessionId) {
          await setSignUpActive({ session: result.createdSessionId });
          await backend!.mutation(api.users.completeProfile, {
            username: username.trim().toLowerCase(),
            display_name: fullName.trim(),
            date_of_birth: birthDate,
          });
          await finishSignIn();
          return;
        }
        throw new Error('Verification did not complete. Try again.');
      }
      if (!password) {
        setError('Enter your new password.');
        return;
      }
      const result = await signIn.attemptFirstFactor({
        strategy: 'reset_password_email_code',
        code: code.trim(),
        password,
      });
      if (result.status === 'complete' && result.createdSessionId) {
        await setSignInActive({ session: result.createdSessionId });
        await finishSignIn();
        return;
      }
      throw new Error('Reset did not complete. Try again.');
    } catch (authError) {
      setError(clerkMessage(authError));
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
              label="Email"
              value={email}
              onChangeText={(value) => { setEmail(value); clearFieldError('email'); }}
              onBlur={() => validateFieldOnBlur('email')}
              placeholder="you@example.com"
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="email"
              keyboardType="email-address"
              icon="mail"
              error={field('email', undefined)}
            />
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

        {mode === 'signIn' ? (
          <>
            <ClayInput
              label="Email"
              value={email}
              onChangeText={(value) => { setEmail(value); clearFieldError('email'); }}
              onBlur={() => validateFieldOnBlur('email')}
              placeholder="you@example.com"
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="email"
              keyboardType="email-address"
              icon="mail"
              error={field('email', undefined)}
            />
          </>
        ) : null}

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
            onPress={() => { setStep('forgot'); setError(null); setSuccess(null); }}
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
        onPress={() => { setStep('form'); setError(null); setSuccess(null); }}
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
        Enter the email on your account. We will send a one-time code you can use to choose a new password.
      </Text>
      <ClayInput
        label="Email"
        value={email}
        onChangeText={setEmail}
        placeholder="you@example.com"
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="email"
        keyboardType="email-address"
        icon="mail"
      />
      {error ? <View style={{ marginTop: 12 }}><Notice text={error} tone="error" /></View> : null}
      {success ? <View style={{ marginTop: 12 }}><Notice text={success} tone="success" /></View> : null}
      <View style={{ marginTop: 18 }}>
        <ClayButton label="Send reset code" size="lg" full iconRight="arrow-right" loading={busy} onPress={() => void sendReset()} />
      </View>
      <Text style={[type.caption, { color: colors.muted, textAlign: 'center', marginTop: 12 }]}>
        TachiReel never stores a plaintext password.
      </Text>
    </>
  );

  const codeView = (
    <>
      <Pressable
        onPress={() => { setStep('form'); setError(null); setSuccess(null); }}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 18, minHeight: 44 }}
        accessibilityRole="button"
        accessibilityLabel="Back to log in"
      >
        <Feather name="arrow-left" size={16} color={colors.muted} />
        <Text style={[type.smallMedium, { color: colors.muted }]}>Back to log in</Text>
      </Pressable>
      <Text style={[type.tiny, { color: colors.accent, marginBottom: 6 }]}>
        {codePurpose === 'signup' ? 'One last step' : 'Password help'}
      </Text>
      <SemanticHeading style={[type.h1, { color: colors.ink }]}>
        {codePurpose === 'signup' ? 'Verify your email.' : 'Choose a new password.'}
      </SemanticHeading>
      <Text style={[type.body, { color: colors.muted, marginTop: 8, marginBottom: 18 }]}>
        {codePurpose === 'signup'
          ? 'Enter the code we sent to your email to finish creating your account.'
          : 'Enter the code we sent you, then choose a new password.'}
      </Text>
      <View style={{ gap: 14 }}>
        <ClayInput
          label="Code"
          value={code}
          onChangeText={(value) => { setCode(value); clearFieldError('code'); }}
          placeholder="123456"
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="number-pad"
          icon="key"
          error={field('code', undefined)}
        />
        {codePurpose === 'reset' ? (
          <PasswordInput
            label="New password"
            value={password}
            onChangeText={(value) => { setPassword(value); clearFieldError('password'); }}
            onBlur={() => validateFieldOnBlur('password')}
            placeholder="At least 8 characters"
            autoComplete="new-password"
            error={field('password', undefined)}
          />
        ) : null}
      </View>
      {error ? <View style={{ marginTop: 12 }}><Notice text={error} tone="error" /></View> : null}
      {success ? <View style={{ marginTop: 12 }}><Notice text={success} tone="success" /></View> : null}
      <View style={{ marginTop: 18 }}>
        <ClayButton
          label={codePurpose === 'signup' ? 'Verify email' : 'Update password'}
          size="lg"
          full
          loading={busy}
          onPress={() => void verifyCode()}
        />
      </View>
    </>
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
                  {step === 'form' ? form : step === 'forgot' ? forgot : codeView}
                </ClayCard>

                <Text style={[type.caption, { color: colors.muted, textAlign: 'center', marginTop: 12 }]}>
                  Protected by Clerk · Your data stays yours.
                </Text>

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
