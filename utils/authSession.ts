import { setLanguage } from '@/i18n';
import { clearPreRegistrationPreferences } from '@/services/preRegistrationPreferences';
import { useAppStore } from '@/stores/appStore';
import { useAuthStore } from '@/stores/authStore';
import type { AppLanguage } from '@/stores/settingsStore';
import type { AppMode } from '@/stores/settingsStore';
import { useSettingsStore } from '@/stores/settingsStore';
import type { UserProfileResponse } from '@/types/auth';
import { areProfilePermissionsGranted, getAccountModeFromProfile } from '@/utils/postLoginFlow';
import { normalizeAccountRole } from '@/utils/roles';

export function applyAuthenticatedProfile(
  user: UserProfileResponse,
  fallbackMode: AppMode
): {
  accountMode: AppMode;
  profileLanguage: AppLanguage;
} {
  const authStore = useAuthStore.getState();
  const settingsStore = useSettingsStore.getState();
  const accountRole = normalizeAccountRole(user.role);

  if (!accountRole) {
    throw new Error('Authentication failed: profile role unavailable');
  }

  const accountMode = getAccountModeFromProfile(user, fallbackMode);
  const profileLanguage =
    user.settings?.language ?? user.language ?? settingsStore.settings.language;

  authStore.setRole(accountRole);
  authStore.setSessionVerified(true);

  settingsStore.setProfile(user.id, user.full_name, user.email);
  settingsStore.setPreferredAuthScreen('login');
  settingsStore.updateSettings({
    ...(user.settings ?? {}),
    language: profileLanguage,
    mode: accountMode,
  });
  settingsStore.setPairingOnboardingComplete(
    accountMode === 'assistant' || settingsStore.pairingOnboardingComplete
  );
  settingsStore.setPermissionsOnboardingComplete(
    accountMode === 'assistant' || areProfilePermissionsGranted(user)
  );

  return {
    accountMode,
    profileLanguage,
  };
}

export async function finalizeAuthenticatedProfile(
  user: UserProfileResponse,
  fallbackMode: AppMode
): Promise<{
  accountMode: AppMode;
  profileLanguage: AppLanguage;
}> {
  const result = applyAuthenticatedProfile(user, fallbackMode);
  await setLanguage(result.profileLanguage);
  await clearPreRegistrationPreferences();
  return result;
}

export function resetClientSession(): void {
  useAuthStore.getState().logout();

  const settingsStore = useSettingsStore.getState();
  settingsStore.setPreferredAuthScreen('login');
  settingsStore.clearProfile();
  settingsStore.setPairingOnboardingComplete(false);
  settingsStore.setPermissionsOnboardingComplete(false);

  useAppStore.getState().resetRuntimeState();

  try {
    require('../services/realtime').realtimeClient.disconnect();
  } catch {
    // Ignore realtime cleanup failures.
  }

  try {
    void require('../services/emergencyLocationTracking')
      .stopEmergencyLocationTracking()
      .catch(() => undefined);
  } catch {
    // Ignore tracking cleanup failures.
  }
}
