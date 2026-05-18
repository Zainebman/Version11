import Constants from 'expo-constants';
import { Platform } from 'react-native';

const API_PORT = '8000';
const RAW_EXPO_PUBLIC_API_URL = process.env.EXPO_PUBLIC_API_URL;

type ApiBaseUrlSource =
  | 'env'
  | 'expo-dev-host'
  | 'android-emulator'
  | 'loopback-fallback'
  | 'production-default';

export type ApiBaseUrlDiagnostics = {
  source: ApiBaseUrlSource;
  baseUrl: string;
  configuredApiUrl: string | null;
  expoDevHost: string | null;
  platform: typeof Platform.OS;
  isDev: boolean;
};

function trimTrailingSlash(url: string): string {
  return url.replace(/\/+$/, '');
}

function unwrapUrlLikeValue(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) {
    return trimmed;
  }

  const markdownLinkMatch = trimmed.match(/^\[[^\]]*]\((.+)\)$/);
  if (markdownLinkMatch?.[1]) {
    return markdownLinkMatch[1].trim();
  }

  const angleWrappedMatch = trimmed.match(/^<(.+)>$/);
  if (angleWrappedMatch?.[1]) {
    return angleWrappedMatch[1].trim();
  }

  return trimmed;
}

export function sanitizeApiUrlValue(value?: string | null): string | null {
  if (typeof value !== 'string') {
    return null;
  }

  const normalized = unwrapUrlLikeValue(value);
  if (!normalized) {
    return null;
  }

  return trimTrailingSlash(normalized);
}

function getConfiguredApiUrl(): string | null {
  const configuredApiUrl = sanitizeApiUrlValue(RAW_EXPO_PUBLIC_API_URL);

  if (!configuredApiUrl || configuredApiUrl.toLowerCase() === 'auto') {
    return null;
  }

  return configuredApiUrl;
}

function extractHostname(value?: string | null): string | null {
  if (!value) {
    return null;
  }

  const candidate = unwrapUrlLikeValue(value);
  if (!candidate) {
    return null;
  }

  try {
    const url = new URL(candidate.includes('://') ? candidate : `http://${candidate}`);
    return url.hostname.replace(/^\[(.*)\]$/, '$1');
  } catch {
    const authority = candidate
      .replace(/^[a-z][a-z0-9+.-]*:\/\//i, '')
      .split(/[/?#]/)[0]
      .split('@')
      .pop();

    if (!authority) {
      return null;
    }

    const ipv6Match = authority.match(/^\[([^\]]+)\]/);
    return ipv6Match ? ipv6Match[1] : authority.split(':')[0] || null;
  }
}

function formatHostname(hostname: string): string {
  return hostname.includes(':') ? `[${hostname}]` : hostname;
}

function isLoopbackHostname(hostname: string): boolean {
  const normalized = hostname.trim().toLowerCase();
  return normalized === 'localhost' || normalized === '127.0.0.1' || normalized === '::1';
}

function getExpoDevHost(): string | null {
  const constants = Constants as typeof Constants & {
    manifest?: { debuggerHost?: string; hostUri?: string };
    manifest2?: { extra?: { expoClient?: { hostUri?: string } } };
    experienceUrl?: string;
  };

  const hostCandidates = [
    Constants.expoConfig?.hostUri,
    constants.manifest?.hostUri,
    constants.manifest?.debuggerHost,
    constants.manifest2?.extra?.expoClient?.hostUri,
    constants.experienceUrl,
    Constants.linkingUri,
  ];

  for (const candidate of hostCandidates) {
    const hostname = extractHostname(candidate);
    if (hostname) {
      return hostname;
    }
  }

  return null;
}

function getDevApiUrl(): ApiBaseUrlDiagnostics {
  const expoHost = getExpoDevHost();
  if (expoHost) {
    const resolvedHost =
      Platform.OS === 'android' && isLoopbackHostname(expoHost) ? '10.0.2.2' : expoHost;

    return {
      source: 'expo-dev-host',
      baseUrl: `http://${formatHostname(resolvedHost)}:${API_PORT}`,
      configuredApiUrl: null,
      expoDevHost: expoHost,
      platform: Platform.OS,
      isDev: __DEV__,
    };
  }

  if (Platform.OS === 'android') {
    return {
      source: 'android-emulator',
      baseUrl: `http://10.0.2.2:${API_PORT}`,
      configuredApiUrl: null,
      expoDevHost: null,
      platform: Platform.OS,
      isDev: __DEV__,
    };
  }

  return {
    source: 'loopback-fallback',
    baseUrl: `http://127.0.0.1:${API_PORT}`,
    configuredApiUrl: null,
    expoDevHost: null,
    platform: Platform.OS,
    isDev: __DEV__,
  };
}

function resolveApiBaseUrl(): ApiBaseUrlDiagnostics {
  const configuredApiUrl = getConfiguredApiUrl();
  if (configuredApiUrl) {
    return {
      source: 'env',
      baseUrl: configuredApiUrl,
      configuredApiUrl,
      expoDevHost: null,
      platform: Platform.OS,
      isDev: __DEV__,
    };
  }

  if (__DEV__) {
    return getDevApiUrl();
  }

  return {
    source: 'production-default',
    baseUrl: 'https://api.visioguard.app',
    configuredApiUrl: null,
    expoDevHost: null,
    platform: Platform.OS,
    isDev: __DEV__,
  };
}

export const API_BASE_URL_DIAGNOSTICS = resolveApiBaseUrl();
export const API_BASE_URL = API_BASE_URL_DIAGNOSTICS.baseUrl;

const AUTH_PUBLIC_PATHS = new Set([
  '/auth/login',
  '/auth/register',
  '/auth/refresh',
  '/auth/forgot-password',
]);
const SESSION_BOOTSTRAP_ALLOWED_PATHS = new Set(['/users/me']);

export class AuthenticationRequiredError extends Error {
  readonly status = 401;

  constructor(message = 'Not authenticated') {
    super(message);
    this.name = 'AuthenticationRequiredError';
  }
}

export function isAuthenticationRequiredError(
  error: unknown
): error is AuthenticationRequiredError {
  return error instanceof AuthenticationRequiredError;
}

export class ApiRequestError extends Error {
  readonly body: unknown;
  readonly path: string;
  readonly status: number;

  constructor(path: string, status: number, body: unknown, message?: string) {
    super(message ?? `HTTP ${status}`);
    this.name = 'ApiRequestError';
    this.path = path;
    this.status = status;
    this.body = body;
  }
}

export function isApiRequestError(error: unknown): error is ApiRequestError {
  return error instanceof ApiRequestError;
}

function normalizeAuthToken(token?: string | null): string | null {
  if (typeof token !== 'string') {
    return null;
  }

  const trimmed = token.trim();
  if (!trimmed) {
    return null;
  }

  const lowerCased = trimmed.toLowerCase();
  return lowerCased === 'null' || lowerCased === 'undefined' ? null : trimmed;
}

function getAuthStore() {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('../stores/authStore').useAuthStore;
}

function resetClientSessionForAuthFailure() {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('../utils/authSession').resetClientSession();
}

class ApiClient {
  private baseUrl: string;

  constructor(baseUrl: string) {
    this.baseUrl = baseUrl;
  }

  private getCandidateBaseUrls(): string[] {
    const candidates = new Set<string>([this.baseUrl, API_BASE_URL]);

    if (__DEV__) {
      candidates.add(getDevApiUrl().baseUrl);
    }

    return Array.from(candidates).filter(Boolean);
  }

  private isRetriableNetworkError(error: unknown): boolean {
    if (!(error instanceof Error)) {
      return false;
    }

    const message = error.message.toLowerCase();
    return (
      error.name === 'TypeError' ||
      message.includes('network request failed') ||
      message.includes('failed to fetch') ||
      message.includes('fetch failed') ||
      message.includes('load failed') ||
      message.includes('network error') ||
      message.includes('networkerror')
    );
  }

  private createConnectivityError(path: string, attemptedBaseUrls: readonly string[]): Error {
    const configuredUrl = API_BASE_URL_DIAGNOSTICS.configuredApiUrl ?? 'auto';
    return new Error(
      [
        `Unable to reach the backend for ${path}.`,
        `Tried: ${attemptedBaseUrls.join(', ')}.`,
        `Configured EXPO_PUBLIC_API_URL: ${configuredUrl}.`,
      ].join(' ')
    );
  }

  private requiresAuthentication(path: string): boolean {
    return !AUTH_PUBLIC_PATHS.has(path);
  }

  private getErrorDetail(data: unknown, status: number): string {
    if (data && typeof data === 'object' && 'detail' in data) {
      return String((data as { detail: unknown }).detail);
    }

    if (data && typeof data === 'object' && 'message' in data) {
      return String((data as { message: unknown }).message);
    }

    return `HTTP ${status}`;
  }

  private handleAuthenticationFailure(message = 'Not authenticated'): AuthenticationRequiredError {
    const authStore = getAuthStore().getState();
    const hadSession =
      Boolean(authStore.accessToken) ||
      Boolean(authStore.refreshToken) ||
      authStore.isAuthenticated;

    if (hadSession) {
      resetClientSessionForAuthFailure();
    } else {
      authStore.logout();
    }

    return new AuthenticationRequiredError(message);
  }

  private shouldBlockUnauthenticatedRequest(path: string): boolean {
    if (!this.requiresAuthentication(path)) {
      return false;
    }

    const authState = getAuthStore().getState();
    if (!authState.hasHydrated) {
      return false;
    }

    if (!authState.isAuthenticated || !normalizeAuthToken(authState.accessToken)) {
      return true;
    }

    if (
      !authState.sessionVerified &&
      !SESSION_BOOTSTRAP_ALLOWED_PATHS.has(path)
    ) {
      return true;
    }

    return false;
  }

  private getHeaders(isFormData = false): HeadersInit {
    const headers: Record<string, string> = {};
    if (!isFormData) {
      headers['Content-Type'] = 'application/json';
    }

    const token = normalizeAuthToken(getAuthStore().getState().accessToken);
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    return headers;
  }

  private buildRequestInit(init: RequestInit, isFormData: boolean): RequestInit {
    const headers = new Headers(init.headers ?? undefined);
    const authHeaders = this.getHeaders(isFormData) as Record<string, string>;

    for (const [key, value] of Object.entries(authHeaders)) {
      headers.set(key, value);
    }

    return {
      ...init,
      headers,
    };
  }

  private async parseBody(response: Response): Promise<any> {
    if (response.status === 204) {
      return null;
    }

    const contentType = response.headers.get('content-type') ?? '';
    if (contentType.includes('application/json')) {
      return response.json();
    }

    const text = await response.text();
    return text ? { detail: text } : null;
  }

  private async handleResponse<TResponse = any>(
    path: string,
    response: Response
  ): Promise<TResponse> {
    if (response.status === 401) {
      const data = await this.parseBody(response);
      const detail = this.getErrorDetail(data, response.status);

      if (this.requiresAuthentication(path)) {
        throw this.handleAuthenticationFailure(detail);
      }

      throw new Error(detail);
    }

    const data = await this.parseBody(response);
    if (!response.ok) {
      throw new ApiRequestError(
        path,
        response.status,
        data,
        this.getErrorDetail(data, response.status)
      );
    }

    return data as TResponse;
  }

  private async request<TResponse = any>(
    path: string,
    init: RequestInit,
    options?: {
      isFormData?: boolean;
    }
  ): Promise<TResponse> {
    const isFormData = options?.isFormData ?? false;

    if (this.shouldBlockUnauthenticatedRequest(path)) {
      throw this.handleAuthenticationFailure('Not authenticated');
    }

    const attemptedBaseUrls: string[] = [];
    let lastError: unknown;

    for (const candidateBaseUrl of this.getCandidateBaseUrls()) {
      attemptedBaseUrls.push(candidateBaseUrl);

      try {
        const response = await fetch(
          `${candidateBaseUrl}${path}`,
          this.buildRequestInit(init, isFormData)
        );
        this.baseUrl = candidateBaseUrl;
        return this.handleResponse<TResponse>(path, response);
      } catch (error) {
        lastError = error;

        if (!this.isRetriableNetworkError(error)) {
          throw error;
        }
      }
    }

    if (this.isRetriableNetworkError(lastError)) {
      throw this.createConnectivityError(path, attemptedBaseUrls);
    }

    throw lastError instanceof Error ? lastError : new Error('Request failed');
  }

  async post<TResponse = any>(path: string, body: unknown): Promise<TResponse> {
    return this.request<TResponse>(path, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  async get<TResponse = any>(path: string): Promise<TResponse> {
    return this.request<TResponse>(path, {
      method: 'GET',
    });
  }

  async patch<TResponse = any>(path: string, body: unknown): Promise<TResponse> {
    return this.request<TResponse>(path, {
      method: 'PATCH',
      body: JSON.stringify(body),
    });
  }

  async delete<TResponse = any>(path: string): Promise<TResponse> {
    return this.request<TResponse>(path, {
      method: 'DELETE',
    });
  }

  async uploadFile<TResponse = any>(
    path: string,
    fileUri: string,
    fieldName: string,
    extras?: Record<string, string>
  ): Promise<TResponse> {
    const formData = new FormData();

    const filename = fileUri.split('/').pop() || 'file';
    const ext = filename.split('.').pop()?.toLowerCase();
    const mimeTypes: Record<string, string> = {
      jpg: 'image/jpeg',
      jpeg: 'image/jpeg',
      png: 'image/png',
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

    formData.append(
      fieldName,
      {
        uri: fileUri,
        name: filename,
        type: mimeTypes[ext || ''] || 'application/octet-stream',
      } as any
    );

    if (extras) {
      for (const [key, value] of Object.entries(extras)) {
        formData.append(key, value);
      }
    }

    return this.request<TResponse>(path, {
      method: 'POST',
      body: formData,
    }, {
      isFormData: true,
    });
  }
}

export const api = new ApiClient(API_BASE_URL);
