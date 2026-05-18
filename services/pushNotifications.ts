import Constants from 'expo-constants';
import * as Device from 'expo-device';
import { Platform } from 'react-native';

import { api } from './apiClient';

let registeredToken: string | null = null;
let notificationsModulePromise: Promise<typeof import('expo-notifications') | null> | null = null;
let notificationHandlerConfigured = false;

export type EmergencyNotificationTarget = {
  alertId: string | null;
  sessionId: string | null;
  type: string | null;
  riskLevel: string | null;
};

type NotificationLike = {
  request?: {
    content?: {
      data?: Record<string, unknown> | null;
    } | null;
  } | null;
};

const isExpoGo = Constants.executionEnvironment === 'storeClient';

function resolveProjectId(): string | null {
  const easProjectId =
    Constants.easConfig?.projectId ??
    Constants.expoConfig?.extra?.eas?.projectId ??
    null;

  return typeof easProjectId === 'string' && easProjectId.trim().length > 0
    ? easProjectId
    : null;
}

function readStringValue(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value : null;
}

async function loadNotificationsModule(): Promise<typeof import('expo-notifications') | null> {
  if (isExpoGo) {
    return null;
  }

  if (!notificationsModulePromise) {
    notificationsModulePromise = import('expo-notifications').catch(() => null);
  }

  return notificationsModulePromise;
}

async function ensureNotificationHandlerConfigured() {
  const Notifications = await loadNotificationsModule();
  if (!Notifications) {
    return null;
  }

  if (!notificationHandlerConfigured) {
    Notifications.setNotificationHandler({
      handleNotification: async () => ({
        shouldPlaySound: true,
        shouldSetBadge: false,
        shouldShowBanner: true,
        shouldShowList: true,
      }),
    });
    notificationHandlerConfigured = true;
  }

  return Notifications;
}

function extractTarget(notification: NotificationLike): EmergencyNotificationTarget {
  const data = notification.request?.content?.data ?? {};
  return {
    alertId: readStringValue(data.alert_id),
    sessionId: readStringValue(data.session_id),
    type: readStringValue(data.type),
    riskLevel: readStringValue(data.risk_level),
  };
}

async function configureAndroidChannel(Notifications: typeof import('expo-notifications')) {
  if (Platform.OS !== 'android') {
    return;
  }

  await Notifications.setNotificationChannelAsync('emergency', {
    name: 'Emergency alerts',
    importance: Notifications.AndroidImportance.MAX,
    vibrationPattern: [0, 300, 120, 300],
    sound: 'default',
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
  });
}

export async function registerDeviceForPushNotifications(): Promise<string | null> {
  if (isExpoGo || !Device.isDevice) {
    return null;
  }

  const Notifications = await ensureNotificationHandlerConfigured();
  if (!Notifications) {
    return null;
  }

  await configureAndroidChannel(Notifications);

  const projectId = resolveProjectId();
  if (!projectId) {
    return null;
  }

  const currentPermissions = await Notifications.getPermissionsAsync();
  let finalStatus = currentPermissions.status;

  if (finalStatus !== 'granted') {
    const requestResult = await Notifications.requestPermissionsAsync();
    finalStatus = requestResult.status;
  }

  if (finalStatus !== 'granted') {
    return null;
  }

  const response = await Notifications.getExpoPushTokenAsync({ projectId });
  return response.data ?? null;
}

export async function ensurePushTokenRegistered(): Promise<string | null> {
  const token = await registerDeviceForPushNotifications();
  if (!token || token === registeredToken) {
    return token;
  }

  await api.post('/push/register-token', { token });
  registeredToken = token;
  return token;
}

export function subscribeToEmergencyNotifications(
  handler: (target: EmergencyNotificationTarget, interaction: 'received' | 'response') => void
): () => void {
  let cancelled = false;
  let receivedSubscription: { remove: () => void } | null = null;
  let responseSubscription: { remove: () => void } | null = null;

  void ensureNotificationHandlerConfigured()
    .then((Notifications) => {
      if (!Notifications || cancelled) {
        return;
      }

      receivedSubscription = Notifications.addNotificationReceivedListener((notification) => {
        handler(extractTarget(notification), 'received');
      });

      responseSubscription = Notifications.addNotificationResponseReceivedListener(
        (notificationResponse) => {
          handler(extractTarget(notificationResponse.notification), 'response');
        }
      );
    })
    .catch(() => undefined);

  return () => {
    cancelled = true;
    receivedSubscription?.remove();
    responseSubscription?.remove();
  };
}
