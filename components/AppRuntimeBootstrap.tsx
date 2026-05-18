import { useEffect } from 'react';
import { router } from 'expo-router';

import { hapticFeedback, speak } from '@/services/accessibility';
import { API_BASE_URL, API_BASE_URL_DIAGNOSTICS, api } from '@/services/apiClient';
import { describeEmergencyCallError, logEmergencyCallDebug } from '@/services/emergencyCallDebug';
import {
  getStoredEmergencyTrackingContext,
  refreshEmergencyTrackingAuth,
  restoreEmergencyLocationTrackingIfNeeded,
  stopEmergencyLocationTracking,
} from '@/services/emergencyLocationTracking';
import {
  ensurePushTokenRegistered,
  subscribeToEmergencyNotifications,
  type EmergencyNotificationTarget,
} from '@/services/pushNotifications';
import { realtimeClient } from '@/services/realtime';
import { useAppStore } from '@/stores/appStore';
import { hasAuthenticatedSession, useAuthStore } from '@/stores/authStore';
import { useDashboardPreferencesStore } from '@/stores/dashboardPreferencesStore';
import { useSettingsStore } from '@/stores/settingsStore';
import type { AssistanceSession, RealtimeEnvelope } from '@/types/emergency';

const FINAL_SESSION_STATUSES = new Set(['ended', 'cancelled', 'failed']);

function openSessionRoute(sessionId: string) {
  router.push(`/assist/session?sessionId=${encodeURIComponent(sessionId)}` as any);
}

function applySessionLocationFromEvent(session: AssistanceSession, event: RealtimeEnvelope): AssistanceSession {
  return {
    ...session,
    latitude: typeof event.latitude === 'number' ? event.latitude : session.latitude,
    longitude: typeof event.longitude === 'number' ? event.longitude : session.longitude,
    location_accuracy:
      typeof event.accuracy === 'number' ? event.accuracy : session.location_accuracy,
    last_location_at:
      typeof event.timestamp === 'string' ? event.timestamp : session.last_location_at,
  };
}

function buildIncomingEmergencyFromNotification(target: EmergencyNotificationTarget) {
  if (!target.sessionId) {
    return null;
  }

  const riskLevel: 'LOW' | 'MEDIUM' | 'HIGH' =
    target.riskLevel === 'LOW' || target.riskLevel === 'MEDIUM' || target.riskLevel === 'HIGH'
      ? target.riskLevel
      : 'HIGH';

  return {
    alert: {
      id: target.alertId ?? `notification-${target.sessionId}`,
      blind_user_id: '',
      assistant_user_id: null,
      session_id: target.sessionId,
      alert_type: 'sos',
      risk_level: riskLevel,
      status: 'created',
      contacts_notified: 0,
      contacts_failed: 0,
      assistant_notified: true,
      created_at: new Date().toISOString(),
      trigger_source: 'button',
    },
    session: {
      id: target.sessionId,
      blind_user_id: '',
      assistant_user_id: null,
      status: 'pending',
      session_type: 'emergency',
      created_at: new Date().toISOString(),
    },
    source: 'push' as const,
    received_at: new Date().toISOString(),
  };
}

export function AppRuntimeBootstrap() {
  const authHydrated = useAuthStore((state) => state.hasHydrated);
  const accessToken = useAuthStore((state) => state.accessToken);
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
  const sessionVerified = useAuthStore((state) => state.sessionVerified);
  const role = useAuthStore((state) => state.role);
  const language = useSettingsStore((state) => state.settings.language);
  const sessionReady = hasAuthenticatedSession({
    accessToken,
    hasHydrated: authHydrated,
    isAuthenticated,
    sessionVerified,
  });

  useEffect(() => {
    if (!__DEV__) {
      return;
    }

    let cancelled = false;
    const healthUrl = `${API_BASE_URL}/health`;

    logEmergencyCallDebug({
      scope: 'network',
      message: 'Resolved client network configuration',
      data: {
        ...API_BASE_URL_DIAGNOSTICS,
        healthUrl,
      },
    });

    void (async () => {
      try {
        const response = await fetch(healthUrl, {
          method: 'GET',
        });
        const payload = await response
          .json()
          .catch(() => null);

        if (cancelled) {
          return;
        }

        logEmergencyCallDebug({
          level: response.ok ? 'info' : 'warn',
          scope: 'network',
          message: response.ok
            ? 'Local API health check succeeded'
            : 'Local API health check returned a non-success status',
          data: {
            healthUrl,
            status: response.status,
            payload: payload ?? undefined,
          },
        });
      } catch (error) {
        if (cancelled) {
          return;
        }

        logEmergencyCallDebug({
          level: 'warn',
          scope: 'network',
          message: 'Local API health check failed before login',
          data: {
            healthUrl,
            ...describeEmergencyCallError(error),
          },
        });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!sessionReady || !accessToken) {
      realtimeClient.disconnect();
      return;
    }

    realtimeClient.connect(accessToken);
    if (role !== 'assistant') {
      void (async () => {
        const storedContext = await getStoredEmergencyTrackingContext();
        if (!storedContext) {
          return;
        }

        try {
          const session = await api.get<AssistanceSession>(`/assist/sessions/${storedContext.sessionId}`);
          useAppStore.getState().upsertSession(session);
          useAppStore.getState().setActiveSession(session);

          if (FINAL_SESSION_STATUSES.has(session.status)) {
            await stopEmergencyLocationTracking(session.id);
            return;
          }

          await refreshEmergencyTrackingAuth(accessToken);
          await restoreEmergencyLocationTrackingIfNeeded();
        } catch {
          await stopEmergencyLocationTracking(storedContext.sessionId);
        }
      })();
    }

    return () => {
      realtimeClient.disconnect();
    };
  }, [accessToken, role, sessionReady]);

  useEffect(() => {
    if (!sessionReady) {
      return;
    }

    void ensurePushTokenRegistered().catch(() => undefined);
  }, [sessionReady]);

  useEffect(() => {
    if (!sessionReady) {
      return;
    }

    const handleRealtime = (event: RealtimeEnvelope) => {
      const appStore = useAppStore.getState();

      if (event.type === 'alert.dismissed' && event.alert_id) {
        appStore.removeAlert(event.alert_id);
        if (appStore.incomingEmergency?.alert.id === event.alert_id) {
          appStore.clearIncomingEmergency();
        }
        return;
      }

      if (event.type === 'emergency.cleared' && event.call_id) {
        appStore.removeSession(event.call_id);
        for (const alertId of event.alert_ids ?? []) {
          if (typeof alertId === 'string') {
            appStore.removeAlert(alertId);
          }
        }
        if (
          appStore.incomingEmergency?.session?.id === event.call_id ||
          appStore.incomingEmergency?.alert.session_id === event.call_id
        ) {
          appStore.clearIncomingEmergency();
        }
        appStore.setEmergencyActive(false);
        return;
      }

      if (event.alert) {
        const currentUserId = useSettingsStore.getState().userId;
        const alertIsHidden = currentUserId
          ? useDashboardPreferencesStore.getState().isAlertHiddenForUser(currentUserId, event.alert.id)
          : false;

        if (!alertIsHidden) {
          appStore.upsertAlert(event.alert);
        }
      }

      if (event.session) {
        appStore.upsertSession(event.session);

        const activeSession = useAppStore.getState().activeSession;
        if (
          !activeSession ||
          activeSession.id === event.session.id ||
          FINAL_SESSION_STATUSES.has(activeSession.status)
        ) {
          appStore.setActiveSession(event.session);
        }

        if (FINAL_SESSION_STATUSES.has(event.session.status)) {
          appStore.setEmergencyActive(false);
          if (event.session.session_type === 'emergency') {
            void stopEmergencyLocationTracking(event.session.id);
          }
        }
      }

      if (event.type === 'location.update' && event.session_id) {
        const current = useAppStore
          .getState()
          .sessions.find((session) => session.id === event.session_id);

        if (current) {
          const nextSession = applySessionLocationFromEvent(current, event);
          appStore.upsertSession(nextSession);

          if (useAppStore.getState().activeSession?.id === nextSession.id) {
            appStore.setActiveSession(nextSession);
          }
        }
      }

      if (event.type === 'emergency.created' && role === 'assistant' && event.alert && event.session) {
        appStore.setIncomingEmergency({
          alert: event.alert,
          session: event.session,
          source: 'realtime',
          received_at: new Date().toISOString(),
        });
        void hapticFeedback('warning');
        void speak('emergency.assistantIncoming', language);
      }

      if (
        (event.type === 'emergency.accepted' || event.type === 'alert.acknowledged') &&
        role !== 'assistant'
      ) {
        void hapticFeedback('success');
        void speak('emergency.assistantAccepted', language);
      }
    };

    const unsubscribe = realtimeClient.subscribe(handleRealtime);
    return unsubscribe;
  }, [language, role, sessionReady]);

  useEffect(() => {
    if (!sessionReady) {
      return;
    }

    return subscribeToEmergencyNotifications((target, interaction) => {
      const incoming = buildIncomingEmergencyFromNotification(target);
      if (role === 'assistant' && incoming) {
        useAppStore.getState().setIncomingEmergency(incoming);
      }

      if (interaction === 'response' && target.sessionId) {
        openSessionRoute(target.sessionId);
      }
    });
  }, [role, sessionReady]);

  return null;
}
