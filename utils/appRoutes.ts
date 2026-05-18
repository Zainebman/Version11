import type { AppMode } from '@/stores/settingsStore';
import {
  getHomeRouteForRole,
  getModeForRole,
  getRoleFromMode,
  getRoleFromRouteSegment,
  type AccountRole,
} from '@/utils/roles';

export type HomeRoute = '/blind/home' | '/malvoyant/home' | '/assistant/home';
export type EntryRoute =
  | HomeRoute
  | '/preauth/language'
  | '/preauth/mode'
  | '/preauth/register'
  | '/preauth/login'
  | '/pairing'
  | '/pairing/code-display'
  | '/auth/pairing-display'
  | '/auth/permissions'
  | '/onboarding/language';

interface EntryRouteState {
  isAuthenticated: boolean;
  role: AccountRole | null;
  preferredAuthScreen: 'register' | 'login';
  registrationLanguageSelected: boolean;
  registrationModeSelected: boolean;
  pairingOnboardingComplete: boolean;
  permissionsOnboardingComplete: boolean;
  mode: AppMode;
}

const AUTHENTICATED_SHARED_SEGMENTS = new Set([
  'assist',
  'camera',
  'navigation',
  'pairing',
  'settings',
]);

export function getHomeRouteForMode(mode: AppMode): HomeRoute {
  return getHomeRouteForRole(getRoleFromMode(mode));
}

export function requiresPairingIdentity(mode: AppMode): boolean {
  return mode === 'blind' || mode === 'low_vision';
}

export function getCurrentRouteFromSegments(segments: readonly string[]): string {
  if (segments.length === 0) {
    return '/';
  }

  return `/${segments.join('/')}`;
}

function getNextRegistrationRoute(
  state: Pick<EntryRouteState, 'registrationLanguageSelected' | 'registrationModeSelected'>
): '/preauth/language' | '/preauth/mode' | '/preauth/register' {
  if (!state.registrationLanguageSelected) {
    return '/preauth/language';
  }

  if (!state.registrationModeSelected) {
    return '/preauth/mode';
  }

  return '/preauth/register';
}

function getDefaultUnauthenticatedRoute(state: EntryRouteState): EntryRoute {
  if (state.preferredAuthScreen === 'login') {
    return '/preauth/login';
  }

  return getNextRegistrationRoute(state);
}

function getCanonicalUnauthenticatedRoute(currentRoute: string): string | null {
  switch (currentRoute) {
    case '/preauth/language':
    case '/onboarding/language':
      return 'language';
    case '/preauth/mode':
    case '/onboarding/mode':
      return 'mode';
    case '/preauth/register':
    case '/auth/register':
      return 'register';
    case '/preauth/login':
    case '/auth/login':
      return 'login';
    case '/auth/forgot-password':
      return 'forgot-password';
    default:
      return null;
  }
}

export function resolveEntryRoute(state: EntryRouteState): EntryRoute {
  const accountMode = state.role ? getModeForRole(state.role) : state.mode;

  if (state.isAuthenticated && state.role) {
    return getHomeRouteForRole(state.role);
  }

  if (!state.isAuthenticated) {
    return getDefaultUnauthenticatedRoute(state);
  }

  if (requiresPairingIdentity(accountMode) && !state.pairingOnboardingComplete) {
    return '/auth/pairing-display';
  }

  if (requiresPairingIdentity(accountMode) && !state.permissionsOnboardingComplete) {
    return '/auth/permissions';
  }

  return getHomeRouteForMode(accountMode);
}

export function getProtectedRedirect(
  segments: readonly string[],
  state: EntryRouteState
): EntryRoute | null {
  const topLevelSegment = segments[0];
  const currentRoute = getCurrentRouteFromSegments(segments);
  const accountMode = state.role ? getModeForRole(state.role) : state.mode;
  const canonicalUnauthenticatedRoute = getCanonicalUnauthenticatedRoute(currentRoute);

  if (state.isAuthenticated && state.role) {
    const assignedHomeRoute = getHomeRouteForRole(state.role);
    const requestedRole = getRoleFromRouteSegment(topLevelSegment);

    if (!topLevelSegment) {
      return assignedHomeRoute;
    }

    if (requestedRole) {
      return requestedRole === state.role ? null : assignedHomeRoute;
    }

    if (topLevelSegment === 'auth' || topLevelSegment === 'onboarding' || topLevelSegment === 'preauth') {
      return assignedHomeRoute;
    }

    if (AUTHENTICATED_SHARED_SEGMENTS.has(topLevelSegment)) {
      return null;
    }

    return null;
  }

  if (!state.isAuthenticated) {
    switch (canonicalUnauthenticatedRoute) {
      case 'language':
      case 'login':
      case 'forgot-password':
        return null;
      case 'mode':
        return state.registrationLanguageSelected ? null : '/preauth/language';
      case 'register':
        return state.registrationLanguageSelected && state.registrationModeSelected
          ? null
          : getNextRegistrationRoute(state);
      default:
        return getDefaultUnauthenticatedRoute(state);
    }
  }

  if (requiresPairingIdentity(accountMode) && !state.pairingOnboardingComplete) {
    return currentRoute === '/auth/pairing-display' || topLevelSegment === 'pairing'
      ? null
      : '/auth/pairing-display';
  }

  if (requiresPairingIdentity(accountMode) && !state.permissionsOnboardingComplete) {
    return topLevelSegment === 'auth' && segments[1] === 'permissions'
      ? null
      : '/auth/permissions';
  }

  if (!topLevelSegment) {
    return getHomeRouteForMode(accountMode);
  }

  if (topLevelSegment === 'auth' || topLevelSegment === 'onboarding' || topLevelSegment === 'preauth') {
    return getHomeRouteForMode(accountMode);
  }

  if (getRoleFromRouteSegment(topLevelSegment)) {
    return null;
  }

  return null;
}
