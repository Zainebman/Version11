import { api } from '@/services/apiClient';
import { useAppStore } from '@/stores/appStore';
import { AppMode, useSettingsStore } from '@/stores/settingsStore';
import type { UserProfileResponse } from '@/types/auth';
import { getHomeRouteForMode, requiresPairingIdentity, type HomeRoute } from '@/utils/appRoutes';
import { getModeForRole, normalizeAccountRole } from '@/utils/roles';

export type PairingStatus = {
  id: string;
  status: string;
  blind_user_id: string;
  assistant_user_id?: string | null;
  pairing_code?: string | null;
  invite_code?: string | null;
  blind_user_name?: string | null;
  assistant_user_name?: string | null;
};

export type PostLoginRoute =
  | '/pairing'
  | '/pairing/code-display'
  | '/auth/pairing-display'
  | '/auth/permissions'
  | HomeRoute;

export function getAccountModeFromProfile(
  user: Pick<UserProfileResponse, 'role' | 'settings'>,
  fallbackMode: AppMode = 'blind'
): AppMode {
  const role = normalizeAccountRole(user.role);
  return role ? getModeForRole(role) : fallbackMode;
}

export function hasActivePairing(pairings: readonly PairingStatus[] = []): boolean {
  return pairings.some((pairing) => pairing.status === 'active');
}

export function areProfilePermissionsGranted(user: UserProfileResponse): boolean {
  const permissions = user.permission_status;
  return Boolean(
    permissions &&
      permissions.camera_status === 'granted' &&
      permissions.microphone_status === 'granted' &&
      permissions.location_status === 'granted'
  );
}

export function getRouteAfterPairing(
  mode: AppMode,
  permissionsComplete: boolean
): '/auth/permissions' | HomeRoute {
  return permissionsComplete ? getHomeRouteForMode(mode) : '/auth/permissions';
}

function isBlindProfile(user: UserProfileResponse, mode: AppMode): boolean {
  const role = normalizeAccountRole(user.role);
  return (
    requiresPairingIdentity(mode) ||
    role === 'blind' ||
    role === 'malvoyant'
  );
}

export async function preparePostLoginRoute(
  user: UserProfileResponse,
  fallbackMode: AppMode
): Promise<PostLoginRoute> {
  const settingsStore = useSettingsStore.getState();
  const appStore = useAppStore.getState();
  const mode = getAccountModeFromProfile(user, fallbackMode);
  const permissionsComplete = areProfilePermissionsGranted(user);

  if (!isBlindProfile(user, mode)) {
    settingsStore.setPairingOnboardingComplete(true);
    settingsStore.setPermissionsOnboardingComplete(true);
    return getHomeRouteForMode(mode);
  }

  settingsStore.setPermissionsOnboardingComplete(permissionsComplete);

  let pairings: PairingStatus[] = [];
  try {
    pairings = await api.get<PairingStatus[]>('/pairing/status');
  } catch {
    pairings = [];
  }

  appStore.setPairings(pairings);
  const pairingComplete =
    user.connection_status === 'active' ||
    hasActivePairing(pairings) ||
    settingsStore.pairingOnboardingComplete;
  settingsStore.setPairingOnboardingComplete(pairingComplete);

  if (!pairingComplete) {
    return '/auth/pairing-display';
  }

  return getRouteAfterPairing(mode, permissionsComplete);
}

export async function preparePostRegistrationRoute(
  user: UserProfileResponse,
  fallbackMode: AppMode
): Promise<PostLoginRoute> {
  const settingsStore = useSettingsStore.getState();
  const mode = getAccountModeFromProfile(user, fallbackMode);

  if (isBlindProfile(user, mode)) {
    settingsStore.setPermissionsOnboardingComplete(areProfilePermissionsGranted(user));
    settingsStore.setPairingOnboardingComplete(false);
    return '/pairing/code-display';
  }

  settingsStore.setPairingOnboardingComplete(false);
  settingsStore.setPermissionsOnboardingComplete(true);
  return '/pairing';
}
