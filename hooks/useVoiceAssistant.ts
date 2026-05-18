import { useTranslation } from '@/i18n/LanguageContext';
import { hapticFeedback, speak, stopSpeaking } from '@/services/accessibility';
import {
  requestVoiceAssistantReply,
  type VoiceAssistantHistoryMessage,
  type VoiceAssistantLanguage,
  type VoiceAssistantReply,
} from '@/services/voiceAssistant';
import { useSettingsStore } from '@/stores/settingsStore';
import {
  AudioQuality,
  IOSOutputFormat,
  createAudioPlayer,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
  useAudioPlayerStatus,
  useAudioRecorderState,
  type RecordingOptions,
  type RecordingStatus,
} from 'expo-audio';
import { Directory, File, Paths } from 'expo-file-system';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Linking } from 'react-native';

const MIN_RECORDED_AUDIO_BYTES = 100;
const VOICE_ASSISTANT_CACHE_DIR = new Directory(Paths.cache, 'voice-assistant');
const PLAYBACK_START_TIMEOUT_MS = 2000;
const PLAYBACK_START_POLL_INTERVAL_MS = 200;
const MIME_TYPE_EXTENSIONS: Record<string, string> = {
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/mp4': 'm4a',
  'audio/m4a': 'm4a',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/aac': 'aac',
  'audio/webm': 'webm',
  'audio/ogg': 'ogg',
  'audio/flac': 'flac',
};

type ManagedAudioPlayer = ReturnType<typeof createAudioPlayer>;

const VOICE_ASSISTANT_RECORDING_OPTIONS: RecordingOptions = {
  extension: '.m4a',
  sampleRate: 16000,
  numberOfChannels: 1,
  bitRate: 64000,
  android: {
    extension: '.m4a',
    outputFormat: 'mpeg4',
    audioEncoder: 'aac',
  },
  ios: {
    extension: '.m4a',
    sampleRate: 16000,
    outputFormat: IOSOutputFormat.MPEG4AAC,
    audioQuality: AudioQuality.HIGH,
    linearPCMBitDepth: 16,
    linearPCMIsBigEndian: false,
    linearPCMIsFloat: false,
  },
  web: {
    mimeType: 'audio/webm',
    bitsPerSecond: 64000,
  },
};

export type VoiceAssistantMessage = {
  createdAt: number;
  id: string;
  language: VoiceAssistantLanguage;
  role: 'user' | 'assistant';
  text: string;
};

export type UseVoiceAssistantResult = {
  activeLanguage: VoiceAssistantLanguage;
  clearConversation: () => Promise<void>;
  conversation: VoiceAssistantMessage[];
  error: string | null;
  isLoading: boolean;
  isPlaying: boolean;
  isRecording: boolean;
  processingMs: number | null;
  recorderDurationMillis: number;
  setActiveLanguage: (language: VoiceAssistantLanguage) => void;
  startRecording: () => Promise<void>;
  statusMessage: string;
  stopPlayback: () => Promise<void>;
  stopRecording: () => Promise<void>;
};

function getPlaybackExtension(mimeType: string): string {
  return MIME_TYPE_EXTENSIONS[mimeType.toLowerCase()] || 'mp3';
}

async function ensureCacheDirectory(): Promise<void> {
  if (!VOICE_ASSISTANT_CACHE_DIR.exists) {
    VOICE_ASSISTANT_CACHE_DIR.create({
      idempotent: true,
      intermediates: true,
    });
  }
}

function createMessageId(role: 'user' | 'assistant'): string {
  return `${role}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Some Android builds do not throw when media playback never actually starts.
async function waitForPlaybackStart(player: ManagedAudioPlayer): Promise<boolean> {
  const attempts = Math.max(
    1,
    Math.ceil(PLAYBACK_START_TIMEOUT_MS / PLAYBACK_START_POLL_INTERVAL_MS)
  );

  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const status = player.currentStatus;
    if (status.playing || status.currentTime > 0) {
      return true;
    }

    await wait(PLAYBACK_START_POLL_INTERVAL_MS);
  }

  const finalStatus = player.currentStatus;
  return finalStatus.playing || finalStatus.currentTime > 0;
}

export function useVoiceAssistant(): UseVoiceAssistantResult {
  const { t } = useTranslation();
  const appLanguage = useSettingsStore((state) => state.settings.language);
  const [activeLanguage, setActiveLanguage] = useState<VoiceAssistantLanguage>(appLanguage);
  const [conversation, setConversation] = useState<VoiceAssistantMessage[]>([]);
  const [isRecording, setIsRecording] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string>(t('voiceAssistant.ready'));
  const [error, setError] = useState<string | null>(null);
  const [processingMs, setProcessingMs] = useState<number | null>(null);
  const [isFallbackSpeaking, setIsFallbackSpeaking] = useState(false);
  const cachedReplyFileRef = useRef<File | null>(null);
  const conversationRef = useRef<VoiceAssistantMessage[]>([]);
  const latestRecorderStatusRef = useRef<RecordingStatus | null>(null);

  const handleRecorderStatus = useCallback((status: RecordingStatus) => {
    latestRecorderStatusRef.current = status;
    if (__DEV__) {
      console.log('[voice-assistant] recorder status', status);
    }
  }, []);

  const recorder = useAudioRecorder(VOICE_ASSISTANT_RECORDING_OPTIONS, handleRecorderStatus);
  const recorderState = useAudioRecorderState(recorder);
  const [player, setPlayer] = useState(() =>
    createAudioPlayer(null, {
      updateInterval: 250,
      downloadFirst: true,
    })
  );
  const playerRef = useRef(player);
  const playerPendingRemovalRef = useRef<typeof player | null>(null);
  const playerStatus = useAudioPlayerStatus(player);

  useEffect(() => {
    playerRef.current = player;
  }, [player]);

  useEffect(() => {
    const previousPlayer = playerPendingRemovalRef.current;
    if (!previousPlayer || previousPlayer === player) {
      return;
    }

    playerPendingRemovalRef.current = null;
    try {
      previousPlayer.remove();
    } catch {
      // Best effort cleanup.
    }
  }, [player]);

  const createReplyPlayer = useCallback((source: string) => {
    return createAudioPlayer(source, {
      updateInterval: 250,
      downloadFirst: true,
    });
  }, []);

  const setConversationState = useCallback(
    (updater: VoiceAssistantMessage[] | ((current: VoiceAssistantMessage[]) => VoiceAssistantMessage[])) => {
      setConversation((current) => {
        const next =
          typeof updater === 'function'
            ? (updater as (current: VoiceAssistantMessage[]) => VoiceAssistantMessage[])(current)
            : updater;
        conversationRef.current = next;
        return next;
      });
    },
    []
  );

  useEffect(() => {
    if (
      !conversation.length &&
      !error &&
      !isLoading &&
      !isRecording &&
      !playerStatus.playing &&
      !isFallbackSpeaking
    ) {
      setStatusMessage(t('voiceAssistant.ready'));
    }
  }, [conversation.length, error, isFallbackSpeaking, isLoading, isRecording, playerStatus.playing, t]);

  useEffect(() => {
    if (playerStatus.playing) {
      setStatusMessage(t('voiceAssistant.speaking'));
      return;
    }

    if (playerStatus.didJustFinish && !isLoading && !isRecording && conversationRef.current.length > 0) {
      setStatusMessage(t('voiceAssistant.replyReady'));
    }
  }, [conversation.length, isLoading, isRecording, playerStatus.didJustFinish, playerStatus.playing, t]);

  useEffect(() => {
    if (isFallbackSpeaking) {
      setStatusMessage(t('voiceAssistant.speaking'));
    }
  }, [isFallbackSpeaking, t]);

  const cleanupCachedReplyFile = useCallback(async () => {
    const cachedReplyFile = cachedReplyFileRef.current;
    cachedReplyFileRef.current = null;
    if (!cachedReplyFile?.exists) {
      return;
    }

    try {
      cachedReplyFile.delete();
    } catch {
      // Best effort cleanup.
    }
  }, []);

  const setPlaybackAudioMode = useCallback(async () => {
    await setAudioModeAsync({
      allowsRecording: false,
      interruptionMode: 'duckOthers',
      playsInSilentMode: true,
      shouldPlayInBackground: false,
      shouldRouteThroughEarpiece: false,
    });
  }, []);

  const stopPlayback = useCallback(async () => {
    stopSpeaking();
    setIsFallbackSpeaking(false);
    const activePlayer = playerRef.current;

    try {
      activePlayer.pause();
    } catch {
      // Player may already be idle.
    }

    try {
      await activePlayer.seekTo(0);
    } catch {
      // Some platforms fail if nothing was loaded yet.
    }

    if (!isLoading && !isRecording) {
      setStatusMessage(
        conversationRef.current.length > 0
          ? t('voiceAssistant.replyReady')
          : t('voiceAssistant.ready')
      );
    }
  }, [isLoading, isRecording, t]);

  const buildInlinePlaybackUri = useCallback(
    async (audioBase64: string, mimeType: string): Promise<string> => {
      await ensureCacheDirectory();
      await cleanupCachedReplyFile();

      const extension = getPlaybackExtension(mimeType);
      const replyFile = new File(
        VOICE_ASSISTANT_CACHE_DIR,
        `reply-${Date.now()}.${extension}`
      );
      replyFile.create({
        intermediates: true,
        overwrite: true,
      });
      replyFile.write(audioBase64, {
        encoding: 'base64',
      });
      cachedReplyFileRef.current = replyFile;
      return replyFile.uri;
    },
    [cleanupCachedReplyFile]
  );

  const cacheRemotePlaybackUri = useCallback(
    async (audioUrl: string, mimeType: string): Promise<string> => {
      await ensureCacheDirectory();
      await cleanupCachedReplyFile();

      const extension = getPlaybackExtension(mimeType);
      const replyFile = new File(
        VOICE_ASSISTANT_CACHE_DIR,
        `reply-${Date.now()}.${extension}`
      );

      try {
        await File.downloadFileAsync(audioUrl, replyFile, {
          idempotent: true,
        });
        cachedReplyFileRef.current = replyFile;
        return replyFile.uri;
      } catch (downloadError) {
        if (__DEV__) {
          console.warn('[voice-assistant] failed to cache backend audio, using remote URL', {
            audioUrl,
            downloadError,
          });
        }

        return audioUrl;
      }
    },
    [cleanupCachedReplyFile]
  );

  const resolvePlaybackUri = useCallback(
    async (response: VoiceAssistantReply): Promise<string | null> => {
      if (response.audioBase64) {
        return buildInlinePlaybackUri(response.audioBase64, response.mimeType || 'audio/mpeg');
      }

      if (response.audioUrl.trim()) {
        const audioUrl = response.audioUrl.trim();
        if (/^https?:\/\//i.test(audioUrl)) {
          return cacheRemotePlaybackUri(audioUrl, response.mimeType || 'audio/mpeg');
        }
        return audioUrl;
      }

      return null;
    },
    [buildInlinePlaybackUri, cacheRemotePlaybackUri]
  );

  const speakAssistantReplyFallback = useCallback(
    async (response: VoiceAssistantReply) => {
      setIsFallbackSpeaking(true);
      setStatusMessage(t('voiceAssistant.speaking'));

      try {
        await speak(response.replyText, response.replyLanguage);
      } finally {
        setIsFallbackSpeaking(false);
        setStatusMessage(t('voiceAssistant.replyReady'));
      }
    },
    [t]
  );

  const playAssistantReply = useCallback(
    async (response: VoiceAssistantReply) => {
      const playbackUri = await resolvePlaybackUri(response);
      if (!playbackUri) {
        await speakAssistantReplyFallback(response);
        return;
      }

      await stopPlayback();
      await setPlaybackAudioMode();
      stopSpeaking();

      let nextPlayer: ManagedAudioPlayer | null = null;

      try {
        const previousPlayer = playerRef.current;
        nextPlayer = createReplyPlayer(playbackUri);
        setStatusMessage(t('voiceAssistant.speaking'));
        nextPlayer.play();

        const didStartPlayback = await waitForPlaybackStart(nextPlayer);
        if (!didStartPlayback) {
          throw new Error('Backend audio did not start playback in time.');
        }

        playerPendingRemovalRef.current =
          previousPlayer && previousPlayer !== nextPlayer ? previousPlayer : null;
        playerRef.current = nextPlayer;
        setPlayer(nextPlayer);
      } catch (playbackError) {
        if (__DEV__) {
          console.warn('[voice-assistant] failed to play backend audio, using local speech', playbackError);
        }

        if (nextPlayer) {
          try {
            nextPlayer.pause();
          } catch {
            // Best effort cleanup.
          }
          try {
            await nextPlayer.seekTo(0);
          } catch {
            // Some platforms fail if playback never initialized.
          }
          try {
            nextPlayer.remove();
          } catch {
            // Best effort cleanup.
          }
        }

        await speakAssistantReplyFallback(response);
      }
    },
    [
      createReplyPlayer,
      resolvePlaybackUri,
      setPlaybackAudioMode,
      speakAssistantReplyFallback,
      stopPlayback,
      t,
    ]
  );

  const buildHistoryPayload = useCallback((): VoiceAssistantHistoryMessage[] => {
    return conversationRef.current.map((message) => ({
      role: message.role,
      text: message.text,
    }));
  }, []);

  const startRecording = useCallback(async () => {
    if (isLoading || isRecording) {
      return;
    }

    setError(null);

    try {
      const permission = await requestRecordingPermissionsAsync();
      if (!permission.granted) {
        const message = t('voiceAssistant.microphoneRequired');
        setStatusMessage(message);
        setError(message);
        Alert.alert(
          t('voiceAssistant.permissionSettingsTitle'),
          t('voiceAssistant.permissionSettingsBody'),
          [
            {
              text: t('voiceAssistant.openSettings'),
              onPress: () => {
                void Linking.openSettings().catch(() => {
                  // Best effort.
                });
              },
            },
          ]
        );
        await hapticFeedback('error');
        return;
      }

      await stopPlayback();
      await setAudioModeAsync({
        allowsRecording: true,
        allowsBackgroundRecording: false,
        interruptionMode: 'duckOthers',
        playsInSilentMode: true,
        shouldPlayInBackground: false,
        shouldRouteThroughEarpiece: false,
      });

      await recorder.prepareToRecordAsync(VOICE_ASSISTANT_RECORDING_OPTIONS);
      recorder.record();
      setProcessingMs(null);
      setIsRecording(true);
      setStatusMessage(t('voiceAssistant.listening'));
      await hapticFeedback('medium');
    } catch (recordingError) {
      if (__DEV__) {
        console.warn('[voice-assistant] failed to start recording', recordingError);
      }
      const message = t('common.error');
      setStatusMessage(message);
      setError(message);
      await hapticFeedback('error');
    }
  }, [isLoading, isRecording, recorder, stopPlayback, t]);

  const stopRecording = useCallback(async () => {
    if (!isRecording) {
      return;
    }

    setIsRecording(false);
    setIsLoading(true);
    setStatusMessage(t('voiceAssistant.thinking'));
    setError(null);

    try {
      await recorder.stop();
      await setPlaybackAudioMode();

      const finalRecorderStatus = latestRecorderStatusRef.current;
      const uri = recorder.uri ?? finalRecorderStatus?.url ?? recorderState.url;
      if (!uri) {
        throw new Error(t('voiceAssistant.noAudioCaptured'));
      }

      const recordedFile = new File(uri);
      const fileSize = recordedFile.size ?? 0;
      if (__DEV__) {
        console.log('[voice-assistant] recorded file ready for upload', {
          uri,
          exists: recordedFile.exists,
          fileSize,
          recorderState: finalRecorderStatus,
        });
      }

      if (!recordedFile.exists || fileSize < MIN_RECORDED_AUDIO_BYTES) {
        throw new Error(t('voiceAssistant.noAudioCaptured'));
      }

      const response = await requestVoiceAssistantReply(
        uri,
        activeLanguage,
        buildHistoryPayload()
      );
      setProcessingMs(response.processingMs);

      const userMessage: VoiceAssistantMessage = {
        createdAt: Date.now(),
        id: createMessageId('user'),
        language: response.detectedLanguage,
        role: 'user',
        text: response.transcriptText.trim(),
      };
      const assistantMessage: VoiceAssistantMessage = {
        createdAt: Date.now() + 1,
        id: createMessageId('assistant'),
        language: response.replyLanguage,
        role: 'assistant',
        text: response.replyText.trim(),
      };

      setConversationState((current) => [...current, userMessage, assistantMessage]);
      setStatusMessage(t('voiceAssistant.replyReady'));

      await playAssistantReply(response);
      await hapticFeedback('success');
    } catch (requestError) {
      if (__DEV__) {
        console.warn('[voice-assistant] failed to stop or upload recording', requestError);
      }

      const message =
        requestError instanceof Error && requestError.message
          ? requestError.message
          : t('common.error');
      setError(message);
      setStatusMessage(message);
      await speak(message, activeLanguage);
      await hapticFeedback('error');
    } finally {
      setIsLoading(false);
    }
  }, [
    activeLanguage,
    buildHistoryPayload,
    isRecording,
    playAssistantReply,
    recorder,
    recorderState.url,
    setConversationState,
    setPlaybackAudioMode,
    t,
  ]);

  const clearConversation = useCallback(async () => {
    await stopPlayback();
    setConversationState([]);
    setProcessingMs(null);
    setError(null);
    setStatusMessage(t('voiceAssistant.conversationCleared'));
  }, [setConversationState, stopPlayback, t]);

  useEffect(() => {
    return () => {
      stopSpeaking();
      void cleanupCachedReplyFile();
      try {
        playerRef.current.pause();
      } catch {
        // Best effort cleanup.
      }
      try {
        playerRef.current.remove();
      } catch {
        // Best effort cleanup.
      }
    };
  }, [cleanupCachedReplyFile]);

  return {
    activeLanguage,
    clearConversation,
    conversation,
    error,
    isLoading,
    isPlaying: Boolean(playerStatus.playing) || isFallbackSpeaking,
    isRecording,
    processingMs,
    recorderDurationMillis: recorderState.durationMillis ?? 0,
    setActiveLanguage,
    startRecording,
    statusMessage,
    stopPlayback,
    stopRecording,
  };
}
