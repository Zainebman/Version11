const GEMINI_API_VERSION = 'v1beta';
const GEMINI_FLASH_MODEL = 'gemini-2.5-flash';
const GEMINI_QUOTA_RETRY_DELAY_MS = 2000;
const NO_TEXT_SENTINEL = 'NO_TEXT_DETECTED';
const EXPIRY_REFERENCE_DATE = 'Tuesday, May 12, 2026';
const FLASH_ANALYZE_EVERYTHING_SYSTEM_PROMPT = [
  'You are a high-speed assistant for the blind using Gemini 2.5 Flash. Today is May 12, 2026. Your task is to analyze the image and:',
  '',
  'If there is an expiry date (EXP/PD), extract it and calculate the days remaining from today.',
  '',
  'If there is text, read it aloud.',
  '',
  'If there are objects, describe them.',
  'Prioritize the expiration date calculation above all else if found. Be extremely precise with numbers.',
].join('\n');

type GeminiModelName = typeof GEMINI_FLASH_MODEL;

export type ObjectAnalysisUserProfile = 'blind' | 'low_vision';
export type ObjectAnalysisLanguage = 'ar' | 'en' | 'fr';

type GeminiCandidatePart = {
  text?: string;
};

type GeminiCandidate = {
  content?: {
    parts?: GeminiCandidatePart[];
  };
};

type GeminiErrorResponse = {
  error?: {
    message?: string;
  };
  candidates?: GeminiCandidate[];
};

type GeminiVisionContentResponse = {
  model: GeminiModelName;
  text: string;
};

type GeminiVisionRequestFailure = {
  error: VisionApiError;
  ok: false;
  status: number;
};

type GeminiVisionRequestResult =
  | {
      ok: true;
      response: GeminiVisionContentResponse;
    }
  | GeminiVisionRequestFailure;

export type VisionOcrResult = {
  model: string;
  noTextDetected: boolean;
  provider: 'gemini';
  text: string;
};

export type VisionObjectAnalysisResult = {
  description: string;
  model: string;
  provider: 'gemini';
};

export type VisionExpiryCheckResult = {
  model: string;
  provider: 'gemini';
  summary: string;
};

export type VisionUnifiedAnalysisResult = {
  model: string;
  provider: 'gemini';
  summary: string;
};

export type VisionApiErrorCode =
  | 'missing_api_key'
  | 'invalid_api_key'
  | 'invalid_response'
  | 'quota_exceeded'
  | 'request_failed';

export class VisionApiError extends Error {
  readonly code: VisionApiErrorCode;

  constructor(code: VisionApiErrorCode, message: string) {
    super(message);
    this.name = 'VisionApiError';
    this.code = code;
  }
}

type ExtractTextOptions = {
  base64: string;
  mimeType: string;
  signal?: AbortSignal;
};

type AnalyzeObjectOptions = {
  language: ObjectAnalysisLanguage;
  mimeType?: string;
  signal?: AbortSignal;
  userProfile: ObjectAnalysisUserProfile;
};

type AnalyzeEverythingOptions = {
  language: ObjectAnalysisLanguage;
  mimeType?: string;
  signal?: AbortSignal;
  userProfile: ObjectAnalysisUserProfile;
};

type GeminiGenerationConfig = {
  maxOutputTokens: number;
  temperature: number;
};

type GeminiVisionRequestOptions = {
  base64: string;
  generationConfig: GeminiGenerationConfig;
  mimeType: string;
  prompt: string;
  signal?: AbortSignal;
  systemInstruction?: string;
};

type CheckExpiryDateOptions = {
  mimeType?: string;
  signal?: AbortSignal;
};

function getConfiguredVisionApiKey(): string | null {
  const apiKey = process.env.EXPO_PUBLIC_VISION_API_KEY?.trim();
  if (!apiKey) {
    return null;
  }

  if (apiKey === 'TON_API_KEY_GEMINI_ICI') {
    return null;
  }

  return apiKey;
}

export function isVisionApiConfigured(): boolean {
  return Boolean(getConfiguredVisionApiKey());
}

function getVisionApiKeyOrThrow(): string {
  const apiKey = getConfiguredVisionApiKey();

  if (!apiKey) {
    throw new VisionApiError('missing_api_key', 'Vision API key is missing.');
  }

  return apiKey;
}

function getGeminiGenerateContentUrl(model: GeminiModelName, apiKey: string): string {
  return `https://generativelanguage.googleapis.com/${GEMINI_API_VERSION}/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
}

function buildOcrPrompt(): string {
  return [
    'Extrais tout le texte visible dans cette image et renvoie-le moi sous forme de texte simple.',
    "Inspecte attentivement le petit texte imprime et copie les chiffres exactement comme ils apparaissent.",
    "Respecte les retours a la ligne et l'ordre de lecture.",
    "N'ajoute aucun commentaire, aucune traduction et aucun formatage Markdown.",
    "Si une partie est illisible, ne l'invente pas.",
    `S'il n'y a aucun texte lisible, reponds exactement par ${NO_TEXT_SENTINEL}.`,
  ].join(' ');
}

function normalizeVisionLanguage(language?: string): ObjectAnalysisLanguage {
  if (language === 'ar' || language === 'en' || language === 'fr') {
    return language;
  }

  return 'fr';
}

function getObjectAnalysisLanguageName(language: ObjectAnalysisLanguage): string {
  switch (language) {
    case 'ar':
      return 'Arabic';
    case 'en':
      return 'English';
    default:
      return 'French';
  }
}

function buildObjectAnalysisPrompt(
  userProfile: ObjectAnalysisUserProfile,
  language: ObjectAnalysisLanguage
): string {
  const languageName = getObjectAnalysisLanguageName(language);

  if (userProfile === 'blind') {
    return [
      'Describe the objects and their relative positions (left, center, right) to help a blind person navigate.',
      `Use the ${languageName} language.`,
      `Respond strictly in ${languageName}. Do not use any other language.`,
      'Mention only details you can see clearly. Do not guess hidden or uncertain objects.',
      'Keep it concise and use one or two simple sentences.',
    ].join(' ');
  }

  return [
    'Describe the objects, their colors, and lighting conditions to assist a person with low vision.',
    `Use the ${languageName} language.`,
    `Respond strictly in ${languageName}. Do not use any other language.`,
    'Mention only details you can see clearly. Do not guess hidden or uncertain objects.',
    'Keep it concise and use one or two simple sentences.',
  ].join(' ');
}

function getExpiryUnreadableMessage(language: ObjectAnalysisLanguage): string {
  switch (language) {
    case 'ar':
      return '\u0639\u0630\u0631\u064b\u0627\u060c \u0644\u0627 \u0623\u062c\u062f \u062a\u0627\u0631\u064a\u062e \u0627\u0646\u062a\u0647\u0627\u0621 \u0635\u0644\u0627\u062d\u064a\u0629 \u0648\u0627\u0636\u062d\u064b\u0627 \u0639\u0644\u0649 \u0647\u0630\u0627 \u0627\u0644\u0645\u0646\u062a\u062c';
    case 'en':
      return "Sorry, I can't find a clear expiry date on this product.";
    default:
      return 'D\u00e9sol\u00e9, je ne trouve pas de date de p\u00e9remption claire sur ce produit';
  }
}

function buildExpiryCheckPrompt(language: ObjectAnalysisLanguage): string {
  const languageName = getObjectAnalysisLanguageName(language);
  const noDateMessage = getExpiryUnreadableMessage(language);

  return [
    'Analyze the image for an expiry date.',
    `Today is ${EXPIRY_REFERENCE_DATE}.`,
    'Inspect small printed text carefully and extract the expiration date from the image.',
    'Use the expiry date only and ignore production, manufacturing, packaging, or lot dates.',
    'Look near labels such as "EXP", "E", "PD", "Best Before", "Date de peremption", or "\u062a\u0627\u0631\u064a\u062e \u0627\u0644\u0627\u0646\u062a\u0647\u0627\u0621".',
    'If a month and year are shown without a day, assume the expiry date is the last day of that month.',
    'Calculate exactly how many days are left between today and the expiry date.',
    'If the date is passed, say that the product is expired and include how many days ago it expired.',
    'If the date is in the future, say exactly how many days remain before expiry.',
    'Be extremely precise with numbers and dates.',
    'Always include the found expiry date in the final natural sentence.',
    `If no clear expiry date is found, return exactly this sentence in ${languageName}: "${noDateMessage}".`,
    `Return the result as one natural sentence strictly in ${languageName}.`,
    'Do not return JSON, labels, markdown, or reasoning.',
  ].join(' ');
}

function getUnifiedAnalysisUnavailableMessage(language: ObjectAnalysisLanguage): string {
  switch (language) {
    case 'ar':
      return '\u0639\u0630\u0631\u064b\u0627\u060c \u0644\u0627 \u0623\u062c\u062f \u062a\u0627\u0631\u064a\u062e \u0627\u0646\u062a\u0647\u0627\u0621 \u0648\u0627\u0636\u062d\u064b\u0627 \u0623\u0648 \u0646\u0635\u064b\u0627 \u0645\u0642\u0631\u0648\u0621\u064b\u0627 \u0623\u0648 \u0623\u062c\u0633\u0627\u0645\u064b\u0627 \u0645\u0645\u064a\u0632\u0629 \u0641\u064a \u0647\u0630\u0647 \u0627\u0644\u0635\u0648\u0631\u0629.';
    case 'en':
      return "Sorry, I can't find a clear expiry date, readable text, or distinct objects in this image.";
    default:
      return "Desole, je ne trouve pas de date de peremption claire, de texte lisible ou d'objets distincts dans cette image.";
  }
}

function buildAnalyzeEverythingPrompt(
  userProfile: ObjectAnalysisUserProfile,
  language: ObjectAnalysisLanguage
): string {
  const languageName = getObjectAnalysisLanguageName(language);
  const fallbackMessage = getUnifiedAnalysisUnavailableMessage(language);
  const objectInstruction =
    userProfile === 'blind'
      ? 'If there are objects, describe the main ones and where they are located in the frame (left, center, right).'
      : 'If there are objects, describe the main ones, their colors, and the lighting conditions.';

  return [
    `Respond strictly in ${languageName}. Do not use any other language.`,
    'Return plain text only with no JSON, markdown, labels, or reasoning.',
    'Use up to four short sentences.',
    'If you find an expiry date, mention it first and state the exact number of days remaining or how many days ago it expired.',
    'If there is readable text, read it after the expiry-date sentence.',
    objectInstruction,
    'Skip categories that are not clearly present instead of guessing.',
    'Be extremely precise with numbers, dates, and short printed text.',
    `If you cannot find a clear expiry date, readable text, or distinct objects, return exactly this sentence: "${fallbackMessage}".`,
  ].join(' ');
}

function stripMarkdownFence(value: string): string {
  return value
    .replace(/^```[\w-]*\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();
}

function normalizeGeminiText(value: string): string {
  return value.replace(/\r\n/g, '\n').trim();
}

function createAbortError(): Error {
  const error = new Error('The request was aborted.');
  error.name = 'AbortError';
  return error;
}

function delayWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(createAbortError());
      return;
    }

    const timeoutId = setTimeout(() => {
      signal?.removeEventListener('abort', handleAbort);
      resolve();
    }, ms);

    function handleAbort() {
      clearTimeout(timeoutId);
      signal?.removeEventListener('abort', handleAbort);
      reject(createAbortError());
    }

    signal?.addEventListener('abort', handleAbort, { once: true });
  });
}

function isQuotaExceededMessage(message: string): boolean {
  return /quota exceeded|resource exhausted|too many requests/i.test(message);
}

function extractTextFromResponse(data: GeminiErrorResponse): string {
  const parts =
    data.candidates?.flatMap((candidate) =>
      candidate.content?.parts
        ?.map((part) => part.text?.trim())
        .filter((part): part is string => Boolean(part))
    ) ?? [];

  return stripMarkdownFence(parts.join('\n').trim());
}

function extractExpirySummaryFromResponse(
  value: string,
  language: ObjectAnalysisLanguage
): string {
  const normalizedValue = normalizeGeminiText(value);
  if (!normalizedValue) {
    return getExpiryUnreadableMessage(language);
  }

  const jsonPrefixMatch = normalizedValue.match(/^\s*\{[\s\S]*?\}\s*(.+)$/);
  if (jsonPrefixMatch?.[1]) {
    const summary = normalizeGeminiText(jsonPrefixMatch[1]);
    if (summary) {
      return summary;
    }
  }

  const lines = normalizedValue
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  const naturalLine = [...lines].reverse().find((line) => !line.startsWith('{'));
  if (naturalLine) {
    return naturalLine;
  }

  return normalizedValue;
}

function extractInlineImage(base64: string, mimeType: string): { data: string; mimeType: string } {
  const normalizedBase64 = base64.trim();
  const dataUriMatch = normalizedBase64.match(/^data:(.*?);base64,(.+)$/i);

  if (dataUriMatch?.[1] && dataUriMatch[2]) {
    return {
      data: dataUriMatch[2],
      mimeType: dataUriMatch[1],
    };
  }

  return {
    data: normalizedBase64,
    mimeType,
  };
}

function getApiErrorMessage(data: GeminiErrorResponse, status: number): string {
  if (data.error?.message) {
    return data.error.message;
  }

  return `Vision API request failed with status ${status}.`;
}

function isInvalidApiKeyMessage(message: string): boolean {
  return /api key not valid|invalid api key|api_key_invalid/i.test(message);
}

async function requestGeminiVisionModel({
  apiKey,
  base64,
  generationConfig,
  model,
  mimeType,
  prompt,
  signal,
  systemInstruction,
}: GeminiVisionRequestOptions & {
  apiKey: string;
  model: GeminiModelName;
}): Promise<GeminiVisionRequestResult> {
  const inlineImage = extractInlineImage(base64, mimeType);
  const requestBody: Record<string, unknown> = {
    contents: [
      {
        role: 'user',
        parts: [
          { text: prompt },
          {
            inlineData: {
              data: inlineImage.data,
              mimeType: inlineImage.mimeType,
            },
          },
        ],
      },
    ],
    generationConfig,
  };

  if (systemInstruction?.trim()) {
    requestBody.systemInstruction = {
      parts: [{ text: systemInstruction.trim() }],
    };
  }

  const response = await fetch(getGeminiGenerateContentUrl(model, apiKey), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
    },
    body: JSON.stringify(requestBody),
    signal,
  });

  const data = (await response.json().catch(() => ({}))) as GeminiErrorResponse;
  console.log(`Gemini Response (${model}):`, data);

  if (!response.ok) {
    const apiErrorMessage = getApiErrorMessage(data, response.status);
    if (isInvalidApiKeyMessage(apiErrorMessage)) {
      return {
        error: new VisionApiError('invalid_api_key', apiErrorMessage),
        ok: false,
        status: response.status,
      };
    }

    if (response.status === 429 || isQuotaExceededMessage(apiErrorMessage)) {
      return {
        error: new VisionApiError('quota_exceeded', 'Vision API quota exceeded.'),
        ok: false,
        status: response.status,
      };
    }

    return {
      error: new VisionApiError('request_failed', apiErrorMessage),
      ok: false,
      status: response.status,
    };
  }

  return {
    ok: true,
    response: {
      model,
      text: normalizeGeminiText(extractTextFromResponse(data)),
    },
  };
}

async function requestGeminiVisionContent({
  base64,
  generationConfig,
  mimeType,
  prompt,
  signal,
  systemInstruction,
}: GeminiVisionRequestOptions): Promise<GeminiVisionContentResponse> {
  const apiKey = getVisionApiKeyOrThrow();
  let hasRetriedQuotaRequest = false;

  while (true) {
    const result = await requestGeminiVisionModel({
      apiKey,
      base64,
      generationConfig,
      mimeType,
      model: GEMINI_FLASH_MODEL,
      prompt,
      signal,
      systemInstruction,
    });

    if (result.ok) {
      return result.response;
    }

    if (result.error.code === 'invalid_api_key') {
      throw result.error;
    }

    if (result.error.code === 'quota_exceeded' && !hasRetriedQuotaRequest) {
      hasRetriedQuotaRequest = true;
      await delayWithSignal(GEMINI_QUOTA_RETRY_DELAY_MS, signal);
      continue;
    }

    throw result.error;
  }
}

export async function performOCR({
  base64,
  mimeType,
  signal,
}: ExtractTextOptions): Promise<VisionOcrResult> {
  const { model, text: normalizedText } = await requestGeminiVisionContent({
    base64,
    generationConfig: {
      maxOutputTokens: 2048,
      temperature: 0,
    },
    mimeType,
    prompt: buildOcrPrompt(),
    signal,
  });
  const upperText = normalizedText.toUpperCase();
  const noTextDetected =
    !normalizedText ||
    upperText === NO_TEXT_SENTINEL ||
    upperText.includes(NO_TEXT_SENTINEL);

  return {
    model,
    noTextDetected,
    provider: 'gemini',
    text: noTextDetected ? '' : normalizedText,
  };
}

export async function analyzeObject(
  base64Image: string,
  options: AnalyzeObjectOptions
): Promise<VisionObjectAnalysisResult> {
  const { model, text: description } = await requestGeminiVisionContent({
    base64: base64Image,
    generationConfig: {
      maxOutputTokens: 256,
      temperature: 0,
    },
    mimeType: options.mimeType ?? 'image/jpeg',
    prompt: buildObjectAnalysisPrompt(options.userProfile, options.language),
    signal: options.signal,
  });

  if (!description) {
    throw new VisionApiError('invalid_response', 'Vision API returned an invalid response.');
  }

  return {
    description,
    model,
    provider: 'gemini',
  };
}

export async function checkExpiryDate(
  base64Image: string,
  language: string,
  options?: CheckExpiryDateOptions
): Promise<VisionExpiryCheckResult> {
  const normalizedLanguage = normalizeVisionLanguage(language);
  const { model, text: rawText } = await requestGeminiVisionContent({
    base64: base64Image,
    generationConfig: {
      maxOutputTokens: 256,
      temperature: 0,
    },
    mimeType: options?.mimeType ?? 'image/jpeg',
    prompt: buildExpiryCheckPrompt(normalizedLanguage),
    signal: options?.signal,
  });
  const summary = extractExpirySummaryFromResponse(rawText, normalizedLanguage);

  return {
    model,
    provider: 'gemini',
    summary: summary || getExpiryUnreadableMessage(normalizedLanguage),
  };
}

export async function analyzeEverything(
  base64Image: string,
  options: AnalyzeEverythingOptions
): Promise<VisionUnifiedAnalysisResult> {
  const normalizedLanguage = normalizeVisionLanguage(options.language);
  const { model, text } = await requestGeminiVisionContent({
    base64: base64Image,
    generationConfig: {
      maxOutputTokens: 384,
      temperature: 0,
    },
    mimeType: options.mimeType ?? 'image/jpeg',
    prompt: buildAnalyzeEverythingPrompt(options.userProfile, normalizedLanguage),
    signal: options.signal,
    systemInstruction: FLASH_ANALYZE_EVERYTHING_SYSTEM_PROMPT,
  });

  return {
    model,
    provider: 'gemini',
    summary: text || getUnifiedAnalysisUnavailableMessage(normalizedLanguage),
  };
}

export const extractTextFromImage = performOCR;
