import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
} from 'react';

import {
  useEmergencyVoiceCall,
  type UseEmergencyVoiceCallResult,
} from '@/hooks/useEmergencyVoiceCall';
import { api } from '@/services/apiClient';
import { realtimeClient } from '@/services/realtime';
import { useAppStore } from '@/stores/appStore';
import { useSettingsStore } from '@/stores/settingsStore';
import type { AssistanceSession, RealtimeEnvelope } from '@/types/emergency';

type EmergencyCallContextValue = UseEmergencyVoiceCallResult & {
  enabled: boolean;
  isInitiator: boolean;
  sessionId: string | null;
  sessionStatus: string | null;
  targetUserId: string | null;
};

const noopAsync = async () => false;
const noop = () => undefined;

const EmergencyCallContext = createContext<EmergencyCallContextValue>({
  callState: 'idle',
  isMuted: false,
  localReady: false,
  remoteReady: false,
  start: noopAsync,
  retry: noopAsync,
  hangup: noop,
  toggleMute: noop,
  handleSignal: async () => undefined,
  enabled: false,
  isInitiator: false,
  sessionId: null,
  sessionStatus: null,
  targetUserId: null,
});

const ACTIVE_CALL_SESSION_STATUSES = new Set(['accepted', 'connecting', 'connected']);

export function EmergencyCallProvider({ children }: { children: ReactNode }) {
  const activeSession = useAppStore((state) => state.activeSession);
  const setActiveSession = useAppStore((state) => state.setActiveSession);
  const upsertSession = useAppStore((state) => state.upsertSession);
  const currentUserId = useSettingsStore((state) => state.userId);

  const targetUserId =
    currentUserId && activeSession
      ? currentUserId === activeSession.blind_user_id
        ? activeSession.assistant_user_id ?? null
        : activeSession.blind_user_id
      : null;
  const isInitiator = Boolean(activeSession && currentUserId === activeSession.blind_user_id);
  const sessionId = activeSession?.id ?? null;
  const sessionStatus = activeSession?.status ?? null;
  const enabled =
    Boolean(sessionId && targetUserId) &&
    ACTIVE_CALL_SESSION_STATUSES.has(activeSession?.status ?? '');

  const handleConnected = useCallback(() => {
    if (!sessionId || activeSession?.status === 'connected') {
      return;
    }

    void api
      .patch<AssistanceSession>(`/assist/sessions/${sessionId}`, { status: 'connected' })
      .then((nextSession) => {
        upsertSession(nextSession);
        if (activeSession?.id === nextSession.id) {
          setActiveSession(nextSession);
        }
      })
      .catch(() => undefined);
  }, [activeSession?.id, activeSession?.status, sessionId, setActiveSession, upsertSession]);

  const voiceCall = useEmergencyVoiceCall({
    enabled,
    sessionId,
    targetUserId,
    isInitiator,
    onConnected: handleConnected,
  });
  const handleSignal = voiceCall.handleSignal;

  useEffect(() => {
    if (!sessionId) {
      return;
    }

    const unsubscribe = realtimeClient.subscribe((event: RealtimeEnvelope) => {
      if (event.session_id !== sessionId) {
        return;
      }

      if (typeof event.type === 'string' && event.type.startsWith('webrtc.')) {
        void handleSignal(event);
      }
    });

    return unsubscribe;
  }, [handleSignal, sessionId]);

  const value = useMemo<EmergencyCallContextValue>(
    () => ({
      ...voiceCall,
      enabled,
      isInitiator,
      sessionId,
      sessionStatus,
      targetUserId,
    }),
    [enabled, isInitiator, sessionId, sessionStatus, targetUserId, voiceCall]
  );

  return <EmergencyCallContext.Provider value={value}>{children}</EmergencyCallContext.Provider>;
}

export function useEmergencyCallController() {
  return useContext(EmergencyCallContext);
}
