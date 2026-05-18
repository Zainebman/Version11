import { useCallback, useState } from 'react';

import type { RealtimeEnvelope } from '@/types/emergency';

type UseEmergencyVoiceCallOptions = {
  enabled: boolean;
  sessionId: string | null;
  targetUserId: string | null;
  isInitiator: boolean;
  onConnected?: () => void;
  onEnded?: (reason: 'failed' | 'ended' | 'disconnected') => void;
};

export function useEmergencyVoiceCall(_options: UseEmergencyVoiceCallOptions) {
  const [isMuted, setIsMuted] = useState(false);

  const toggleMute = useCallback(() => {
    setIsMuted((current) => !current);
  }, []);

  return {
    callState: 'idle' as const,
    isMuted,
    localReady: false,
    remoteReady: false,
    start: async () => false,
    retry: async () => false,
    hangup: () => undefined,
    toggleMute,
    handleSignal: async (_payload: RealtimeEnvelope) => undefined,
  };
}
