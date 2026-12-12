export type ProfileSaveNotice = {
  tone: 'info' | 'success' | 'warning' | 'error';
  text: string;
  retryPicture?: boolean;
};

export function profileSaveNotice(pictureFailure?: string | null): ProfileSaveNotice {
  return pictureFailure
    ? {
        tone: 'warning',
        text: `Your changes were saved, but we couldn't upload your picture. ${pictureFailure}`,
        retryPicture: true,
      }
    : { tone: 'success', text: 'Profile updated. Your corner looks good.' };
}

export async function saveProfileWithAvatar<Asset, Uploaded>(options: {
  asset: Asset | null;
  upload: (asset: Asset) => Promise<Uploaded>;
  saveDetails: () => Promise<void>;
  setAvatarReference: (uploaded: Uploaded) => Promise<void>;
  cleanup: (uploaded: Uploaded) => Promise<void>;
}): Promise<{ uploaded: Uploaded | null; uploadFailed: boolean; uploadError: unknown }> {
  let uploaded!: Uploaded;
  let hasUpload = false;
  let uploadFailed = false;
  let uploadError: unknown = null;

  if (options.asset !== null) {
    try {
      uploaded = await options.upload(options.asset);
      hasUpload = true;
    } catch (error) {
      uploadFailed = true;
      uploadError = error;
    }
  }

  try {
    await options.saveDetails();
  } catch (error) {
    if (hasUpload) {
      try {
        await options.cleanup(uploaded);
      } catch (cleanupError) {
        throw new AggregateError(
          [error, cleanupError],
          'Profile details failed to save and the uploaded picture could not be removed.',
        );
      }
    }
    throw error;
  }

  if (hasUpload) {
    try {
      await options.setAvatarReference(uploaded);
    } catch (error) {
      try {
        await options.cleanup(uploaded);
      } catch (cleanupError) {
        throw new AggregateError(
          [error, cleanupError],
          'The picture could not be saved to the profile or removed from storage.',
        );
      }
      throw error;
    }
  }

  return { uploaded: hasUpload ? uploaded : null, uploadFailed, uploadError };
}
