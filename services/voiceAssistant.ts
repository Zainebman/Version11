import { API_BASE_URL, sanitizeApiUrlValue } from './apiClient';
import { getSanitizedAccessToken, useAuthStore } from '@/stores/authStore';

export type VoiceAssistantLanguage = 'ar' | 'fr' | 'en';

export type VoiceAssistantHistoryMessage = {
  role: 'user' | 'assistant';
  text: string;
};

type FlatBackendVoiceChatResponse = {
  status: string;
  transcript: string;
  reply: string;
  audio_url: string;
  inline_audio: boolean;
  message?: string;
  detail?: string;
};

type LegacyBackendVoiceChatResponse = {
  ok: boolean;
  confidence: number;
  message?: string;
  detail?: string;
  result: {
    transcript_text: string;
    reply_text: string;
    audio_url: string;
    audio_base64?: string | null;
    mime_type: string;
    detected_language: VoiceAssistantLanguage;
    reply_language: VoiceAssistantLanguage;
  };
  meta: {
    processing_ms: number;
  };
};

type VoiceAssistantApiError = {
  message?: string;
  detail?: string;
};

export type VoiceAssistantReply = {
  audioUrl: string;
  audioBase64: string | null;
  confidence: number;
  detectedLanguage: VoiceAssistantLanguage;
  mimeType: string;
  processingMs: number;
  replyLanguage: VoiceAssistantLanguage;
  replyText: string;
  transcriptText: string;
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

function buildAudioFormData(
  fileUri: string,
  language: VoiceAssistantLanguage,
  history: VoiceAssistantHistoryMessage[]
): FormData {
  const formData = new FormData();
  const { name, type } = getAudioFileMetadata(fileUri);

  formData.append(
    'file',
    {
      uri: fileUri,
      name,
      type,
    } as any
  );
  formData.append('language', language);
  formData.append('history', JSON.stringify(normalizeHistory(history)));

  return formData;
}

async function parseResponseBody(
  response: Response
): Promise<
  FlatBackendVoiceChatResponse | LegacyBackendVoiceChatResponse | VoiceAssistantApiError | string | null
> {
  const contentType = response.headers.get('content-type') ?? '';

  if (contentType.includes('application/json')) {
    return (await response.json()) as
      | FlatBackendVoiceChatResponse
      | LegacyBackendVoiceChatResponse
      | VoiceAssistantApiError;
  }

  const text = await response.text();
  return text || null;
}

function getErrorMessage(
  payload:
    | FlatBackendVoiceChatResponse
    | LegacyBackendVoiceChatResponse
    | VoiceAssistantApiError
    | string
    | null,
  fallback: string
): string {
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

function resolveMediaUrl(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) {
    return '';
  }

  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }

  const apiUrl = resolveApiBaseUrl();
  return `${apiUrl}${trimmed.startsWith('/') ? '' : '/'}${trimmed}`;
}

function isFlatBackendVoiceChatResponse(payload: unknown): payload is FlatBackendVoiceChatResponse {
  return Boolean(
    payload &&
      typeof payload === 'object' &&
      typeof (payload as { transcript?: unknown }).transcript === 'string' &&
      typeof (payload as { reply?: unknown }).reply === 'string' &&
      typeof (payload as { audio_url?: unknown }).audio_url === 'string'
  );
}

function isLegacyBackendVoiceChatResponse(
  payload: unknown
): payload is LegacyBackendVoiceChatResponse {
  return Boolean(
    payload &&
      typeof payload === 'object' &&
      'result' in payload &&
      (payload as { result?: unknown }).result &&
      typeof (payload as { result?: unknown }).result === 'object'
  );
}

function normalizeHistory(
  history: VoiceAssistantHistoryMessage[]
): VoiceAssistantHistoryMessage[] {
  return history
    .map((message) => ({
      role: message.role,
      text: message.text.trim(),
    }))
    .filter((message) => message.text.length > 0)
    .slice(-10);
}

export async function requestVoiceAssistantReply(
  fileUri: string,
  language: VoiceAssistantLanguage,
  history: VoiceAssistantHistoryMessage[]
): Promise<VoiceAssistantReply> {
  const normalizedUri = fileUri.trim();
  if (!normalizedUri) {
    throw new Error('A valid audio file URI is required.');
  }

  const apiUrl = resolveApiBaseUrl();
  const endpointUrl = `${apiUrl}/ai/voice-assistant/chat`;
  const accessToken = getSanitizedAccessToken(useAuthStore.getState().accessToken);

  try {
    console.log(`[voice-assistant] starting upload to ${endpointUrl}`);
    const response = await fetch(endpointUrl, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      },
      body: buildAudioFormData(normalizedUri, language, history),
    });

    const payload = await parseResponseBody(response);
    if (!response.ok) {
      throw new Error(
        getErrorMessage(payload, `Voice assistant request failed with status ${response.status}.`)
      );
    }

    if (!payload || typeof payload !== 'object') {
      throw new Error('Backend returned an invalid voice assistant response.');
    }

    if (isFlatBackendVoiceChatResponse(payload)) {
      return {
        audioUrl: resolveMediaUrl(payload.audio_url),
        audioBase64: null,
        confidence: 0,
        detectedLanguage: language,
        mimeType: 'audio/mpeg',
        processingMs: 0,
        replyLanguage: language,
        replyText: payload.reply,
        transcriptText: payload.transcript,
      };
    }

    if (isLegacyBackendVoiceChatResponse(payload)) {
      return {
        audioUrl: resolveMediaUrl(payload.result.audio_url),
        audioBase64: payload.result.audio_base64 ?? null,
        confidence: payload.confidence,
        detectedLanguage: payload.result.detected_language,
        mimeType: payload.result.mime_type,
        processingMs: payload.meta.processing_ms,
        replyLanguage: payload.result.reply_language,
        replyText: payload.result.reply_text,
        transcriptText: payload.result.transcript_text,
      };
    }

    throw new Error('Backend returned an invalid voice assistant response.');
  } catch (error) {
    console.warn('[voice-assistant] voice chat request failed', {
      endpointUrl,
      error,
    });
    throw error instanceof Error
      ? error
      : new Error('Voice assistant request failed.');
  }
}
