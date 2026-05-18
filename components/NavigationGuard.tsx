import { useLanguage } from '@/i18n/LanguageContext';
import { api } from '@/services/apiClient';
import { getSanitizedAccessToken, useAuthStore } from '@/stores/authStore';
import { useSettingsStore } from '@/stores/settingsStore';
import type { UserProfileResponse } from '@/types/auth';
import { finalizeAuthenticatedProfile, resetClientSession } from '@/utils/authSession';
import { getProtectedRedirect } from '@/utils/appRoutes';
import { getRoleDisplayName, getRoleFromRouteSegment } from '@/utils/roles';
import { useRouter, useSegments } from 'expo-router';
import { useEffect, useRef, useState } from 'react';

const SESSION_VERIFY_TIMEOUT_MS = 10000;

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  let timeoutId: ReturnType<typeof setTimeout> | null = null;

  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timeoutId = setTimeout(() => {
          reject(new Error(message));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timeoutId) {
      clearTimeout(timeoutId);
    }
  }
}

export function NavigationGuard() {
  const router = useRouter();
  const segments = useSegments();
  const { speak } = useLanguage();

  const accessToken = useAuthStore((state) => state.accessToken);
  const role = useAuthStore((state) => state.role);
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
  const sessionVerified = useAuthStore((state) => state.sessionVerified);
  const authHydrated = useAuthStore((state) => state.hasHydrated);
  const setRole = useAuthStore((state) => state.setRole);
  const setSessionVerified = useAuthStore((state) => state.setSessionVerified);

  const preferredAuthScreen = useSettingsStore((state) => state.preferredAuthScreen);
  const registrationDraft = useSettingsStore((state) => state.registrationDraft);
  const pairingOnboardingComplete = useSettingsStore(
    (state) => state.pairingOnboardingComplete
  );
  const permissionsOnboardingComplete = useSettingsStore(
    (state) => state.permissionsOnboardingComplete
  );
  const mode = useSettingsStore((state) => state.settings.mode);
  const language = useSettingsStore((state) => state.settings.language);
  const settingsHydrated = useSettingsStore((state) => state.hasHydrated);

  const currentRoute = segments.length > 0 ? `/${segments.join('/')}` : '/';
  const [entryFlowReady, setEntryFlowReady] = useState(false);
  const announcedModeRef = useRef<string | null>(null);
  const normalizedAccessToken = getSanitizedAccessToken(accessToken);

  useEffect(() => {
    if (!settingsHydrated || !authHydrated) {
      return;
    }

    let isMounted = true;

    const verifySession = async () => {
      setEntryFlowReady(false);

      if (!isAuthenticated) {
        announcedModeRef.current = null;
        setSessionVerified(false);
        if (isMounted) {
          setEntryFlowReady(true);
        }
        return;
      }

      if (!normalizedAccessToken) {
        resetClientSession();
        setRole(null);
        setSessionVerified(false);
        if (isMounted) {
          setEntryFlowReady(true);
        }
        return;
      }

      if (role && sessionVerified) {
        if (isMounted) {
          setEntryFlowReady(true);
        }
        return;
      }

      await speak('Verifying profile... loading your interface.', { lang: language });

      try {
        const user = await withTimeout(
          api.get<UserProfileResponse>('/users/me'),
          SESSION_VERIFY_TIMEOUT_MS,
          'Session verification timed out'
        );
        await finalizeAuthenticatedProfile(user, mode);
        const verifiedRole = useAuthStore.getState().role;

        if (!verifiedRole) {
          throw new Error('Profile role unavailable');
        }
      } catch (error) {
        console.warn('[navigation-guard] Session verification failed', error);
        announcedModeRef.current = null;
        resetClientSession();
        setRole(null);
        setSessionVerified(false);
      } finally {
        if (isMounted) {
          setEntryFlowReady(true);
        }
      }
    };

    void verifySession();

    return () => {
      isMounted = false;
    };
  }, [
    authHydrated,
    isAuthenticated,
    language,
    mode,
    normalizedAccessToken,
    role,
    sessionVerified,
    setRole,
    setSessionVerified,
    settingsHydrated,
    speak,
  ]);

  useEffect(() => {
    if (!entryFlowReady || !authHydrated || !settingsHydrated) {
      return;
    }

    const redirect = getProtectedRedirect(segments, {
      isAuthenticated,
      role,
      preferredAuthScreen,
      registrationLanguageSelected: Boolean(registrationDraft.language),
      registrationModeSelected: Boolean(registrationDraft.mode),
      pairingOnboardingComplete,
      permissionsOnboardingComplete,
      mode,
    });

    if (redirect && redirect !== currentRoute) {
      router.replace(redirect as any);
    }
  }, [
    authHydrated,
    currentRoute,
    entryFlowReady,
    isAuthenticated,
    mode,
    pairingOnboardingComplete,
    permissionsOnboardingComplete,
    preferredAuthScreen,
    registrationDraft.language,
    registrationDraft.mode,
    role,
    router,
    segments,
    settingsHydrated,
  ]);

  useEffect(() => {
    if (!entryFlowReady || !role || !normalizedAccessToken) {
      return;
    }

    const routeRole = getRoleFromRouteSegment(segments[0]);
    const secondSegment = segments[1] as string | undefined;
    const isRoleHome =
      routeRole === role &&
      (secondSegment === 'home' || secondSegment === 'index' || !secondSegment);

    if (!isRoleHome) {
      return;
    }

    const announcementKey = `${normalizedAccessToken}:${role}`;
    if (announcedModeRef.current === announcementKey) {
      return;
    }

    announcedModeRef.current = announcementKey;
    const timer = setTimeout(() => {
      void speak(`Welcome. ${getRoleDisplayName(role)} mode activated.`);
    }, 500);

    return () => clearTimeout(timer);
  }, [entryFlowReady, normalizedAccessToken, role, segments, speak]);

  return null;
}
