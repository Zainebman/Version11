import { useCallback, useState } from 'react';

import { API_BASE_URL, sanitizeApiUrlValue } from '@/services/apiClient';
import { getSanitizedAccessToken, useAuthStore } from '@/stores/authStore';

type TranscriptionResultPayload = {
  text?: string;
};

type TranscriptionApiResponse = {
  ok?: boolean;
  message?: string;
  detail?: string;
  error_code?: string;
  result?: TranscriptionResultPayload;
};

type UploadTarget = {
  path: string;
  fieldName: string;
};

type UseVoiceTranscriptionResult = {
  error: string | null;
  isTranscribing: boolean;
  sendVoiceToBackend: (fileUri: string) => Promise<string>;
};

const MIME_TYPES: Record<string, string> = {
  wav: 'audio/wav',
  m4a: 'audio/mp4',
  mp4: 'audio/mp4',
  mp3: 'audio/mpeg',
  aac: 'audio/aac',
  webm: 'audio/webm',
  ogg: 'audio/ogg',
  flac: 'audio/flac',
  caf: 'audio/x-caf',
};

const TRANSCRIPTION_TARGETS: UploadTarget[] = [
  { path: '/transcribe', fieldName: 'audio_source' },
  { path: '/stt/transcribe', fieldName: 'file' },
];

function trimTrailingSlash(url: string): string {
  return url.replace(/\/+$/, '');
}

function resolveApiBaseUrl(): string {
  const configuredApiUrl = sanitizeApiUrlValue(process.env.EXPO_PUBLIC_API_URL);

  if (configuredApiUrl && configuredApiUrl.toLowerCase() !== 'auto') {
    return configuredApiUrl;
  }

  return trimTrailingSlash(API_BASE_URL);
}

function getAudioFileMetadata(fileUri: string): {
  name: string;
  type: string;
} {
  const normalizedUri = fileUri.split('?')[0] ?? fileUri;
  const filename = normalizedUri.split('/').pop() || 'voice-recording.m4a';
  const extension = filename.split('.').pop()?.toLowerCase() || 'm4a';

  return {
    name: filename,
    type: MIME_TYPES[extension] || 'application/octet-stream',
  };
}

function buildAudioFormData(fileUri: string, fieldName: string): FormData {
  const formData = new FormData();
  const { name, type } = getAudioFileMetadata(fileUri);

  formData.append(
    fieldName,
    {
      uri: fileUri,
      name,
      type,
    } as any
  );

  return formData;
}

async function parseResponseBody(response: Response): Promise<TranscriptionApiResponse | string | null> {
  const contentType = response.headers.get('content-type') ?? '';

  if (contentType.includes('application/json')) {
    return (await response.json()) as TranscriptionApiResponse;
  }

  const text = await response.text();
  return text || null;
}

function getErrorMessage(payload: TranscriptionApiResponse | string | null, fallback: string): string {
  if (typeof payload === 'string' && payload.trim()) {
    return payload.trim();
  }

  if (payload && typeof payload === 'object') {
    if (typeof payload.message === 'string' && payload.message.trim()) {
      return payload.message.trim();
    }

    if (typeof payload.detail === 'string' && payload.detail.trim()) {
      return payload.detail.trim();
    }
  }

  return fallback;
}

export function useVoiceTranscription(): UseVoiceTranscriptionResult {
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const sendVoiceToBackend = useCallback(async (fileUri: string): Promise<string> => {
    const normalizedUri = fileUri.trim();
    if (!normalizedUri) {
      const message = 'A valid audio file URI is required.';
      setError(message);
      throw new Error(message);
    }

    setIsTranscribing(true);
    setError(null);

    const apiUrl = resolveApiBaseUrl();
    const accessToken = getSanitizedAccessToken(useAuthStore.getState().accessToken);
    let lastError: Error | null = null;

    try {
      for (const target of TRANSCRIPTION_TARGETS) {
        const endpointUrl = `${apiUrl}${target.path}`;
        console.log(`[VisioGuard] Starting upload to ${endpointUrl}`);

        const response = await fetch(endpointUrl, {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
          },
          body: buildAudioFormData(normalizedUri, target.fieldName),
        });

        const payload = await parseResponseBody(response);
        if (!response.ok) {
          const message = getErrorMessage(
            payload,
            `Transcription request failed with status ${response.status}.`
          );

          if (
            (response.status === 404 || response.status === 405 || response.status === 422) &&
            target !== TRANSCRIPTION_TARGETS[TRANSCRIPTION_TARGETS.length - 1]
          ) {
            console.warn(
              `[VisioGuard] Transcription endpoint ${target.path} rejected the request, trying fallback.`,
              {
                message,
                status: response.status,
              }
            );
            lastError = new Error(message);
            continue;
          }

          throw new Error(message);
        }

        const transcriptText =
          typeof payload === 'object' && payload && typeof payload.result?.text === 'string'
            ? payload.result.text.trim()
            : '';

        if (!transcriptText) {
          throw new Error('Backend returned an empty transcription result.');
        }

        console.log(`[VisioGuard] Transcription completed via ${target.path}`);
        return transcriptText;
      }

      throw lastError ?? new Error('Voice transcription failed.');
    } catch (requestError) {
      const message =
        requestError instanceof Error && requestError.message
          ? requestError.message
          : 'Voice transcription failed.';

      console.warn('[VisioGuard] Voice transcription upload failed', requestError);
      setError(message);
      if (requestError instanceof Error) {
        throw requestError;
      }

      throw new Error(message);
    } finally {
      setIsTranscribing(false);
    }
  }, []);

  return {
    error,
    isTranscribing,
    sendVoiceToBackend,
  };
}
