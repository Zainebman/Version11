import Constants from 'expo-constants';
import { Platform } from 'react-native';

import type { RealtimeEnvelope } from '@/types/emergency';

export type UseEmergencyVoiceCallOptions = {
  enabled: boolean;
  sessionId: string | null;
  targetUserId: string | null;
  isInitiator: boolean;
  onConnected?: () => void;
  onEnded?: (reason: 'failed' | 'ended' | 'disconnected') => void;
};

export type UseEmergencyVoiceCallResult = {
  callState: 'idle' | 'preparing' | 'waiting' | 'ringing' | 'connecting' | 'connected' | 'failed' | 'ended';
  isMuted: boolean;
  localReady: boolean;
  remoteReady: boolean;
  start: () => Promise<boolean>;
  retry: () => Promise<boolean>;
  hangup: () => void;
  toggleMute: () => void;
  handleSignal: (payload: RealtimeEnvelope) => Promise<void>;
};

type UseEmergencyVoiceCallHook = (
  options: UseEmergencyVoiceCallOptions
) => UseEmergencyVoiceCallResult;

const resolvedHook =
  Platform.OS === 'web' || Constants.executionEnvironment === 'storeClient'
    ? // eslint-disable-next-line @typescript-eslint/no-require-imports
      (require('./useEmergencyVoiceCall.web') as { useEmergencyVoiceCall: UseEmergencyVoiceCallHook })
        .useEmergencyVoiceCall
    : // eslint-disable-next-line @typescript-eslint/no-require-imports
      (require('./useEmergencyVoiceCall.native') as { useEmergencyVoiceCall: UseEmergencyVoiceCallHook })
        .useEmergencyVoiceCall;

export const useEmergencyVoiceCall: UseEmergencyVoiceCallHook = (options) => resolvedHook(options);
