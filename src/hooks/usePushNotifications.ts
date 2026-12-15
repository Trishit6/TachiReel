import { useCallback, useEffect, useRef } from 'react';
import { Platform } from 'react-native';
import { useRouter, type Href } from 'expo-router';
import { useMutation } from '../lib/backend';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import { api } from '../lib/backend';
import { useSession } from '../lib/session';
import { setCurrentPushToken } from '../lib/push-token';
import { chatHref, ROUTES } from '../lib/routes';

/**
 * Registers this device for Expo push notifications.
 *
 * Web has no native push path, so the whole flow is skipped there and the
 * bundle only ever calls `expo-notifications` behind `Platform.OS !== 'web'`.
 * Tapping a notification routes to the Inbox, the matching conversation, or
 * the notifications feed depending on the payload the backend attached.
 */

function extractProjectId(): string | undefined {
  const extra = Constants.expoConfig?.extra as
    | { eas?: { projectId?: string } }
    | undefined;
  return extra?.eas?.projectId ?? Constants.easConfig?.projectId ?? undefined;
}

function routeForPushData(
  data: Record<string, unknown>,
  push: (href: Href) => void,
): void {
  const kind = typeof data.kind === 'string' ? data.kind : '';
  const target = typeof data.target === 'string' ? data.target : '';
  if (kind === 'call') {
    // The incoming-call overlay is driven by the active-call query; opening the
    // Inbox is enough to put the user in a place where it can be answered.
    push(ROUTES.inbox);
    return;
  }
  if (
    target &&
    (kind === 'message' || kind === 'shared_post' || kind === 'shared_reel')
  ) {
    push(chatHref(target));
    return;
  }
  push(ROUTES.notifications);
}

export function usePushNotifications(): void {
  const router = useRouter();
  const session = useSession();
  const { userId } = session;
  const registerToken = useMutation(api.pushTokens.registerPushToken);
  const userIdRef = useRef<string | null>(null);
  const lastHandledResponseRef = useRef<string | null>(null);

  const routePush = useCallback(
    (data: unknown) => {
      if (!userIdRef.current || !data || typeof data !== 'object') return;
      routeForPushData(data as Record<string, unknown>, (href) => {
        router.push(href);
      });
    },
    [router],
  );

  useEffect(() => {
    userIdRef.current = userId;
  }, [userId]);

  // Handler + Android channel are configured even before sign-in so a
  // notification that arrives during a cold start renders properly.
  useEffect(() => {
    if (Platform.OS === 'web') return;
    let active = true;
    void import('expo-notifications')
      .then(({ AndroidImportance, ...Notifications }) => {
        if (!active) return;
        Notifications.setNotificationHandler({
          handleNotification: async () => ({
            shouldShowBanner: true,
            shouldShowList: true,
            shouldPlaySound: false,
            shouldSetBadge: false,
          }),
        });
        if (Platform.OS === 'android') {
          void Notifications.setNotificationChannelAsync('default', {
            name: 'TachiReel',
            importance: AndroidImportance.HIGH,
            vibrationPattern: [0, 250, 250, 250],
            lightColor: '#657457',
          }).catch(() => undefined);
        }
      })
      .catch((error: unknown) => {
        console.warn('Push notifications are not available on this device.', error);
      });
    return () => {
      active = false;
    };
  }, []);

  // Register (or refresh) this device's token for the signed-in account.
  useEffect(() => {
    if (Platform.OS === 'web' || !userId) return;
    let active = true;

    void (async () => {
      try {
        if (!Device.isDevice) return;
        const Notifications = await import('expo-notifications');

        const existing = await Notifications.getPermissionsAsync();
        let status = existing.status;
        if (status !== 'granted') {
          status = (await Notifications.requestPermissionsAsync()).status;
        }
        if (status !== 'granted' || !active) return;

        const projectId = extractProjectId();
        const result = await Notifications.getExpoPushTokenAsync(
          projectId ? { projectId } : undefined,
        );
        if (!active) return;

        const token = result.data;
        if (!token) return;
        setCurrentPushToken(token);
        await registerToken({
          token,
          platform: Platform.OS === 'ios' ? 'ios' : 'android',
        });
      } catch (error) {
        // Push is optional; an emulator, missing project id, or declined
        // permission must never break the rest of the app.
        console.warn('Push notifications are not available on this device.', error);
      }
    })();

    return () => {
      active = false;
    };
  }, [registerToken, userId]);

  // Route notification taps, including the response that launched the app.
  useEffect(() => {
    if (Platform.OS === 'web' || !userId) return;
    let active = true;

    let removeSubscription = () => {};
    void import('expo-notifications')
      .then((Notifications) => {
        if (!active) return;
        const subscription = Notifications.addNotificationResponseReceivedListener(
          (response) => {
            const identifier = response.notification.request.identifier;
            if (lastHandledResponseRef.current === identifier) return;
            lastHandledResponseRef.current = identifier;
            routePush(response.notification.request.content.data);
          },
        );
        removeSubscription = () => subscription.remove();
        return Notifications.getLastNotificationResponseAsync();
      })
      .then((response) => {
        if (!active || !response) return;
        const identifier = response.notification.request.identifier;
        if (lastHandledResponseRef.current === identifier) return;
        lastHandledResponseRef.current = identifier;
        // Give expo-router one frame to finish mounting on a cold start.
        setTimeout(() => {
          if (active) routePush(response.notification.request.content.data);
        }, 400);
      })
      .catch(() => undefined);

    return () => {
      active = false;
      removeSubscription();
    };
  }, [routePush, userId]);
}
