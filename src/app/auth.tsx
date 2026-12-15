import { privatePageMetadata } from '../lib/seo';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import Feather from '@expo/vector-icons/Feather';
import { LinearGradient } from 'expo-linear-gradient';
import { ClayHeart } from '../components/ClayIllustration';
import { TachiReelMark, TachiReelWordmark } from '../components/Brand';
import { SemanticHeading } from '../components/SemanticHeading';
import { Checkbox, ClayButton, ClayCard, ClayInput, Dialog, IconButton, Notice, PasswordInput, useToast } from '../components/ui';
import DateOfBirthField from '../components/DateOfBirthField';
import { clearSession, useAuthState, isTeen as checkIsTeen } from '../lib/backend';
import { checkUsername, createAccount, signInWithPassword } from '../lib/auth';
import { useSession } from '../lib/session';
import { generateUsernameSuggestions, isReservedUsername, isValidUsername, normalizeUsername, usernameProblem } from '../lib/username';
import { getPasswordStrength, isValidDateOfBirth } from '../lib/signup-validation';

import { isKeyboardFocus } from '../lib/a11y';
import { writePreference } from '../lib/storage';
import { useTheme } from '../theme/theme';

type Mode = 'signIn' | 'signUp';
type Step = 'form' | 'forgot' | 'code';
type Field = 'fullName' | 'email' | 'username' | 'password' | 'confirmPassword' | 'birthDate' | 'code';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const VALUES = [
  { icon: 'lock' as const, label: 'Private by default' },
  { icon: 'heart' as const, label: 'Kind by design' },
  { icon: 'users' as const, label: 'Small circles' },
];


export default function AuthScreen() {
  const { colors, type, radii, resolved, toggleTheme } = useTheme();
  const { width } = useWindowDimensions();
  const wide = width >= 1024;
  const isMobile = width < 768;
  const gutter = isMobile ? 12 : width < 1024 ? 16 : 20;
  const params = useLocalSearchParams<{ mode?: string; next?: string }>();
  const nextPath =
    typeof params.next === 'string' && params.next.startsWith('/') && !params.next.startsWith('//')
      ? (params.next as Href)
      : null;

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
  const [suggestionSeed, setSuggestionSeed] = useState(0);
  const [pendingProfile, setPendingProfile] = useState(false);
  const [debouncedUsername, setDebouncedUsername] = useState('');
  const busyRef = useRef(false);
  const toast = useToast();
  const { ready, token } = useAuthState();
  const { profile: sessionProfile, profileError, refresh: refreshSession } = useSession();
  const isAuthenticated = Boolean(token);
  const authLoading = !ready;

  // Manual accounts are created complete, so there is no half-registered state
  // to recover from; the flag stays for the UI copy below.
  const needsProfile = pendingProfile;
  const signUpView = mode === 'signUp' || needsProfile;

  const teenAccount = birthDate.length === 10 && checkIsTeen(birthDate);
  const normalizedUsername = normalizeUsername(username);
  const suggestions = useMemo(
    () => generateUsernameSuggestions(fullName, suggestionSeed),
    [fullName, suggestionSeed],
  );

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedUsername(normalizedUsername), 300);
    return () => clearTimeout(timer);
  }, [normalizedUsername]);

  const [availabilityResult, setAvailabilityResult] = useState<{
    username: string;
    result: { available: boolean; reason?: string };
  } | null>(null);
  const availability =
    availabilityResult?.username === debouncedUsername ? availabilityResult.result : undefined;

  useEffect(() => {
    if (!signUpView || !isValidUsername(debouncedUsername)) return;
    let active = true;
    void checkUsername(debouncedUsername)
      .then((result) => {
        if (active) setAvailabilityResult({ username: debouncedUsername, result });
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [signUpView, debouncedUsername]);

  const availabilityMessage = (() => {
    if (normalizedUsername && isReservedUsername(normalizedUsername)) return 'That username is reserved.';
    const checking = normalizedUsername.length > 0 && debouncedUsername !== normalizedUsername;
    if (checking || (isValidUsername(normalizedUsername) && availability === undefined)) {
      return null;
    }
    if (availability?.available === true) return 'Available';
    if (availability?.reason === 'taken') return 'That username is already taken.';
    if (availability?.reason === 'reserved') return 'That username is reserved.';
    if (availability?.reason === 'invalid') return 'Usernames are 3–30 characters using letters, numbers, dots or underscores.';
    return null;
  })();

  const errorMessage = (error: unknown): string =>
    error instanceof Error && error.message ? error.message : 'Something went wrong. Please try again.';

  const goToAccount = (status: string | undefined) => {
    if (status === 'pending_guardian') router.replace('/guardian-pending');
    else if (status === 'deactivated' || status === 'banned' || status === 'suspended') router.replace('/(tabs)/settings');
    else router.replace(nextPath ?? '/(tabs)/home');
  };

  const validateField = (field: Field): string | null => {
    switch (field) {
      case 'fullName':
        return fullName.trim().length >= 2 ? null : 'Add your full name so people know who they are following.';
      case 'email':
        return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ? null : 'Enter a valid email address.';
      case 'username':
        return usernameProblem(username);
      case 'password':
        if (!password) return 'Enter your password to continue.';
        return (signUpView || (step === 'code' && codePurpose === 'reset')) && password.length < 8
          ? 'Use at least 8 characters for your password.'
          : null;
      case 'confirmPassword':
        return password === confirmPassword ? null : 'The two passwords do not match.';
      case 'birthDate':
        if (!isValidDateOfBirth(birthDate)) return 'Choose a valid date of birth that is not in the future.';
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

  const finishSignIn = async (status?: string) => {
    await refreshSession();
    goToAccount(status ?? sessionProfile?.account_status);
  };

  // A signed-in visitor never sees or uses the sign-up/sign-in form again.
  useEffect(() => {
    if (authLoading || !isAuthenticated || !sessionProfile) return;
    goToAccount(sessionProfile.account_status);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authLoading, isAuthenticated, sessionProfile?.account_status]);

  // A saved token the server cannot resolve must not hold this screen forever.
  useEffect(() => {
    if (authLoading || !isAuthenticated || sessionProfile || !profileError) return;
    const message = `${profileError} Sign in again, or check that the backend is running.`;
    void clearSession()
      .catch(() => undefined)
      .finally(() => setError(message));
  }, [authLoading, isAuthenticated, sessionProfile, profileError]);

  // While the stored session loads, or while a signed-in visitor is being sent
  // to their dashboard, show a calm loading state instead of the form.
  if (authLoading || (isAuthenticated && !profileError)) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 14, backgroundColor: colors.background }}>
        <TachiReelMark size={52} />
        <ActivityIndicator color={colors.accent} />
        <Text style={[type.small, { color: colors.muted }]}>
          {isAuthenticated ? 'Taking you to your dashboard…' : 'Loading your session…'}
        </Text>
      </View>
    );
  }

  const authenticate = async () => {
    if (busyRef.current) return;
    setError(null);
    setSuccess(null);

    const fields: Field[] = signUpView
      ? needsProfile
        ? ['fullName', 'username', 'birthDate']
        : ['fullName', 'email', 'username', 'password', 'confirmPassword', 'birthDate']
      : ['email', 'password'];
    const next: Partial<Record<Field, string>> = {};
    for (const field of fields) {
      const message = validateField(field);
      if (message) next[field] = message;
    }
    setFieldErrors(next);
    if (Object.keys(next).length > 0) return;

    // Never trust the client-side check alone, but avoid creating an account
    // with a username the user can already see is taken.
    if (signUpView && availability && debouncedUsername === normalizedUsername && availability.available === false) {
      setFieldErrors({ username: availabilityMessage ?? 'Choose another username.' });
      return;
    }

    busyRef.current = true;
    setBusy(true);
    try {
      await writePreference('tachireel.remember', remember ? '1' : '0');

      if (signUpView) {
        const user = await createAccount({
          email: email.trim(),
          password,
          username: normalizedUsername,
          displayName: fullName.trim(),
          dateOfBirth: birthDate,
        });
        setPendingProfile(false);
        toast.show('Welcome to TachiReel!', 'success');
        await finishSignIn(user.account_status);
        return;
      }

      await signInWithPassword(email.trim(), password);
      toast.show("You're signed in!", 'success');
      await finishSignIn();
      return;
    } catch (authError) {
      setError(errorMessage(authError));
    } finally {
      setBusy(false);
      busyRef.current = false;
    }
  };

  const sendReset = async () => {
    setError(null);
    setSuccess(null);
    if (!EMAIL_PATTERN.test(email.trim())) {
      setError('Enter your email address first.');
      return;
    }
    setSuccess(
      'Password resets by email are not available yet. Log in with your current password, or ask support for help.',
    );
  };

  const verifyCode = async () => {
    setError('No code is needed. Log in with your email and password.');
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
          {needsProfile ? 'One last step' : signUpView ? 'A fresh start' : 'Good to see you'}
        </Text>
        <SemanticHeading style={[type.h1, { color: colors.ink }]}>
          {needsProfile ? 'Finish setting up.' : signUpView ? 'Create your account.' : 'Welcome back.'}
        </SemanticHeading>
      </View>

      {!needsProfile ? (
        <View accessibilityRole="tablist" style={{ flexDirection: 'row', backgroundColor: colors.backgroundAlt, borderRadius: radii.input, padding: 4, marginBottom: 20, gap: 4 }}>
          {modeTab('signIn', 'Log in')}
          {modeTab('signUp', 'Create account')}
        </View>
      ) : null}

      <View style={{ gap: 14, minHeight: wide ? 200 : 0 }}>
        {signUpView ? (
          <>
            {!needsProfile ? (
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
            ) : null}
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

            {normalizedUsername.length > 0 ? (
              <View
                accessibilityLiveRegion="polite"
                style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 2, marginTop: -4 }}
              >
                {availability === undefined && debouncedUsername === normalizedUsername ? (
                  <>
                    <ActivityIndicator size="small" color={colors.muted} />
                    <Text style={[type.small, { color: colors.muted }]}>Checking availability…</Text>
                  </>
                ) : availability?.available ? (
                  <>
                    <Feather name="check-circle" size={14} color={colors.success} />
                    <Text style={[type.small, { color: colors.success }]}>@{normalizedUsername} is available</Text>
                  </>
                ) : availabilityMessage ? (
                  <>
                    <Feather name="alert-circle" size={14} color={colors.danger} />
                    <Text style={[type.small, { color: colors.danger, flex: 1 }]}>{availabilityMessage}</Text>
                  </>
                ) : null}
              </View>
            ) : null}

            {suggestions.length > 0 ? (
              <View style={{ gap: 8, padding: 12, borderRadius: radii.input, backgroundColor: colors.backgroundAlt, borderWidth: 1, borderColor: colors.line }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <View style={{ flex: 1 }}>
                    <Text style={[type.smallMedium, { color: colors.ink }]}>Choose your username</Text>
                    <Text style={[type.caption, { color: colors.muted, marginTop: 2 }]}>Generated from your name. Tap one or type your own.</Text>
                  </View>
                  <Pressable
                    onPress={() => setSuggestionSeed((value) => value + 1)}
                    accessibilityRole="button"
                    accessibilityLabel="Generate new username suggestions"
                    hitSlop={8}
                    style={({ pressed }) => ({
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 5,
                      paddingHorizontal: 9,
                      minHeight: 36,
                      borderRadius: radii.control,
                      backgroundColor: pressed ? colors.surface : 'transparent',
                    })}
                  >
                    <Feather name="refresh-cw" size={13} color={colors.accent} />
                    <Text style={[type.smallMedium, { color: colors.accent }]}>Refresh</Text>
                  </Pressable>
                </View>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 7 }}>
                  {suggestions.map((suggestion) => {
                    const selected = normalizedUsername === suggestion;
                    return (
                      <Pressable
                        key={suggestion}
                        onPress={() => { setUsername(suggestion); clearFieldError('username'); }}
                        accessibilityRole="button"
                        accessibilityState={{ selected }}
                        accessibilityLabel={`Use username ${suggestion}`}
                        style={({ pressed, hovered }) => ({
                          minHeight: 36,
                          justifyContent: 'center',
                          paddingHorizontal: 11,
                          borderRadius: radii.pill,
                          borderWidth: 1,
                          borderColor: selected ? colors.accent : colors.line,
                          backgroundColor: selected ? colors.accentSoft : hovered || pressed ? colors.surface : colors.surfaceRaised,
                        })}
                      >
                        <Text style={[type.smallMedium, { color: selected ? colors.accent : colors.inkSoft }]}>@{suggestion}</Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            ) : (
              <Text style={[type.caption, { color: colors.muted, paddingHorizontal: 2 }]}>
                Add your full name to get username suggestions.
              </Text>
            )}
          </>
        ) : null}

        {!signUpView ? (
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

        {!needsProfile ? (
          <PasswordInput
            label="Password"
            value={password}
            onChangeText={(value) => { setPassword(value); clearFieldError('password'); }}
            onBlur={() => validateFieldOnBlur('password')}
            placeholder={signUpView ? 'At least 8 characters' : 'Your password'}
            autoComplete={signUpView ? 'new-password' : 'current-password'}
            error={field('password', undefined)}
          />
        ) : null}
        {signUpView && !needsProfile ? <PasswordStrengthMeter password={password} /> : null}
        {signUpView ? (
          <>
            {!needsProfile ? (
              <PasswordInput
                label="Confirm password"
                value={confirmPassword}
                onChangeText={(value) => { setConfirmPassword(value); clearFieldError('confirmPassword'); }}
                onBlur={() => validateFieldOnBlur('confirmPassword')}
                placeholder="Type it again"
                autoComplete="new-password"
                error={field('confirmPassword', undefined)}
              />
            ) : null}
            <DateOfBirthField
              value={birthDate}
              onChange={(value) => { setBirthDate(value); clearFieldError('birthDate'); }}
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

      {!signUpView ? (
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

            <View nativeID="clerk-captcha" />
      {error ? <View style={{ marginTop: 12 }}><Notice text={error} tone="error" /></View> : null}
      {success ? <View style={{ marginTop: 12 }}><Notice text={success} tone="success" /></View> : null}
      <View style={{ marginTop: 18 }}>
        <ClayButton label={needsProfile ? 'Finish setting up' : signUpView ? 'Create account' : 'Log in'} size="lg" full loading={busy} onPress={() => void authenticate()} />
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
          <>
            <PasswordInput
              label="New password"
              value={password}
              onChangeText={(value) => { setPassword(value); clearFieldError('password'); }}
              onBlur={() => validateFieldOnBlur('password')}
              placeholder="At least 8 characters"
              autoComplete="new-password"
              error={field('password', undefined)}
            />
            <PasswordStrengthMeter password={password} />
          </>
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
    <SafeAreaView edges={['top', 'bottom']} style={{ flex: 1, backgroundColor: colors.background }}>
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
                  Protected by TachiReel · Your data stays yours.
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
    </SafeAreaView>
  );
}

function PasswordStrengthMeter({ password }: { password: string }) {
  const { colors, type } = useTheme();
  const { score, label } = getPasswordStrength(password);
  const activeColor =
    score >= 4 ? colors.success : score >= 3 ? colors.accent : score >= 2 ? colors.muted : colors.danger;

  return (
    <View accessibilityLabel={`Password strength: ${label}`} style={{ gap: 6 }}>
      <View style={{ flexDirection: 'row', gap: 4 }}>
        {[1, 2, 3, 4].map((segment) => (
          <View
            key={segment}
            style={{
              flex: 1,
              height: 4,
              borderRadius: 2,
              backgroundColor: segment <= score ? activeColor : colors.line,
            }}
          />
        ))}
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', flexWrap: 'wrap', gap: 4 }}>
        <Text style={[type.caption, { color: colors.muted }]}>Use at least 8 characters.</Text>
        <Text style={[type.caption, { color: activeColor }]}>{label}</Text>
      </View>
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
