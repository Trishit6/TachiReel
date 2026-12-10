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
import Feather from '@expo/vector-icons/Feather';
import { LinearGradient } from 'expo-linear-gradient';
import { ClayHeart } from '../components/ClayIllustration';
import { TachiReelMark, TachiReelWordmark } from '../components/Brand';
import { SemanticHeading } from '../components/SemanticHeading';
import { Checkbox, ClayButton, ClayCard, ClayInput, Dialog, IconButton, Notice, PasswordInput, useToast } from '../components/ui';
import DateOfBirthField from '../components/DateOfBirthField';
import { useSignIn, useSignUp } from '@clerk/expo/legacy';
import { useAuth } from '@clerk/expo';
import { useConvexAuth, useQuery } from 'convex/react';
import { api, backend , isTeen as checkIsTeen } from '../lib/convex';
import { generateUsernameSuggestions, isReservedUsername, isValidUsername, normalizeUsername, usernameProblem } from '../lib/username';
import { getPasswordStrength, isValidDateOfBirth } from '../lib/signup-validation';

import { isKeyboardFocus } from '../lib/a11y';
import { writePreference } from '../lib/storage';
import { useTheme } from '../theme/theme';

type Mode = 'signIn' | 'signUp';
type Step = 'form' | 'forgot' | 'code';
type Field = 'fullName' | 'email' | 'username' | 'password' | 'confirmPassword' | 'birthDate' | 'code';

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
  const { isLoaded: signInLoaded, signIn, setActive: setSignInActive } = useSignIn();
  const { isLoaded: signUpLoaded, signUp, setActive: setSignUpActive } = useSignUp();
  const { isAuthenticated, isLoading: authLoading } = useConvexAuth();
  const { getToken } = useAuth();
  const me = useQuery(api.users.me, isAuthenticated ? {} : 'skip');

  // A signed-in Clerk account without a Convex profile is a half-finished
  // registration. Derive that state instead of setting it from an effect.
  const needsProfile = pendingProfile || (isAuthenticated && me === null && !busy);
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

  const availability = useQuery(
    api.users.usernameAvailable,
    signUpView && isValidUsername(debouncedUsername)
      ? { username: debouncedUsername }
      : 'skip',
  );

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

  const clerkMessage = (error: unknown): string => {
    const e = error as { errors?: { longMessage?: string; message?: string }[] } | undefined;
    const message =
      e?.errors?.[0]?.longMessage || e?.errors?.[0]?.message || (error instanceof Error ? error.message : 'Something went wrong.');
    // Raw Convex server errors are unreadable; name the cause instead.
    if (/UNAUTHENTICATED/i.test(message)) {
      return "Your sign-in had not finished reaching the server. Please try again — if it repeats, restart the app.";
    }
    return message;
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

  /**
   * `setActive` resolves before Clerk can mint the `convex` JWT and before the
   * Convex client has used it. `api.users.authCheck` throws UNAUTHENTICATED
   * until the deployment accepts the session (unlike `users.me`, which returns
   * null while signed out), so polling it is a real readiness check.
   */
  const waitForConvexAuth = async () => {
    if (!backend) throw new Error('The Convex deployment is not configured.');
    let lastError: unknown = null;
    for (let attempt = 0; attempt < 40; attempt += 1) {
      // Force a fresh Clerk token first: right after `setActive` the cached
      // one can be absent, and a token fetch failure means no template exists.
      try {
        const token = await getToken({ template: 'convex', skipCache: attempt % 5 === 0 });
        if (!token) throw new Error('Clerk did not return a Convex session token yet.');
      } catch (tokenError) {
        lastError = tokenError;
        const message = tokenError instanceof Error ? tokenError.message : '';
        // A bad/missing JWT template never fixes itself by waiting.
        if (/template|not enabled|unauthorized|forbidden/i.test(message) && attempt >= 2) {
          throw new Error(
            "Your sign-in is not connected to the app backend. The Clerk instance needs a JWT template named 'convex' for this app.",
          );
        }
        await new Promise((resolve) => setTimeout(resolve, 250));
        continue;
      }
      try {
        await backend.query(api.users.authCheck, {});
        return;
      } catch (error) {
        lastError = error;
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
    }
    const detail = lastError instanceof Error ? lastError.message : '';
    throw new Error(
      /UNAUTHENTICATED/i.test(detail)
        ? "We couldn't confirm your sign-in with the app backend. Make sure the Clerk instance has a JWT template named 'convex', then sign in again."
        : `Your session did not finish starting: ${detail || 'please try again.'}`,
    );
  };

  /** The Convex profile can lag the Clerk session by a tick; poll briefly. */
  const waitForProfile = async () => {
    if (!backend) throw new Error('The Convex deployment is not configured.');
    // Without this, an unauthenticated read returns null immediately and a
    // returning user would be treated as a half-finished registration.
    await waitForConvexAuth().catch(() => undefined);
    for (let attempt = 0; attempt < 12; attempt += 1) {
      try {
        const profile = await backend.query(api.users.me, {});
        if (profile) return profile as { account_status?: string };
      } catch {
        // Convex auth may not have propagated yet; retry below.
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    return null;
  };

  const finishSignIn = async (profileArg?: { account_status?: string }) => {
    const profile = profileArg ?? (await waitForProfile());
    if (!profile) {
      // Clerk is authenticated but the TachiReel profile is missing (a
      // half-finished registration). Keep the session and finish setup here.
      setPendingProfile(true);
      setMode('signUp');
      setStep('form');
      setSuccess('One more step: choose your username and date of birth to finish setting up your account.');
      return;
    }
    if (profile.account_status === 'pending_guardian') router.replace('/guardian-pending');
    else if (profile.account_status === 'active') router.replace(nextPath ?? '/(tabs)/home');
    else if (
      profile.account_status === 'deactivated' ||
      profile.account_status === 'banned' ||
      profile.account_status === 'suspended'
    ) {
      router.replace('/(tabs)/settings');
    } else throw new Error('Your account is not active. Contact support for help.');
  };

  // A signed-in visitor never sees or uses the sign-up/sign-in form again.
  useEffect(() => {
    if (authLoading || !isAuthenticated || me === undefined || !me) return;
    const status = (me as { account_status?: string }).account_status;
    if (status === 'pending_guardian') router.replace('/guardian-pending');
    else if (status === 'active') router.replace(nextPath ?? '/(tabs)/home');
    else if (status === 'deactivated' || status === 'banned' || status === 'suspended') {
      router.replace('/(tabs)/settings');
    }
  }, [authLoading, isAuthenticated, me, nextPath]);

  // While Clerk/Convex resolve (or while a signed-in visitor is being sent to
  // their dashboard) show a calm loading state instead of a form they must not
  // submit. `me === null` is the rare incomplete-profile recovery case below.
  if (authLoading || (isAuthenticated && me !== null)) {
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

  /** Save the selected username and safety fields to the Convex profile. */
  const saveProfile = async () => {
    if (!backend) throw new Error('The Convex deployment is not configured.');
    const payload = {
      username: normalizeUsername(username),
      display_name: fullName.trim(),
      date_of_birth: birthDate,
    };
    await waitForConvexAuth();
    try {
      return (await backend.mutation(api.users.completeProfile, payload)) as {
        account_status?: string;
      };
    } catch (error) {
      // Last-resort safety net: Convex can still reject a token Clerk just
      // minted (e.g. a rotating signing key). The handler throws before it
      // writes anything, so one more wait-and-retry is safe.
      const raw = `${(error as { message?: string })?.message ?? ''} ${(error as { data?: unknown })?.data ?? ''}`;
      if (!/UNAUTHENTICATED/i.test(raw)) throw error;
      await new Promise((resolve) => setTimeout(resolve, 750));
      await waitForConvexAuth();
      return (await backend.mutation(api.users.completeProfile, payload)) as {
        account_status?: string;
      };
    }
  };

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

    if (!backend) {
      setError('The Convex deployment is not configured. Set EXPO_PUBLIC_CONVEX_URL in .env.');
      return;
    }

    // Never trust the client-side check alone, but avoid creating an account
    // with a username the user can already see is taken.
    if (signUpView && availability && debouncedUsername === normalizedUsername && availability.available === false) {
      setFieldErrors({ username: availabilityMessage ?? 'Choose another username.' });
      return;
    }

    if (!needsProfile) {
      if (!signInLoaded || !signUpLoaded) {
        setError('Authentication is still loading. Try again in a moment.');
        return;
      }
      if (!signIn || !signUp || !setSignInActive || !setSignUpActive) return;
    }

    busyRef.current = true;
    setBusy(true);
    try {
      await writePreference('tachireel.remember', remember ? '1' : '0');

      if (signUpView) {
        // Retry path: Clerk already has the session but the profile failed to
        // save (for example a username conflict). Do not create a second
        // Clerk sign-up; just finish the profile.
        if (needsProfile) {
          const profile = await saveProfile();
          setPendingProfile(false);
          toast.show('Welcome to TachiReel!', 'success');
          await finishSignIn(profile);
          return;
        }

        if (!signUp) throw new Error('Authentication is still loading. Try again in a moment.');

        // Only send parameters this Clerk instance accepts. The username is
        // deliberately NOT sent to Clerk (it is not enabled there); it lives
        // in the Convex profile. Optional name attributes are only sent when
        // Clerk reports them as required.
        await signUp.create({ emailAddress: email.trim(), password });
        const missing = signUp.missingFields ?? [];
        const nameUpdate: { firstName?: string; lastName?: string } = {};
        if (missing.includes('first_name')) nameUpdate.firstName = fullName.trim().split(/\s+/)[0];
        if (missing.includes('last_name')) nameUpdate.lastName = fullName.trim().split(/\s+/).slice(1).join(' ') || '';
        if (Object.keys(nameUpdate).length > 0) await signUp.update(nameUpdate);

        if (signUp.status === 'complete' && signUp.createdSessionId) {
          await setSignUpActive!({ session: signUp.createdSessionId });
          let profile: { account_status?: string };
          try {
            profile = await saveProfile();
          } catch (profileError) {
            // Clerk is signed in; switch to the profile-retry path so the next
            // submit does not create a second Clerk account.
            setPendingProfile(true);
            throw profileError;
          }
          setPendingProfile(false);
          toast.show('Welcome to TachiReel!', 'success');
          await finishSignIn(profile);
          return;
        }

        const stillMissing = signUp.missingFields ?? [];
        if (stillMissing.length > 0) {
          throw new Error(
            `Clerk still needs ${stillMissing.join(', ')}. Enable those fields in the Clerk sign-up settings or contact support.`,
          );
        }

        await signUp.prepareEmailAddressVerification({ strategy: 'email_code' });
        setCode('');
        setCodePurpose('signup');
        setStep('code');
        setSuccess('We sent a verification code to your email. Enter it below.');
        return;
      }

      if (!signIn) throw new Error('Authentication is still loading. Try again in a moment.');
      await signIn.create({ strategy: 'password', identifier: email.trim(), password });
      if (signIn.status === 'complete' && signIn.createdSessionId) {
        await setSignInActive!({ session: signIn.createdSessionId });
        toast.show("You're signed in!", 'success');
        await finishSignIn();
        return;
      }
      throw new Error('That email and password did not match.');
    } catch (authError) {
      setError(clerkMessage(authError));
    } finally {
      setBusy(false);
      busyRef.current = false;
    }
  };

  const sendReset = async () => {
    if (busyRef.current) return;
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
    busyRef.current = true;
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
      busyRef.current = false;
    }
  };

  const verifyCode = async () => {
    if (busyRef.current) return;
    setError(null);
    setSuccess(null);
    if (!signIn || !signUp || !setSignInActive || !setSignUpActive) return;
    if (!code.trim()) {
      setError('Enter the code we sent you.');
      return;
    }
    busyRef.current = true;
    setBusy(true);
    try {
      if (codePurpose === 'signup') {
        const result = await signUp.attemptEmailAddressVerification({ code: code.trim() });
        if (result.status === 'complete' && result.createdSessionId) {
          await setSignUpActive({ session: result.createdSessionId });
          try {
            const profile = await saveProfile();
            setPendingProfile(false);
            toast.show('Welcome to TachiReel!', 'success');
            await finishSignIn(profile);
          } catch (profileError) {
            // Keep the Clerk session and let the user retry the profile step
            // instead of leaving a half-registered account with no profile.
            setPendingProfile(true);
            setMode('signUp');
            setStep('form');
            setCode('');
            setError(
              `${clerkMessage(profileError)} Choose a different username and press Create account to finish setting up.`,
            );
          }
          return;
        }
        throw new Error('Verification did not complete. Try again.');
      }
      const passwordError = validateField('password');
      if (passwordError) {
        setFieldErrors((current) => ({ ...current, password: passwordError }));
        setError(passwordError);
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
      busyRef.current = false;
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
