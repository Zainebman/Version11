import { AppRuntimeBootstrap } from '@/components/AppRuntimeBootstrap';
import { EmergencyCallProvider } from '@/components/EmergencyCallProvider';
import { GlobalEmergencyOverlay } from '@/components/GlobalEmergencyOverlay';
import { NavigationGuard } from '@/components/NavigationGuard';
import { LanguageProvider, useLanguage } from '@/i18n/LanguageContext';
import { hasAuthenticatedSession, useAuthStore } from '@/stores/authStore';
import { Stack, useGlobalSearchParams, useSegments } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import 'react-native-reanimated';

const SCREEN_TITLE_KEYS: Record<string, string> = {
  '/preauth/language': 'preauth.language.title',
  '/preauth/mode': 'preauth.mode.title',
  '/preauth/register': 'auth.signUp',
  '/preauth/login': 'auth.signIn',
  '/onboarding/language': 'onboarding.selectLanguage',
  '/onboarding/mode': 'onboarding.selectMode',
  '/auth/login': 'auth.signIn',
  '/auth/register': 'auth.signUp',
  '/auth/pairing-display': 'pairing.identityTitle',
  '/auth/permissions': 'permissions.title',
  '/auth/forgot-password': 'auth.forgotPassword',
  '/(blind)': 'home.title',
  '/(blind)/history': 'home.recentActivity',
  '/(lowvision)': 'home.title',
  '/(lowvision)/history': 'home.recentActivity',
  '/(assistant)': 'dashboard.title',
  '/(assistant)/history': 'dashboard.history',
  '/(assistant)/settings': 'assistantSettings.settings',
  '/blind/home': 'home.title',
  '/blind/history': 'home.recentActivity',
  '/malvoyant/home': 'home.title',
  '/malvoyant/history': 'home.recentActivity',
  '/assistant/home': 'dashboard.title',
  '/assistant/history': 'dashboard.history',
  '/assistant/settings': 'assistantSettings.settings',
  '/camera/framing': 'camera.title',
  '/camera/ocr': 'ocr.title',
  '/camera/scene': 'scene.title',
  '/camera/expiry': 'expiry.title',
  '/camera/hazard': 'hazard.title',
  '/navigation/route': 'navigation.title',
  '/pairing': 'pairing.title',
  '/pairing/index': 'pairing.title',
  '/assist/session': 'assist.title',
  '/settings': 'settings.title',
  '/settings/index': 'settings.title',
  '/settings/privacy': 'settings.privacy',
  '/settings/permissions': 'settings.permissions',
};

function ScreenTitleAnnouncer() {
  const segments = useSegments();
  const searchParams = useGlobalSearchParams<{ mode?: string | string[] }>();
  const { speak } = useLanguage();
  const routeKey = segments.length > 0 ? `/${segments.join('/')}` : '/';

  useEffect(() => {
    const mode = Array.isArray(searchParams.mode) ? searchParams.mode[0] : searchParams.mode;
    const titleKey =
      routeKey === '/camera/ocr'
        ? mode === 'object_analysis'
          ? 'home.objectAnalysis'
          : mode === 'expiry_check'
            ? 'expiry.title'
            : SCREEN_TITLE_KEYS[routeKey]
        : SCREEN_TITLE_KEYS[routeKey];

    if (!titleKey) {
      return;
    }

    const timer = setTimeout(() => {
      void speak(titleKey);
    }, 300);

    return () => clearTimeout(timer);
  }, [routeKey, searchParams.mode, speak]);

  return null;
}

function AuthenticatedRuntimeServices() {
  const authHydrated = useAuthStore((state) => state.hasHydrated);
  const accessToken = useAuthStore((state) => state.accessToken);
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
  const sessionVerified = useAuthStore((state) => state.sessionVerified);
  const sessionReady = hasAuthenticatedSession({
    accessToken,
    hasHydrated: authHydrated,
    isAuthenticated,
    sessionVerified,
  });

  return sessionReady ? <AppRuntimeBootstrap /> : null;
}

function RootNavigator() {
  const { currentLang, isRTL } = useLanguage();

  return (
    <GestureHandlerRootView
      key={currentLang}
      style={{ flex: 1, direction: isRTL ? 'rtl' : 'ltr' }}
    >
      <StatusBar style="light" />
      <NavigationGuard />
      <EmergencyCallProvider>
        <AuthenticatedRuntimeServices />
        <ScreenTitleAnnouncer />
        <GlobalEmergencyOverlay>
          <Stack
            screenOptions={{
              headerShown: false,
              contentStyle: { backgroundColor: '#0A0A1A' },
              animation: isRTL ? 'slide_from_left' : 'slide_from_right',
            }}
          >
            <Stack.Screen name="index" />
            <Stack.Screen name="preauth/language" />
            <Stack.Screen name="preauth/mode" />
            <Stack.Screen name="preauth/register" />
            <Stack.Screen name="preauth/login" />
            <Stack.Screen name="onboarding/language" />
            <Stack.Screen name="onboarding/mode" />
            <Stack.Screen name="auth/login" />
            <Stack.Screen name="auth/register" />
            <Stack.Screen name="auth/pairing-display" />
            <Stack.Screen name="auth/permissions" />
            <Stack.Screen name="auth/forgot-password" />
            <Stack.Screen name="(blind)" options={{ headerShown: false }} />
            <Stack.Screen name="(lowvision)" options={{ headerShown: false }} />
            <Stack.Screen name="(assistant)" options={{ headerShown: false }} />
            <Stack.Screen name="blind" options={{ headerShown: false }} />
            <Stack.Screen name="malvoyant" options={{ headerShown: false }} />
            <Stack.Screen name="assistant" options={{ headerShown: false }} />
            <Stack.Screen name="camera/framing" options={{ presentation: 'fullScreenModal' }} />
            <Stack.Screen name="camera/ocr" options={{ presentation: 'fullScreenModal' }} />
            <Stack.Screen name="camera/scene" options={{ presentation: 'fullScreenModal' }} />
            <Stack.Screen name="camera/expiry" options={{ presentation: 'fullScreenModal' }} />
            <Stack.Screen name="camera/hazard" options={{ presentation: 'fullScreenModal' }} />
            <Stack.Screen name="navigation/route" options={{ presentation: 'fullScreenModal' }} />
            <Stack.Screen name="pairing/index" />
            <Stack.Screen name="pairing/code-display" />
            <Stack.Screen name="assist/session" options={{ presentation: 'fullScreenModal' }} />
            <Stack.Screen name="settings/index" />
            <Stack.Screen name="settings/privacy" />
            <Stack.Screen name="settings/permissions" />
          </Stack>
        </GlobalEmergencyOverlay>
      </EmergencyCallProvider>
    </GestureHandlerRootView>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <LanguageProvider>
        <RootNavigator />
      </LanguageProvider>
    </SafeAreaProvider>
  );
}
