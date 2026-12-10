import { useEffect, useState } from 'react';
import { useAuth } from '@clerk/expo';
import { Image, type ImageProps } from 'expo-image';
import { isPrivateMediaUrl } from '../lib/media';

type Props = Omit<ImageProps, 'source'> & {
  uri?: string | null;
};

export function MediaImage({ uri, ...props }: Props) {
  const { getToken, isLoaded, isSignedIn } = useAuth();
  const [authorizedUri, setAuthorizedUri] = useState<{ uri: string; authorization: string } | null>(null);

  useEffect(() => {
    let active = true;
    if (!uri || !isPrivateMediaUrl(uri) || !isLoaded || !isSignedIn) return;

    void getToken({ template: 'convex' })
      .then((token) => {
        if (active && token) setAuthorizedUri({ uri, authorization: `Bearer ${token}` });
      })
      .catch((error: unknown) => {
        console.error('Could not authorize private media image.', error);
      });
    return () => {
      active = false;
    };
  }, [getToken, isLoaded, isSignedIn, uri]);

  const protectedSource = Boolean(uri && isPrivateMediaUrl(uri));
  const authorization =
    isLoaded && isSignedIn && authorizedUri && authorizedUri.uri === uri
      ? authorizedUri.authorization
      : null;
  const source =
    uri && (!protectedSource || authorization)
      ? {
          uri,
          ...(authorization ? { headers: { Authorization: authorization } } : {}),
        }
      : null;
  return <Image {...props} source={source} />;
}
