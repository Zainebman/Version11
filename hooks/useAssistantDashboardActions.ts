import { useCallback, useMemo, useState } from 'react';

import { hapticFeedback } from '@/services/accessibility';
import { api } from '@/services/apiClient';
import { useAppStore } from '@/stores/appStore';
import type {
  AlertDismissResponse,
  AssistanceSession,
  EmergencyAlert,
  EmergencyCallClearResponse,
} from '@/types/emergency';

function addPendingId(current: string[], id: string): string[] {
  return current.includes(id) ? current : [...current, id];
}

function removePendingId(current: string[], id: string): string[] {
  return current.filter((currentId) => currentId !== id);
}

export function useAssistantDashboardActions() {
  const removeAlert = useAppStore((state) => state.removeAlert);
  const upsertAlert = useAppStore((state) => state.upsertAlert);
  const removeSession = useAppStore((state) => state.removeSession);
  const upsertSession = useAppStore((state) => state.upsertSession);
  const setActiveSession = useAppStore((state) => state.setActiveSession);
  const setIncomingEmergency = useAppStore((state) => state.setIncomingEmergency);
  const [dismissingAlertIds, setDismissingAlertIds] = useState<string[]>([]);
  const [clearingCallIds, setClearingCallIds] = useState<string[]>([]);

  const dismissAlert = useCallback(
    async (alert: EmergencyAlert) => {
      const snapshot = useAppStore.getState();
      const shouldRestoreIncoming = snapshot.incomingEmergency?.alert.id === alert.id;

      setDismissingAlertIds((current) => addPendingId(current, alert.id));
      removeAlert(alert.id);
      if (shouldRestoreIncoming) {
        setIncomingEmergency(null);
      }

      try {
        const response = await api.patch<AlertDismissResponse>(`/alerts/${alert.id}/dismiss`, {});
        await hapticFeedback('success');
        return response;
      } catch (error) {
        upsertAlert(alert);
        if (shouldRestoreIncoming) {
          setIncomingEmergency(snapshot.incomingEmergency);
        }
        throw error;
      } finally {
        setDismissingAlertIds((current) => removePendingId(current, alert.id));
      }
    },
    [removeAlert, setIncomingEmergency, upsertAlert]
  );

  const clearEmergencyCall = useCallback(
    async (session: AssistanceSession) => {
      const snapshot = useAppStore.getState();
      const linkedAlerts = snapshot.alerts.filter((alert) => alert.session_id === session.id);
      const shouldRestoreActiveSession = snapshot.activeSession?.id === session.id;
      const shouldRestoreIncoming =
        snapshot.incomingEmergency?.session?.id === session.id ||
        snapshot.incomingEmergency?.alert.session_id === session.id;

      setClearingCallIds((current) => addPendingId(current, session.id));
      removeSession(session.id);
      for (const alert of linkedAlerts) {
        removeAlert(alert.id);
      }
      if (shouldRestoreIncoming) {
        setIncomingEmergency(null);
      }

      try {
        const response = await api.patch<EmergencyCallClearResponse>(
          `/assist/sessions/${session.id}/clear`,
          {}
        );
        await hapticFeedback('success');
        return response;
      } catch (error) {
        upsertSession(session);
        for (const alert of linkedAlerts) {
          upsertAlert(alert);
        }
        if (shouldRestoreActiveSession) {
          setActiveSession(snapshot.activeSession);
        }
        if (shouldRestoreIncoming) {
          setIncomingEmergency(snapshot.incomingEmergency);
        }
        throw error;
      } finally {
        setClearingCallIds((current) => removePendingId(current, session.id));
      }
    },
    [removeAlert, removeSession, setActiveSession, setIncomingEmergency, upsertAlert, upsertSession]
  );

  return {
    clearEmergencyCall,
    clearingCallIds: useMemo(() => new Set(clearingCallIds), [clearingCallIds]),
    dismissAlert,
    dismissingAlertIds: useMemo(() => new Set(dismissingAlertIds), [dismissingAlertIds]),
  };
}
