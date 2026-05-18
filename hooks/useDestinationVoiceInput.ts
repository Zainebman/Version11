import { useVoiceTranscription } from '@/hooks/useVoiceTranscription';
import {
  AudioQuality,
  IOSOutputFormat,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
  useAudioRecorderState,
  type RecordingOptions,
  type RecordingStatus,
} from 'expo-audio';
import { File } from 'expo-file-system';
import { useCallback, useEffect, useRef, useState } from 'react';

const MIN_DESTINATION_AUDIO_BYTES = 100;

const DESTINATION_RECORDING_OPTIONS: RecordingOptions = {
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

type DestinationVoiceInputMessages = {
  microphonePermissionBody: string;
  noSpeechDetected: string;
  voiceInputFailed: string;
};

type UseDestinationVoiceInputOptions = {
  messages: DestinationVoiceInputMessages;
};

type UseDestinationVoiceInputResult = {
  clearError: () => void;
  error: string | null;
  isProcessing: boolean;
  isRecording: boolean;
  recorderDurationMillis: number;
  startRecording: () => Promise<void>;
  stopRecording: () => Promise<string | null>;
};

export function useDestinationVoiceInput({
  messages,
}: UseDestinationVoiceInputOptions): UseDestinationVoiceInputResult {
  const { isTranscribing, sendVoiceToBackend } = useVoiceTranscription();
  const [error, setError] = useState<string | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const latestRecorderStatusRef = useRef<RecordingStatus | null>(null);

  const handleRecorderStatus = useCallback((status: RecordingStatus) => {
    latestRecorderStatusRef.current = status;
  }, []);

  const recorder = useAudioRecorder(DESTINATION_RECORDING_OPTIONS, handleRecorderStatus);
  const recorderState = useAudioRecorderState(recorder);

  const setPlaybackAudioMode = useCallback(async () => {
    await setAudioModeAsync({
      allowsRecording: false,
      interruptionMode: 'duckOthers',
      playsInSilentMode: true,
      shouldPlayInBackground: false,
      shouldRouteThroughEarpiece: false,
    });
  }, []);

  useEffect(() => {
    return () => {
      void recorder.stop().catch(() => undefined);
      void setPlaybackAudioMode().catch(() => undefined);
    };
  }, [recorder, setPlaybackAudioMode]);

  const clearError = useCallback(() => {
    setError(null);
  }, []);

  const startRecording = useCallback(async () => {
    if (isRecording || isTranscribing) {
      return;
    }

    setError(null);
    latestRecorderStatusRef.current = null;

    try {
      const permission = await requestRecordingPermissionsAsync();
      if (!permission.granted) {
        throw new Error(messages.microphonePermissionBody);
      }

      await setAudioModeAsync({
        allowsRecording: true,
        allowsBackgroundRecording: false,
        interruptionMode: 'duckOthers',
        playsInSilentMode: true,
        shouldPlayInBackground: false,
        shouldRouteThroughEarpiece: false,
      });

      await recorder.prepareToRecordAsync(DESTINATION_RECORDING_OPTIONS);
      recorder.record();
      setIsRecording(true);
    } catch (recordingError) {
      const message =
        recordingError instanceof Error && recordingError.message
          ? recordingError.message
          : messages.voiceInputFailed;

      await setPlaybackAudioMode().catch(() => undefined);
      setIsRecording(false);
      setError(message);
      throw new Error(message);
    }
  }, [isRecording, isTranscribing, messages, recorder, setPlaybackAudioMode]);

  const stopRecording = useCallback(async (): Promise<string | null> => {
    if (!isRecording) {
      return null;
    }

    setError(null);
    setIsRecording(false);

    try {
      await recorder.stop();
      await setPlaybackAudioMode().catch(() => undefined);

      const finalRecorderStatus = latestRecorderStatusRef.current;
      const uri = recorder.uri ?? finalRecorderStatus?.url ?? recorderState.url;
      if (!uri) {
        throw new Error(messages.noSpeechDetected);
      }

      const recordedFile = new File(uri);
      const fileSize = recordedFile.size ?? 0;
      if (!recordedFile.exists || fileSize < MIN_DESTINATION_AUDIO_BYTES) {
        throw new Error(messages.noSpeechDetected);
      }

      const transcript = (await sendVoiceToBackend(uri)).trim();
      if (!transcript) {
        throw new Error(messages.noSpeechDetected);
      }

      return transcript;
    } catch (recordingError) {
      const message =
        recordingError instanceof Error && recordingError.message
          ? recordingError.message
          : messages.voiceInputFailed;

      setError(message);
      throw new Error(message);
    } finally {
      await setPlaybackAudioMode().catch(() => undefined);
    }
  }, [
    isRecording,
    messages.noSpeechDetected,
    messages.voiceInputFailed,
    recorder,
    recorderState.url,
    sendVoiceToBackend,
    setPlaybackAudioMode,
  ]);

  return {
    clearError,
    error,
    isProcessing: isTranscribing,
    isRecording,
    recorderDurationMillis: recorderState.durationMillis ?? 0,
    startRecording,
    stopRecording,
  };
}
