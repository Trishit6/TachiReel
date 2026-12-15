import { privatePageMetadata } from '../../lib/seo';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform, Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import Feather from '@expo/vector-icons/Feather';
import { SemanticHeading } from '../../components/SemanticHeading';
import { LinearGradient } from 'expo-linear-gradient';
import { Avatar, ClayButton, ClayCard, ClayInput, EmptyState, Notice, PageHeader, PressableScale } from '../../components/ui';
import { AvatarCropModal } from '../../components/AvatarCropModal';
import { isDemoMode } from '../../lib/demo-data';
import { useSession } from '../../lib/session';
import { api, backend } from '../../lib/backend';
import { deleteMedia, invalidateAvatarUrl, uploadAsset, validateAvatarAsset } from '../../lib/upload';
import { friendlyMediaError } from '../../lib/media-errors';
import { prepareAvatarForUpload } from '../../lib/media-quality';
import { profileSaveNotice, saveProfileWithAvatar, type ProfileSaveNotice } from '../../lib/profile-save';
import { usernameProblem } from '../../lib/username';
import { useTheme } from '../../theme/theme';
import type { ImagePickerAsset as ExpoImagePickerAsset } from 'expo-image-picker';

// Use the expo-image-picker type for all platforms (web File can be cast to this)
type ImagePickerAsset = ExpoImagePickerAsset;

export default function EditProfileScreen() {
  const { colors, type } = useTheme();
  const { width } = useWindowDimensions();
  const { profile, userId, email, refresh } = useSession();
  const wide = width >= 900;
  const [displayName, setDisplayName] = useState(profile?.display_name ?? '');
  const [username, setUsername] = useState(profile?.username ?? '');
  const [bio, setBio] = useState(profile?.bio ?? '');
  const [avatar, setAvatar] = useState<ImagePickerAsset | null>(null);
  const [sourceAvatar, setSourceAvatar] = useState<ImagePickerAsset | null>(null);
  const [cropOpen, setCropOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const uploadController = useRef<AbortController | null>(null);
  const [notice, setNotice] = useState<ProfileSaveNotice | null>(null);
  const [privacyChoice, setPrivacyChoice] = useState<boolean | null>(null);
  const [privacyBusy, setPrivacyBusy] = useState(false);
  const isPrivate = privacyChoice ?? (profile ? profile.profile_visibility !== 'public' : false);
  const params = useLocalSearchParams<{ pickAvatar?: string }>();
  const autoPickRef = useRef(false);

  const chooseAvatar = useCallback(async () => {
    if (Platform.OS === 'web') {
      // On web, use a file input instead
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = 'image/*';
      input.onchange = async () => {
        const file = input.files?.[0];
        if (!file) return;
        // Create an ImagePickerAsset-compatible object from the File
        const asset: ImagePickerAsset = {
          uri: URL.createObjectURL(file),
          width: 0,
          height: 0,
          type: 'image',
          fileName: file.name,
          fileSize: file.size,
        };
        const result = validateAvatarAsset(asset);
        if (result) {
          URL.revokeObjectURL(asset.uri);
          setNotice({ tone: 'error', text: result });
          return;
        }
        setSourceAvatar(asset);
        setCropOpen(true);
        setNotice(null);
      };
      input.click();
      return;
    }

    setNotice(null);
    const ImagePicker = (await import('expo-image-picker')).default;
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      // The in-app circular editor handles framing; the system cropper would
      // throw away the pixels the user needs to reposition.
      allowsEditing: false,
      quality: 1,
    });
    if (result.canceled || !result.assets[0]) return;
    const problem = validateAvatarAsset(result.assets[0]);
    if (problem) {
      setNotice({ tone: 'error', text: problem });
      return;
    }
    setSourceAvatar(result.assets[0]);
    setCropOpen(true);
    setNotice(null);
  }, []);

  // Arriving from the profile avatar opens the picker immediately (native only; web requires user gesture).
  useEffect(() => {
    if (Platform.OS === 'web') return;
    if (params.pickAvatar !== '1' || !profile || autoPickRef.current) return;
    autoPickRef.current = true;
    void chooseAvatar();
  }, [params.pickAvatar, profile, chooseAvatar]);

  if (!profile) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.background, alignItems: 'center', justifyContent: 'center', padding: 20 }}>
        <SemanticHeading visuallyHidden>Edit profile</SemanticHeading>
        <ClayCard style={{ width: '100%', maxWidth: 520, padding: 10 }}>
          <EmptyState
            icon="user"
            title="Log in to edit your profile."
            description="Your profile is only editable from your own account."
            action={<ClayButton label="Go to log in" onPress={() => router.push('/auth')} />}
          />
        </ClayCard>
      </View>
    );
  }

  const applyCrop = (cropped: ExpoImagePickerAsset) => {
    setAvatar(cropped);
    setCropOpen(false);
    setNotice({ tone: 'info', text: 'Crop ready. Save your changes to upload it.' });
  };

  const save = async () => {
    setNotice(null);
    if (displayName.trim().length < 1) {
      setNotice({ tone: 'error', text: 'Add a display name.' });
      return;
    }
    if (displayName.trim().length > 60) {
      setNotice({ tone: 'error', text: 'Display names can be up to 60 characters.' });
      return;
    }
    const usernameIssue = usernameProblem(username);
    if (usernameIssue) {
      setNotice({ tone: 'error', text: usernameIssue });
      return;
    }
    if (bio.length > 160) {
      setNotice({ tone: 'error', text: 'Your bio can be up to 160 characters.' });
      return;
    }

    if (isDemoMode) {
      setNotice({ tone: 'success', text: 'Preview mode: your edits are validated but need a running backend to save.' });
      return;
    }
    const client = backend;
    if (!client || !userId) {
      setNotice({ tone: 'error', text: 'Log in to save your profile.' });
      return;
    }

    setBusy(true);
    setUploadProgress(0);
    const controller = new AbortController();
    uploadController.current = controller;
    let avatarReferenceFailed = false;
    try {
      const outcome = await saveProfileWithAvatar({
        asset: avatar,
        upload: async (selectedAvatar) => {
          setUploading(true);
          try {
            const preparedAvatar = await prepareAvatarForUpload(selectedAvatar);
            return await uploadAsset(client, userId, preparedAvatar, 'avatars', {
              signal: controller.signal,
              onProgress: setUploadProgress,
            });
          } finally {
            setUploading(false);
          }
        },
        saveDetails: async () => {
          await client.mutation(api.profiles.update, {
            display_name: displayName.trim(),
            username: username.trim().toLowerCase(),
            bio: bio.trim(),
          });
        },
        setAvatarReference: async (uploaded) => {
          try {
            await client.mutation(api.profiles.setAvatar, { key: uploaded.path });
          } catch (error) {
            avatarReferenceFailed = true;
            throw error;
          }
          invalidateAvatarUrl(profile.avatar_url);
        },
        cleanup: async (uploaded) => {
          await deleteMedia(client, 'avatars', [uploaded.path]);
        },
      });
      await refresh();
      if (!outcome.uploadFailed) {
        setAvatar(null);
        setSourceAvatar(null);
      }
      setNotice(profileSaveNotice(
        outcome.uploadFailed
          ? friendlyMediaError(outcome.uploadError, 'Could not upload your picture. Please try again.')
          : null,
      ));
    } catch (saveError) {
      const message = friendlyMediaError(saveError, 'Could not save your profile. Please try again.');
      if (avatarReferenceFailed && avatar) {
        setNotice(profileSaveNotice(message));
      } else {
        setNotice({ tone: 'error', text: message });
      }
    } finally {
      setUploading(false);
      uploadController.current = null;
      setBusy(false);
    }
  };

  const retryPicture = async () => {
    if (!avatar || !backend || !userId) return;
    setNotice(null);
    setBusy(true);
    setUploading(true);
    setUploadProgress(0);
    const client = backend;
    const controller = new AbortController();
    uploadController.current = controller;
    try {
      const outcome = await saveProfileWithAvatar({
        asset: avatar,
        upload: async (selectedAvatar) => {
          const preparedAvatar = await prepareAvatarForUpload(selectedAvatar);
          return await uploadAsset(client, userId, preparedAvatar, 'avatars', {
            signal: controller.signal,
            onProgress: setUploadProgress,
          });
        },
        saveDetails: async () => {},
        setAvatarReference: async (uploaded) => {
          await client.mutation(api.profiles.setAvatar, { key: uploaded.path });
          invalidateAvatarUrl(profile.avatar_url);
        },
        cleanup: async (uploaded) => {
          await deleteMedia(client, 'avatars', [uploaded.path]);
        },
      });
      if (outcome.uploadFailed) {
        setNotice(profileSaveNotice(
          friendlyMediaError(outcome.uploadError, 'Could not upload your picture. Please try again.'),
        ));
        return;
      }
      setAvatar(null);
      setSourceAvatar(null);
      setNotice(profileSaveNotice());
      await refresh();
    } catch (error) {
      setNotice(profileSaveNotice(friendlyMediaError(error, 'Could not upload your picture. Please try again.')));
    } finally {
      setUploading(false);
      uploadController.current = null;
      setBusy(false);
    }
  };

  const removePictureSelection = () => {
    setAvatar(null);
    setSourceAvatar(null);
    setNotice({ tone: 'info', text: 'Picture selection removed.' });
  };

  const updatePrivacy = async (next: boolean) => {
    setNotice(null);
    if (profile?.is_minor && !next) {
      setNotice({ tone: 'error', text: 'Teen accounts cannot be public. Private account stays on.' });
      return;
    }
    if (isDemoMode) {
      setPrivacyChoice(next);
      setNotice({ tone: 'success', text: 'Preview mode: your privacy choice is validated but needs a connected backend to save.' });
      return;
    }
    if (!backend || !userId) {
      setNotice({ tone: 'error', text: 'Log in to change your account privacy.' });
      return;
    }
    setPrivacyBusy(true);
    try {
      await backend.mutation(api.profiles.update, {
        profile_visibility: next ? 'private' : 'public',
      });
      await refresh();
      setPrivacyChoice(next);
      setNotice({ tone: 'success', text: next ? 'Your account is private. New followers need your approval.' : 'Your account is public. People can follow you immediately.' });
    } catch (privacyError) {
      setNotice({ tone: 'error', text: privacyError instanceof Error ? privacyError.message : 'Could not update account privacy.' });
    } finally {
      setPrivacyBusy(false);
    }
  };

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.background }}
      contentContainerStyle={{ width: '100%', maxWidth: 980, alignSelf: 'center', paddingHorizontal: 20, paddingTop: 24, paddingBottom: 80, gap: 18 }}
      showsVerticalScrollIndicator={false}
    >
      <PageHeader
        eyebrow="A little refresh"
        title="Edit profile."
        subtitle="Keep it you. Change what feels right."
        actions={<ClayButton label="Back" variant="ghost" size="sm" icon="arrow-left" onPress={() => router.push('/(tabs)/profile')} />}
      />

      <View style={{ flexDirection: wide ? 'row' : 'column', gap: 18, alignItems: 'flex-start' }}>
        <View style={{ width: wide ? 330 : '100%', gap: 14 }}>
          <ClayCard style={{ padding: 0, overflow: 'hidden' }} radius={28}>
            <View style={{ height: 150, overflow: 'hidden' }}>
              <LinearGradient colors={[colors.accentSoft, colors.mintSoft, colors.peachSoft]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ flex: 1 }} />
              <View style={{ position: 'absolute', width: 120, height: 120, borderRadius: 42, backgroundColor: colors.surface, opacity: 0.35, top: -30, right: -20 }} />
              <View style={{ position: 'absolute', width: 46, height: 46, borderRadius: 16, backgroundColor: colors.butter, top: 24, left: 24, transform: [{ rotate: '9deg' }] }} />
            </View>
            <View style={{ padding: 18, alignItems: 'center', marginTop: -48 }}>
              <PressableScale onPress={() => void chooseAvatar()} accessibilityLabel="Change profile photo">
                <View style={{ position: 'relative' }}>
                  <Avatar
                    uri={avatar?.uri ?? profile.avatar_url}
                    name={displayName || profile.display_name}
                    size={98}
                    ring
                  />
                  <View style={{ position: 'absolute', right: -2, bottom: 0, width: 34, height: 34, borderRadius: 12, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: colors.surface }}>
                    <Feather name="camera" size={14} color={colors.accentContrast} />
                  </View>
                </View>
              </PressableScale>
              <Text style={[type.smallMedium, { color: colors.ink, marginTop: 12 }]}>{displayName || profile.display_name}</Text>
              <Text style={[type.small, { color: colors.muted, fontSize: 10 }]}>@{username || profile.username}</Text>
              <Text style={[type.small, { color: colors.mutedLight, fontSize: 9, marginTop: 10, textAlign: 'center' }]}>
                Tap the photo to choose a new one. JPG, PNG or WEBP up to 5 MB. You can zoom and reposition it before saving.
              </Text>
              {avatar ? (
                <Pressable
                  onPress={() => setCropOpen(true)}
                  accessibilityRole="button"
                  accessibilityLabel="Adjust profile picture crop"
                  style={{ marginTop: 10, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 10, backgroundColor: colors.accentSoft }}
                >
                  <Text style={[type.buttonSmall, { color: colors.accent, fontSize: 10 }]}>Adjust crop</Text>
                </Pressable>
              ) : null}
            </View>
          </ClayCard>

          <ClayCard style={{ padding: 16, backgroundColor: colors.butterSoft }} elevated="soft">
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, marginBottom: 6 }}>
              <Feather name="image" size={13} color={colors.inkSoft} />
              <Text style={[type.smallMedium, { color: colors.inkSoft, fontSize: 11 }]}>Cover image</Text>
            </View>
            <Text style={[type.small, { color: colors.muted, fontSize: 10 }]}>
              A generated clay cover is used for now. Custom cover uploads need a cover_url column in profiles.
            </Text>
          </ClayCard>

          <Text style={[type.small, { color: colors.mutedLight, fontSize: 9, textAlign: 'center' }]}>
            Website, location, and pronouns need additional profile columns. The current schema keeps profiles focused on safety.
          </Text>
        </View>

        <View style={{ flex: 1, width: wide ? undefined : '100%', gap: 14, minWidth: 0 }}>
          <ClayCard style={{ padding: 22 }} elevated="soft">
            <Text style={[type.h3, { color: colors.ink }]}>The basics</Text>
            <Text style={[type.small, { color: colors.muted, marginTop: 3, marginBottom: 16 }]}>How people see you around TachiReel</Text>
            <View style={{ gap: 13 }}>
              <ClayInput label="Display name" value={displayName} onChangeText={setDisplayName} placeholder="Your name" maxLength={60} autoComplete="name" />
              <ClayInput
                label="Username"
                value={username}
                onChangeText={(value) => setUsername(value.toLowerCase().replace(/\s/g, ''))}
                placeholder="your.handle"
                autoCapitalize="none"
                autoCorrect={false}
                icon="at-sign"
                maxLength={30}
              />
              <ClayInput
                label="Bio"
                value={bio}
                onChangeText={setBio}
                placeholder="A little about you"
                multiline
                maxLength={160}
              />
              <View style={{ flexDirection: 'row', justifyContent: 'flex-end' }}>
                <Text style={[type.small, { color: colors.mutedLight, fontSize: 9 }]}>{bio.length}/160</Text>
              </View>
            </View>
          </ClayCard>

          <ClayCard style={{ padding: 22 }} elevated="soft">
            <Text style={[type.h3, { color: colors.ink }]}>Account privacy</Text>
            <Text style={[type.small, { color: colors.muted, marginTop: 3, marginBottom: 12 }]}>
              Public accounts can be followed instantly. Private accounts require your approval first.
            </Text>
            <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
              {([
                { value: false, label: 'Public account', icon: 'globe' as const },
                { value: true, label: 'Private account', icon: 'lock' as const },
              ]).map((option) => {
                const active = isPrivate === option.value;
                const disabled = Boolean(profile?.is_minor && !option.value) || privacyBusy;
                return (
                  <Pressable
                    key={option.label}
                    onPress={() => void updatePrivacy(option.value)}
                    disabled={disabled}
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
            <Text style={[type.small, { color: colors.mutedLight, fontSize: 9, marginTop: 9 }]}>
              {isPrivate
                ? 'Only approved followers can see your posts, Reelyx videos and media. Requests wait in Follow requests.'
                : 'Anyone on TachiReel can follow you and see the posts you choose to share publicly.'}
            </Text>
          </ClayCard>

          <ClayCard style={{ padding: 22 }} elevated="soft">
            <Text style={[type.h3, { color: colors.ink }]}>Account</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 12 }}>
              <View style={{ width: 34, height: 34, borderRadius: 12, backgroundColor: colors.backgroundAlt, alignItems: 'center', justifyContent: 'center' }}>
                <Feather name="mail" size={15} color={colors.muted} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[type.smallMedium, { color: colors.ink }]}>{email ?? 'Email hidden'}</Text>
                <Text style={[type.small, { color: colors.muted, fontSize: 10 }]}>Used to sign in. Change it from Settings.</Text>
              </View>
            </View>
            <Text style={[type.small, { color: colors.mutedLight, fontSize: 9, marginTop: 12 }]}>
              Profile pictures update shortly after saving.
            </Text>
          </ClayCard>

          {notice ? (
            <View style={{ gap: 8 }}>
              <Notice text={notice.text} tone={notice.tone} />
              {notice.retryPicture && avatar ? (
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <ClayButton label="Retry picture" size="sm" onPress={() => void retryPicture()} loading={busy} disabled={busy} />
                  <ClayButton label="Remove" size="sm" variant="ghost" onPress={removePictureSelection} disabled={busy} />
                </View>
              ) : null}
            </View>
          ) : null}

          <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
            {avatar && uploading ? <Text style={[type.small, { color: colors.muted }]}>Uploading picture · {Math.round(uploadProgress * 100)}%</Text> : null}
            <ClayButton label="Save changes" icon="check" loading={busy} disabled={busy} onPress={() => void save()} />
            {uploading ? <ClayButton label="Cancel upload" variant="ghost" onPress={() => uploadController.current?.abort()} /> : null}
            <ClayButton label="Cancel" variant="ghost" onPress={() => router.push('/(tabs)/profile')} />
          </View>
          {notice?.tone === 'success' ? <ClayButton label="Back to profile" variant="secondary" onPress={() => router.push('/(tabs)/profile')} /> : null}
        </View>
      </View>

      <AvatarCropModal
        key={sourceAvatar?.uri ?? avatar?.uri ?? 'no-avatar'}
        visible={cropOpen}
        asset={sourceAvatar ?? avatar as ExpoImagePickerAsset | null}
        onCancel={() => setCropOpen(false)}
        onSave={applyCrop}
      />
    </ScrollView>
  );
}

export function generateMetadata() {
  return privatePageMetadata({
    title: "Edit profile",
    description: "Update your TachiReel display name, handle and bio.",
    path: "/edit-profile",
  });
}
