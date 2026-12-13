import { privatePageMetadata } from '../../lib/seo';
import { useEffect, useState, type ReactNode } from 'react';
import { Platform, Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { router } from 'expo-router';
import Feather from '@expo/vector-icons/Feather';
import { ClayButton, ClayCard, ClayInput, Dialog, Notice, PageHeader, PressableScale } from '../../components/ui';
import { isDemoMode } from '../../lib/demo-data';
import { useSession } from '../../lib/session';
import { readPreference, writePreference } from '../../lib/storage';
import { changePassword, revokeAllSessions } from '../../lib/auth';
import {
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  PasswordUpdateError,
  passwordLengthError,
  passwordMatchError,
} from '../../lib/signup-validation';
import { fetchBlockedUsers, unblockUser, type BlockedUser } from '../../lib/moderation';
import { setActivityVisibility } from '../../lib/messages';
import {
  cancelAccountDeletion,
  deactivateMyAccount,
  deletionStatusLine,
  fetchMyDeletionRequest,
  reactivateMyAccount,
  requestAccountDeletion,
  type DeletionRequest,
} from '../../lib/lifecycle';
import { api, backend } from '../../lib/backend';
import { ROUTES } from '../../lib/routes';
import { loadPlaybackPrefs, savePlaybackPrefs, DEFAULT_PLAYBACK_PREFS, type PlaybackPrefs } from '../../lib/playback';
import { useTheme, type ThemeMode } from '../../theme/theme';

type Visibility = 'public' | 'followers' | 'private';
type NotificationPrefs = { likes: boolean; comments: boolean; follows: boolean; email: boolean };

const DEFAULT_PREFS: NotificationPrefs = { likes: true, comments: true, follows: true, email: false };

export default function SettingsScreen() {
  const { colors, type, mode, setMode, resolved } = useTheme();
  const { width } = useWindowDimensions();
  const twoColumn = width >= 1000;

  const {
    profile,
    email,
    userId,
    isDemo,
    refresh,
    signOut,
  } = useSession();

  const [visibility, setVisibility] = useState<Visibility>(profile?.profile_visibility ?? 'public');
  const [sensitive, setSensitive] = useState(Boolean(profile?.sensitive_content_opt_in));
  const [prefs, setPrefs] = useState<NotificationPrefs>(DEFAULT_PREFS);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordErrors, setPasswordErrors] = useState<{
    current?: string;
    next?: string;
    confirm?: string;
  }>({});
  const passwordReady =
    Boolean(currentPassword) &&
    passwordLengthError(newPassword) === null &&
    passwordMatchError(newPassword, confirmPassword) === null;
  const [showPassword, setShowPassword] = useState(false);
  const [saving, setSaving] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: 'success' | 'error' | 'info'; text: string } | null>(null);
  const [logoutOpen, setLogoutOpen] = useState(false);
  const [globalOpen, setGlobalOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState('');
  const [deactivateOpen, setDeactivateOpen] = useState(false);
  const [reactivateOpen, setReactivateOpen] = useState(false);
  const [deletionRequest, setDeletionRequest] = useState<DeletionRequest | null>(null);
  const [blockedUsers, setBlockedUsers] = useState<BlockedUser[]>([]);
  const [blockedLoading, setBlockedLoading] = useState(true);
  const [unblockingId, setUnblockingId] = useState<string | null>(null);

  const [playback, setPlayback] = useState<PlaybackPrefs>(DEFAULT_PLAYBACK_PREFS);
  const [playbackLoading, setPlaybackLoading] = useState(true);

  useEffect(() => {
    let active = true;
    void (async () => {
      const raw = await readPreference('tachireel.notifications');
      if (!active || !raw) return;
      try {
        setPrefs({ ...DEFAULT_PREFS, ...(JSON.parse(raw) as Partial<NotificationPrefs>) });
      } catch {
        // Ignore a malformed local preference and keep the defaults.
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!backend || !userId || isDemoMode) return;
    let active = true;
    void fetchBlockedUsers(backend)
      .then((users) => {
        if (active) setBlockedUsers(users);
      })
      .catch(() => {
        if (active) setBlockedUsers([]);
      })
      .finally(() => {
        if (active) setBlockedLoading(false);
      });
    return () => {
      active = false;
    };
  }, [userId]);

  useEffect(() => {
    let active = true;
    void loadPlaybackPrefs(isDemoMode ? null : backend, isDemoMode ? null : userId)
      .then((prefs) => { if (active) setPlayback(prefs); })
      .finally(() => { if (active) setPlaybackLoading(false); });
    return () => { active = false; };
  }, [userId]);

  const savePrivacy = async (key: string, patch: { sensitive_content_opt_in?: boolean }) => {
    setSaving(key);
    setNotice(null);
    if (isDemoMode) {
      setNotice({ tone: 'info', text: 'Preview mode: privacy changes are validated but need a connected Convex project to save.' });
      setSaving(null);
      return;
    }
    if (!backend || !userId) {
      setNotice({ tone: 'error', text: 'Log in to change privacy settings.' });
      setSaving(null);
      return;
    }
    try {
      await backend.mutation(api.profiles.update, patch);
      await refresh();
      setNotice({ tone: 'success', text: 'Privacy settings updated.' });
    } catch (error) {
      setNotice({ tone: 'error', text: error instanceof Error ? error.message : 'Could not update privacy settings.' });
    } finally {
      setSaving(null);
    }
  };

  const changeVisibility = async (isPrivate: boolean) => {
    if (profile?.is_minor && !isPrivate) {
      setNotice({ tone: 'error', text: 'Teen accounts cannot be public. Private account stays on.' });
      return;
    }
    setSaving('visibility');
    setNotice(null);
    if (isDemoMode) {
      setVisibility(isPrivate ? 'private' : 'public');
      setNotice({ tone: 'info', text: 'Preview mode: privacy changes are validated but need a connected Convex project to save.' });
      setSaving(null);
      return;
    }
    if (!backend || !userId) {
      setNotice({ tone: 'error', text: 'Log in to change privacy settings.' });
      setSaving(null);
      return;
    }
    try {
      await backend.mutation(api.profiles.update, {
        profile_visibility: isPrivate ? 'private' : 'public',
      });
      setVisibility(isPrivate ? 'private' : 'public');
      await refresh();
      setNotice({ tone: 'success', text: isPrivate ? 'Your account is now private. New followers need your approval.' : 'Your account is now public. People can follow you immediately.' });
    } catch (privacyError) {
      setNotice({ tone: 'error', text: privacyError instanceof Error ? privacyError.message : 'Could not update privacy settings.' });
    } finally {
      setSaving(null);
    }
  };

  const toggleSensitive = () => {
    if (profile?.is_minor) {
      setNotice({ tone: 'error', text: 'Sensitive content stays off for teen accounts.' });
      return;
    }
    const next = !sensitive;
    setSensitive(next);
    void savePrivacy('sensitive', { sensitive_content_opt_in: next });
  };

  const activityVisible = profile?.show_activity_status !== false;
  const toggleActivity = async () => {
    const next = !activityVisible;
    setSaving('activity');
    setNotice(null);
    if (isDemoMode) {
      setNotice({ tone: 'info', text: 'Preview mode: activity privacy needs a connected Convex project to save.' });
      setSaving(null);
      return;
    }
    if (!backend || !userId) {
      setNotice({ tone: 'error', text: 'Log in to change activity privacy.' });
      setSaving(null);
      return;
    }
    try {
      await setActivityVisibility(backend, next);
      setNotice({ tone: 'success', text: next ? 'Others can see when you are active.' : 'Your activity status is now hidden.' });
    } catch (error) {
      setNotice({ tone: 'error', text: error instanceof Error ? error.message : 'Could not update activity privacy.' });
    } finally {
      setSaving(null);
    }
  };

  const savePrefs = (next: NotificationPrefs) => {
    setPrefs(next);
    void writePreference('tachireel.notifications', JSON.stringify(next));
  };

  const updatePassword = async () => {
    setNotice(null);
    const errors: { current?: string; next?: string; confirm?: string } = {};
    if (!currentPassword) errors.current = 'Enter your current password first.';
    const lengthError = passwordLengthError(newPassword);
    if (lengthError) errors.next = lengthError;
    const matchError = passwordMatchError(newPassword, confirmPassword);
    if (matchError) errors.confirm = matchError;
    setPasswordErrors(errors);
    if (Object.keys(errors).length > 0) return;
    if (isDemoMode) {
      setNotice({ tone: 'info', text: 'Preview mode: password changes need a connected Convex project.' });
      return;
    }
    if (!backend) return;
    setSaving('password');
    try {
      await changePassword(currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPasswordErrors({});
      setNotice({ tone: 'success', text: 'Password updated.' });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not update your password.';
      if (error instanceof PasswordUpdateError) {
        if (error.code === 'form_password_incorrect') {
          setPasswordErrors({ current: message });
        } else {
          setPasswordErrors({ next: message });
        }
      } else {
        setNotice({ tone: 'error', text: message });
      }
    } finally {
      setSaving(null);
    }
  };

  const signOutEverywhere = async () => {
    setGlobalOpen(false);
    if (backend) await revokeAllSessions().catch(() => undefined);
    await signOut().catch(() => undefined);
  };

  useEffect(() => {
    if (!backend || !userId || isDemoMode) return;
    let active = true;
    void fetchMyDeletionRequest(backend)
      .then((request) => { if (active) setDeletionRequest(request); })
      .catch(() => undefined);
    return () => { active = false; };
  }, [userId]);

  const removeBlock = async (user: BlockedUser) => {
    if (!backend) return;
    setUnblockingId(user.id);
    setNotice(null);
    try {
      await unblockUser(backend, user.id);
      setBlockedUsers((current) => current.filter((item) => item.id !== user.id));
      setNotice({ tone: 'success', text: `@${user.username} is unblocked.` });
    } catch (error) {
      setNotice({ tone: 'error', text: error instanceof Error ? error.message : 'Could not unblock that account.' });
    } finally {
      setUnblockingId(null);
    }
  };

  const confirmDelete = async () => {
    if (deleteConfirm.trim().toUpperCase() !== 'DELETE') {
      setNotice({ tone: 'error', text: 'Type DELETE to confirm account deletion.' });
      return;
    }
    if (isDemoMode) {
      setDeleteOpen(false);
      setNotice({ tone: 'info', text: 'Preview mode: account deletion needs a connected Convex project.' });
      return;
    }
    if (!backend) return;
    setSaving('delete');
    try {
      const request = await requestAccountDeletion(backend, '');
      setDeletionRequest(request);
      setDeleteOpen(false);
      setDeleteConfirm('');
      await refresh();
      setNotice({ tone: 'success', text: deletionStatusLine(request) ?? 'Deletion request recorded.' });
    } catch (error) {
      setNotice({ tone: 'error', text: error instanceof Error ? error.message : 'Could not request account deletion.' });
      setDeleteOpen(false);
    } finally {
      setSaving(null);
    }
  };

  const cancelDeletion = async () => {
    if (!backend) return;
    setSaving('cancel-delete');
    try {
      await cancelAccountDeletion(backend);
      setDeletionRequest(null);
      await refresh();
      setNotice({ tone: 'success', text: 'Deletion cancelled. Your account is active again.' });
    } catch (error) {
      setNotice({ tone: 'error', text: error instanceof Error ? error.message : 'Could not cancel the deletion request.' });
    } finally {
      setSaving(null);
    }
  };

  const deactivateAccount = async () => {
    if (isDemoMode) {
      setDeactivateOpen(false);
      setNotice({ tone: 'info', text: 'Preview mode: deactivation needs a connected Convex project.' });
      return;
    }
    if (!backend) return;
    setSaving('deactivate');
    try {
      await deactivateMyAccount(backend);
      setDeactivateOpen(false);
      await refresh();
      setNotice({ tone: 'success', text: 'Account deactivated. Reactivate whenever you are ready.' });
    } catch (error) {
      setNotice({ tone: 'error', text: error instanceof Error ? error.message : 'Could not deactivate your account.' });
    } finally {
      setSaving(null);
    }
  };

  const reactivateAccount = async () => {
    if (!backend) return;
    setSaving('reactivate');
    try {
      await reactivateMyAccount(backend);
      setReactivateOpen(false);
      await refresh();
      setNotice({ tone: 'success', text: 'Welcome back. Your account is active again.' });
    } catch (error) {
      setNotice({ tone: 'error', text: error instanceof Error ? error.message : 'Could not reactivate your account.' });
    } finally {
      setSaving(null);
    }
  };

  const modeOptions: { value: ThemeMode; label: string; icon: keyof typeof Feather.glyphMap }[] = [
    { value: 'light', label: 'Light', icon: 'sun' },
    { value: 'dark', label: 'Dark', icon: 'moon' },
    { value: 'system', label: 'System', icon: 'smartphone' },
  ];

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.background }}
      contentContainerStyle={{ width: '100%', maxWidth: 1080, alignSelf: 'center', paddingHorizontal: 20, paddingTop: 24, paddingBottom: 80, gap: 18 }}
      showsVerticalScrollIndicator={false}
    >
      <PageHeader
        eyebrow="Your space, your rules"
        title="Settings."
        subtitle="Account, privacy, appearance, and the small details."
        actions={<ClayButton label="Back to profile" variant="ghost" size="sm" icon="arrow-left" onPress={() => router.push('/(tabs)/profile')} />}
      />

      {notice ? <Notice text={notice.text} tone={notice.tone} /> : null}

      <View style={{ flexDirection: twoColumn ? 'row' : 'column', alignItems: 'flex-start', gap: 18 }}>
        <View style={{ flex: 1, width: twoColumn ? undefined : '100%', gap: 18, minWidth: 0 }}>
          <SettingsCard icon="user" title="Account" subtitle="The basics of who you are here.">
            <SettingRow
              icon="mail"
              title={email ?? 'Email hidden'}
              description="The address used to sign in."
              right={<View style={{ backgroundColor: colors.backgroundAlt, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 4 }}><Text style={[type.tiny, { color: colors.muted, fontSize: 8 }]}>Protected</Text></View>}
            />
            <SettingRow
              icon="at-sign"
              title={profile?.username ? `@${profile.username}` : 'No username'}
              description={profile?.display_name ?? 'Your display name'}
              right={<ClayButton label="Edit" size="sm" variant="secondary" onPress={() => router.push('/(tabs)/edit-profile')} />}
            />
            <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap', marginTop: 4 }}>
              <ClayButton label="Edit profile" size="sm" variant="soft" icon="edit-2" onPress={() => router.push('/(tabs)/edit-profile')} />
              <ClayButton label="Log out" size="sm" variant="danger" icon="log-out" onPress={() => setLogoutOpen(true)} />
            </View>
          </SettingsCard>

          <SettingsCard icon="shield" title="Privacy" subtitle="Who sees your moments, and what you see.">
            <Text style={[type.tiny, { color: colors.muted, marginBottom: 8 }]}>Account privacy</Text>
            <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
              {([
                { value: 'public' as const, label: 'Public account', icon: 'globe' as const },
                { value: 'private' as const, label: 'Private account', icon: 'lock' as const },
              ]).map((option) => {
                const active = option.value === 'public' ? visibility === 'public' : visibility !== 'public';
                const disabled = Boolean(profile?.is_minor && option.value === 'public');
                return (
                  <Pressable
                    key={option.value}
                    onPress={() => void changeVisibility(option.value === 'private')}
                    disabled={disabled || saving === 'visibility'}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: active, disabled }}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 6,
                      paddingHorizontal: 13,
                      paddingVertical: 9,
                      borderRadius: 12,
                      borderWidth: 1,
                      borderColor: active ? colors.accent : colors.line,
                      backgroundColor: active ? colors.accentSoft : colors.surface,
                      opacity: disabled ? 0.4 : 1,
                    }}
                  >
                    <Feather name={option.icon} size={13} color={active ? colors.accent : colors.muted} />
                    <Text style={[type.buttonSmall, { color: active ? colors.accent : colors.inkSoft }]}>{option.label}</Text>
                  </Pressable>
                );
              })}
            </View>
            <Text style={[type.small, { color: colors.muted, fontSize: 10, marginTop: 8 }]}>
              {visibility === 'public'
                ? 'Anyone can follow you immediately and see your public posts and Reelyx videos.'
                : visibility === 'followers'
                  ? 'Your account currently uses followers-only visibility. Choosing Private account keeps the same protection, with follow requests for new followers.'
                  : 'New followers must send a request that you approve. Until then, your posts, Reelyx videos and media stay locked.'}
            </Text>
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
              <ClayButton label="Review follow requests" size="sm" variant="secondary" icon="user-check" onPress={() => router.push(ROUTES.followRequests)} />
            </View>
            <View style={{ height: 1, backgroundColor: colors.line, marginVertical: 14 }} />
            <ToggleRow
              icon="eye"
              title="Sensitive content"
              description={profile?.is_minor ? 'Always off for teen accounts.' : 'Allow mature content from people you follow.'}
              value={sensitive}
              onToggle={toggleSensitive}
              disabled={Boolean(profile?.is_minor) || saving === 'sensitive'}
            />
            <View style={{ height: 1, backgroundColor: colors.line, marginVertical: 14 }} />
            <ToggleRow
              icon="activity"
              title="Activity status"
              description={activityVisible ? 'People can see when you are active and your last-seen time.' : 'Your online and last-seen status stays private.'}
              value={activityVisible}
              onToggle={() => void toggleActivity()}
              disabled={saving === 'activity'}
            />
            <View style={{ height: 1, backgroundColor: colors.line, marginVertical: 14 }} />
            <Text style={[type.tiny, { color: colors.muted, marginBottom: 8 }]}>Blocked accounts</Text>
            {isDemoMode ? (
              <Text style={[type.small, { color: colors.muted, fontSize: 10 }]}>Preview mode: blocked accounts need a connected Convex project.</Text>
            ) : blockedLoading ? (
              <Text style={[type.small, { color: colors.muted, fontSize: 10 }]}>Loading blocked accounts…</Text>
            ) : blockedUsers.length === 0 ? (
              <Text style={[type.small, { color: colors.muted, fontSize: 10 }]}>You have not blocked anyone.</Text>
            ) : (
              <View style={{ gap: 6 }}>
                {blockedUsers.map((blocked) => (
                  <View key={blocked.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text numberOfLines={1} style={[type.smallMedium, { color: colors.ink }]}>{blocked.display_name}</Text>
                      <Text numberOfLines={1} style={[type.small, { color: colors.muted, fontSize: 10 }]}>@{blocked.username}</Text>
                    </View>
                    <ClayButton
                      label="Unblock"
                      size="sm"
                      variant="secondary"
                      loading={unblockingId === blocked.id}
                      onPress={() => void removeBlock(blocked)}
                    />
                  </View>
                ))}
              </View>
            )}
          </SettingsCard>

          <SettingsCard icon="lock" title="Security" subtitle="Passwords and active sessions.">
            <View style={{ gap: 10 }}>
              <ClayInput
                label="Current password"
                value={currentPassword}
                onChangeText={(value) => {
                  setCurrentPassword(value);
                  setPasswordErrors((prev) => ({ ...prev, current: undefined }));
                }}
                onBlur={() =>
                  setPasswordErrors((prev) => ({
                    ...prev,
                    current: currentPassword ? undefined : 'Enter your current password first.',
                  }))
                }
                placeholder="Your current password"
                secureTextEntry={!showPassword}
                autoComplete="current-password"
                icon="lock"
                error={passwordErrors.current}
              />
              <ClayInput
                label="New password"
                value={newPassword}
                onChangeText={(value) => {
                  setNewPassword(value);
                  setPasswordErrors((prev) => ({ ...prev, next: undefined }));
                }}
                onBlur={() =>
                  setPasswordErrors((prev) => ({
                    ...prev,
                    next: passwordLengthError(newPassword) ?? undefined,
                  }))
                }
                placeholder={`At least ${MIN_PASSWORD_LENGTH} characters`}
                secureTextEntry={!showPassword}
                autoComplete="new-password"
                icon="lock"
                maxLength={MAX_PASSWORD_LENGTH}
                error={passwordErrors.next}
                rightAccessory={
                  <Pressable onPress={() => setShowPassword((value) => !value)} accessibilityLabel={showPassword ? 'Hide password' : 'Show password'} hitSlop={8}>
                    <Feather name={showPassword ? 'eye-off' : 'eye'} size={16} color={colors.muted} />
                  </Pressable>
                }
              />
              <ClayInput
                label="Confirm new password"
                value={confirmPassword}
                onChangeText={(value) => {
                  setConfirmPassword(value);
                  setPasswordErrors((prev) => ({ ...prev, confirm: undefined }));
                }}
                onBlur={() =>
                  setPasswordErrors((prev) => ({
                    ...prev,
                    confirm: passwordMatchError(newPassword, confirmPassword) ?? undefined,
                  }))
                }
                placeholder="Type it again"
                secureTextEntry={!showPassword}
                autoComplete="new-password"
                icon="lock"
                maxLength={MAX_PASSWORD_LENGTH}
                error={passwordErrors.confirm}
              />
              <Text style={[type.small, { color: colors.muted, fontSize: 10 }]}>
                Use at least {MIN_PASSWORD_LENGTH} characters. Breach checking is handled by Clerk.
              </Text>
              <ClayButton label="Update password" size="sm" variant="secondary" icon="shield" loading={saving === 'password'} disabled={!passwordReady} onPress={() => void updatePassword()} />
            </View>
            <View style={{ height: 1, backgroundColor: colors.line, marginVertical: 14 }} />
            <SettingRow
              icon="log-out"
              title="Sign out everywhere"
              description="End every session, on every device."
              right={<ClayButton label="Sign out all" size="sm" variant="danger" onPress={() => setGlobalOpen(true)} />}
            />
          </SettingsCard>
        </View>

        <View style={{ flex: 1, width: twoColumn ? undefined : '100%', gap: 18, minWidth: 0 }}>
          <SettingsCard icon="sun" title="Appearance" subtitle={`Currently using ${resolved} mode.`}>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              {modeOptions.map((option) => {
                const active = mode === option.value;
                return (
                  <PressableScale key={option.value} onPress={() => setMode(option.value)} accessibilityLabel={`Use ${option.label} theme`} style={{ flex: 1 }}>
                    <View
                      style={{
                        alignItems: 'center',
                        gap: 7,
                        paddingVertical: 14,
                        borderRadius: 14,
                        borderWidth: 1,
                        borderColor: active ? colors.accent : colors.line,
                        backgroundColor: active ? colors.accentSoft : colors.surface,
                      }}
                    >
                      <Feather name={option.icon} size={17} color={active ? colors.accent : colors.muted} />
                      <Text style={[type.buttonSmall, { color: active ? colors.accent : colors.inkSoft, fontSize: 11 }]}>{option.label}</Text>
                    </View>
                  </PressableScale>
                );
              })}
            </View>
            <Text style={[type.small, { color: colors.muted, fontSize: 10, marginTop: 10 }]}>
              Your choice is saved on this device and follows you across every screen.
            </Text>
          </SettingsCard>

          <SettingsCard icon="volume-2" title="Sound & Playback" subtitle="Control how Reelyx videos play for you.">
            <ToggleRow
              icon="volume-x"
              title="Start muted"
              description="New videos begin muted. You can unmute any time."
              value={playback.muted}
              disabled={playbackLoading}
              onToggle={() => {
                const next = { ...playback, muted: !playback.muted };
                setPlayback(next);
                void savePlaybackPrefs(isDemoMode ? null : backend, isDemoMode ? null : userId, next).catch(() => undefined);
              }}
            />
            <View style={{ height: 1, backgroundColor: colors.line, marginVertical: 14 }} />
            <ToggleRow
              icon="play-circle"
              title="Autoplay videos"
              description="Automatically play the active Reelyx video."
              value={playback.autoplay}
              disabled={playbackLoading}
              onToggle={() => {
                const next = { ...playback, autoplay: !playback.autoplay };
                setPlayback(next);
                void savePlaybackPrefs(isDemoMode ? null : backend, isDemoMode ? null : userId, next).catch(() => undefined);
              }}
            />
            <View style={{ height: 1, backgroundColor: colors.line, marginVertical: 14 }} />
            <ToggleRow
              icon="wifi"
              title="Data saver"
              description="Use posters and load video more conservatively on slower connections."
              value={playback.dataSaver}
              disabled={playbackLoading}
              onToggle={() => {
                const next = { ...playback, dataSaver: !playback.dataSaver };
                setPlayback(next);
                void savePlaybackPrefs(isDemoMode ? null : backend, isDemoMode ? null : userId, next).catch(() => undefined);
              }}
            />
            <View style={{ height: 1, backgroundColor: colors.line, marginVertical: 14 }} />
            <ToggleRow
              icon="volume-2"
              title="Like sounds"
              description="Play a short sound when you like a post."
              value={playback.sounds}
              disabled={playbackLoading}
              onToggle={() => {
                const next = { ...playback, sounds: !playback.sounds };
                setPlayback(next);
                void savePlaybackPrefs(isDemoMode ? null : backend, isDemoMode ? null : userId, next).catch(() => undefined);
              }}
            />
            <View style={{ height: 1, backgroundColor: colors.line, marginVertical: 14 }} />
            <Text style={[type.tiny, { color: colors.muted, marginBottom: 8 }]}>Default volume</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <Pressable onPress={() => { const next = { ...playback, muted: !playback.muted }; setPlayback(next); void savePlaybackPrefs(isDemoMode ? null : backend, isDemoMode ? null : userId, next).catch(() => undefined); }} accessibilityRole="button" accessibilityLabel={playback.muted ? 'Unmute' : 'Mute'}>
                <Feather name={playback.muted ? 'volume-x' : playback.volume < 0.5 ? 'volume-1' : 'volume-2'} size={16} color={colors.inkSoft} />
              </Pressable>
              <View style={{ flex: 1, height: 6, borderRadius: 6, backgroundColor: colors.line, overflow: 'hidden' }}>
                <View style={{ width: `${Math.round(playback.volume * 100)}%`, height: '100%', backgroundColor: colors.accent }} />
              </View>
              <Text style={[type.smallMedium, { color: colors.ink, minWidth: 42, textAlign: 'right' }]}>{Math.round(playback.volume * 100)}%</Text>
            </View>
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
              {[0, 0.25, 0.5, 0.75, 1].map((v) => (
                <PressableScale key={v} onPress={() => { const next = { ...playback, volume: v, muted: v === 0 ? true : playback.muted && v > 0 ? false : playback.muted }; setPlayback(next); void savePlaybackPrefs(isDemoMode ? null : backend, isDemoMode ? null : userId, next).catch(() => undefined); }} accessibilityLabel={`Set volume ${Math.round(v*100)} percent`}>
                  <View style={{ paddingHorizontal: 10, paddingVertical: 7, borderRadius: 10, borderWidth: 1, borderColor: Math.abs(playback.volume - v) < 0.01 ? colors.accent : colors.line, backgroundColor: Math.abs(playback.volume - v) < 0.01 ? colors.accentSoft : colors.surface }}>
                    <Text style={[type.tiny, { color: Math.abs(playback.volume - v) < 0.01 ? colors.accent : colors.muted }]}>{Math.round(v * 100)}%</Text>
                  </View>
                </PressableScale>
              ))}
            </View>
            <Text style={[type.small, { color: colors.muted, fontSize: 10, marginTop: 10 }]}>
              Browser policy may require Reelyx to start muted. Your choice is saved and applied when you unmute.
            </Text>
          </SettingsCard>

          <SettingsCard icon="bell" title="Notifications" subtitle="What you want to hear about.">
            <ToggleRow icon="heart" title="Likes" description="When someone likes your post." value={prefs.likes} onToggle={() => savePrefs({ ...prefs, likes: !prefs.likes })} />
            <ToggleRow icon="message-circle" title="Comments" description="Replies on your moments." value={prefs.comments} onToggle={() => savePrefs({ ...prefs, comments: !prefs.comments })} />
            <ToggleRow icon="user-plus" title="New followers" description="When someone joins your circle." value={prefs.follows} onToggle={() => savePrefs({ ...prefs, follows: !prefs.follows })} />
            <ToggleRow icon="mail" title="Email summaries" description="A gentle weekly recap." value={prefs.email} onToggle={() => savePrefs({ ...prefs, email: !prefs.email })} />
            <Text style={[type.small, { color: colors.mutedLight, fontSize: 9, marginTop: 10 }]}>
              In-app toggles are stored on this device. Email delivery needs a notifications preference table and an email provider.
            </Text>
          </SettingsCard>

          <SettingsCard icon="help-circle" title="Help & Support" subtitle="Answers, private tickets and the assistant.">
            <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
              <ClayButton label="Open help centre" size="sm" variant="soft" icon="book-open" onPress={() => router.push('/(tabs)/support')} />
              <ClayButton label="New ticket" size="sm" variant="secondary" icon="plus" onPress={() => router.push('/(tabs)/support/new')} />
              <ClayButton label="Ask assistant" size="sm" variant="ghost" icon="message-square" onPress={() => router.push('/(tabs)/support/chat')} />
            </View>
            <Text style={[type.small, { color: colors.mutedLight, fontSize: 9, marginTop: 10 }]}>
              Tickets are private to your account. The assistant answers only from TachiReel behaviour and can hand off to the team.
            </Text>
          </SettingsCard>

          <SettingsCard icon="link" title="Connected accounts" subtitle="Bring your other corners with you.">
            <View style={{ alignItems: 'flex-start', gap: 8 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <View style={{ width: 32, height: 32, borderRadius: 11, backgroundColor: colors.backgroundAlt, alignItems: 'center', justifyContent: 'center' }}>
                  <Feather name="link" size={14} color={colors.muted} />
                </View>
                <View>
                  <Text style={[type.smallMedium, { color: colors.ink }]}>No connected accounts</Text>
                  <Text style={[type.small, { color: colors.muted, fontSize: 10 }]}>Social sign-in is not configured yet.</Text>
                </View>
              </View>
              <Text style={[type.small, { color: colors.mutedLight, fontSize: 9 }]}>
                Connecting Google or Apple needs an OAuth provider configured in Convex Auth. Until then, email and password is the supported sign-in method.
              </Text>
            </View>
          </SettingsCard>

          <SettingsCard icon="alert-triangle" title="Your data" subtitle="A clear view of what you control.">
            <Text style={[type.small, { color: colors.muted }]}>
              Your posts, comments, likes, follows, and messages are stored in your Convex project. You can edit or delete your own posts and comments at any time. Deleting your account removes your profile, posts, media records, messages, follows, and reports after a short grace period.
            </Text>

            {profile?.account_status === 'deactivated' ? (
              <View style={{ marginTop: 12, gap: 8 }}>
                <Text style={[type.smallMedium, { color: colors.ink }]}>Your account is deactivated.</Text>
                <Text style={[type.small, { color: colors.muted }]}>
                  Your profile and content are hidden. You can reactivate now, or cancel a pending deletion request to keep your account.
                </Text>
                <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                  <ClayButton label="Reactivate account" size="sm" icon="rotate-ccw" loading={saving === 'reactivate'} onPress={() => setReactivateOpen(true)} />
                  {deletionStatusLine(deletionRequest) ? (
                    <ClayButton label="Cancel deletion" size="sm" variant="outline" icon="x" loading={saving === 'cancel-delete'} onPress={() => void cancelDeletion()} />
                  ) : null}
                </View>
              </View>
            ) : null}

            {profile?.account_status === 'banned' ? (
              <View style={{ marginTop: 12 }}>
                <Text style={[type.smallMedium, { color: colors.ink }]}>This account is banned.</Text>
                <Text style={[type.small, { color: colors.muted }]}>
                  Contact support if you believe this was a mistake. Bans cannot be lifted from Settings.
                </Text>
                <ClayButton label="Contact support" size="sm" variant="outline" icon="life-buoy" style={{ marginTop: 8 }} onPress={() => router.push('/(tabs)/support/new')} />
              </View>
            ) : null}

            {deletionStatusLine(deletionRequest) && profile?.account_status !== 'deactivated' ? (
              <View style={{ marginTop: 12 }}>
                <Text style={[type.smallMedium, { color: colors.ink }]}>{deletionStatusLine(deletionRequest)}</Text>
              </View>
            ) : null}

            <View style={{ marginTop: 12, flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
              <ClayButton label="Log out" variant="secondary" size="sm" icon="log-out" onPress={() => setLogoutOpen(true)} />
              {profile?.account_status !== 'deactivated' && profile?.account_status !== 'banned' ? (
                <>
                  <ClayButton label="Deactivate account" variant="outline" size="sm" icon="pause-circle" onPress={() => setDeactivateOpen(true)} />
                  {deletionStatusLine(deletionRequest) ? (
                    <ClayButton label="Cancel deletion" variant="outline" size="sm" icon="x" loading={saving === 'cancel-delete'} onPress={() => void cancelDeletion()} />
                  ) : (
                    <ClayButton label="Delete account" variant="danger" size="sm" icon="trash-2" onPress={() => { setDeleteConfirm(''); setDeleteOpen(true); }} />
                  )}
                </>
              ) : null}
            </View>
          </SettingsCard>
        </View>
      </View>

      <Text style={[type.small, { color: colors.mutedLight, fontSize: 9, textAlign: 'center' }]}>
        TachiReel · {Platform.OS === 'web' ? 'Web' : Platform.OS} · {isDemo ? 'Preview mode' : 'Connected to Convex'}
      </Text>

      <Dialog
        visible={logoutOpen}
        title="Log out of TachiReel?"
        message="Your drafts and preferences stay on this device. You can log back in any time."
        confirmLabel="Log out"
        cancelLabel="Stay"
        onConfirm={() => { setLogoutOpen(false); void signOut().catch(() => undefined); }}
        onCancel={() => setLogoutOpen(false)}
        destructive
      />
      <Dialog
        visible={globalOpen}
        title="Sign out everywhere?"
        message="This ends every active session for your account, including this one."
        confirmLabel="Sign out everywhere"
        cancelLabel="Cancel"
        onConfirm={() => void signOutEverywhere()}
        onCancel={() => setGlobalOpen(false)}
        destructive
      />
      <Dialog
        visible={deactivateOpen}
        title="Deactivate your account?"
        message="Your profile and content become hidden and you cannot post or interact until you reactivate. This is reversible."
        confirmLabel="Deactivate"
        cancelLabel="Stay active"
        onConfirm={() => void deactivateAccount()}
        onCancel={() => setDeactivateOpen(false)}
        destructive
        loading={saving === 'deactivate'}
      />
      <Dialog
        visible={reactivateOpen}
        title="Reactivate your account?"
        message="Your profile and content become visible again according to your privacy setting."
        confirmLabel="Reactivate"
        cancelLabel="Stay deactivated"
        onConfirm={() => void reactivateAccount()}
        onCancel={() => setReactivateOpen(false)}
        loading={saving === 'reactivate'}
      />
      <Dialog
        visible={deleteOpen}
        title="Request account deletion?"
        message="Your account is deactivated immediately and permanently deleted after the grace period. You can cancel during the grace period from Settings. Type DELETE below to confirm."
        confirmLabel="Request deletion"
        cancelLabel="Keep my account"
        onConfirm={() => void confirmDelete()}
        onCancel={() => { setDeleteOpen(false); setDeleteConfirm(''); }}
        destructive
        loading={saving === 'delete'}
      >
        <ClayInput
          label="Confirmation"
          value={deleteConfirm}
          onChangeText={setDeleteConfirm}
          placeholder="Type DELETE"
          autoCapitalize="characters"
          autoCorrect={false}
        />
      </Dialog>
    </ScrollView>
  );
}

function SettingsCard({ icon, title, subtitle, children }: { icon: keyof typeof Feather.glyphMap; title: string; subtitle: string; children: ReactNode }) {
  const { colors, type } = useTheme();
  return (
    <ClayCard style={{ padding: 20 }} elevated="soft">
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 14 }}>
        <View style={{ width: 38, height: 38, borderRadius: 14, backgroundColor: colors.accentSoft, alignItems: 'center', justifyContent: 'center' }}>
          <Feather name={icon} size={17} color={colors.accent} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={[type.h3, { color: colors.ink }]}>{title}</Text>
          <Text style={[type.small, { color: colors.muted, fontSize: 10, marginTop: 1 }]}>{subtitle}</Text>
        </View>
      </View>
      {children}
    </ClayCard>
  );
}

function SettingRow({ icon, title, description, right }: { icon: keyof typeof Feather.glyphMap; title: string; description: string; right?: ReactNode }) {
  const { colors, type } = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 }}>
      <Feather name={icon} size={15} color={colors.muted} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={1} style={[type.smallMedium, { color: colors.ink }]}>{title}</Text>
        <Text numberOfLines={1} style={[type.small, { color: colors.muted, fontSize: 10 }]}>{description}</Text>
      </View>
      {right}
    </View>
  );
}

function ToggleRow({
  icon,
  title,
  description,
  value,
  onToggle,
  disabled = false,
}: {
  icon: keyof typeof Feather.glyphMap;
  title: string;
  description: string;
  value: boolean;
  onToggle: () => void;
  disabled?: boolean;
}) {
  const { colors, type } = useTheme();
  return (
    <Pressable
      onPress={onToggle}
      disabled={disabled}
      accessibilityRole="switch"
      accessibilityState={{ checked: value, disabled }}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 9, opacity: disabled ? 0.5 : 1 }}
    >
      <Feather name={icon} size={15} color={colors.muted} />
      <View style={{ flex: 1 }}>
        <Text style={[type.smallMedium, { color: colors.ink }]}>{title}</Text>
        <Text style={[type.small, { color: colors.muted, fontSize: 10 }]}>{description}</Text>
      </View>
      <View style={{ width: 42, height: 24, borderRadius: 12, backgroundColor: value ? colors.accent : colors.lineStrong, padding: 2, justifyContent: 'center', alignItems: value ? 'flex-end' : 'flex-start' }}>
        <View style={{ width: 20, height: 20, borderRadius: 10, backgroundColor: colors.white }} />
      </View>
    </Pressable>
  );
}

export function generateMetadata() {
  return privatePageMetadata({
    title: "Settings",
    description: "Manage your TachiReel appearance, privacy and account settings.",
    path: "/settings",
  });
}
