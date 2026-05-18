import { useTranslation } from '@/i18n/LanguageContext';
import { hapticFeedback, speak, stopSpeaking } from '@/services/accessibility';
import {
  analyzeEverything,
  analyzeObject,
  checkExpiryDate,
  isVisionApiConfigured,
  type ObjectAnalysisLanguage,
  type ObjectAnalysisUserProfile,
  performOCR,
  VisionApiError,
} from '@/services/visionApi';
import {
  getSanitizedAccessToken,
  hasAuthenticatedSession,
  useAuthStore,
} from '@/stores/authStore';
import { useSettingsStore, type AppLanguage, type AppMode } from '@/stores/settingsStore';
import { FontAwesome5 } from '@expo/vector-icons';
import {
  CameraView,
  type CameraCapturedPicture,
  type CameraMountError,
  useCameraPermissions,
} from 'expo-camera';
import { File } from 'expo-file-system';
import * as Haptics from 'expo-haptics';
import * as Speech from 'expo-speech';
import { Redirect, router, useLocalSearchParams } from 'expo-router';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

type ScannerState = 'camera' | 'empty' | 'error' | 'result';
type ScannerMode = 'expiry_check' | 'ocr' | 'object_analysis';
type CaptureAnalysisMode = 'selected_mode' | 'everything';
type CameraScannerParams = {
  captureOnAnyTap?: string | string[];
  language?: string | string[];
  mode?: string | string[];
  userProfile?: string | string[];
};

type HandleCaptureOptions = {
  analysisMode?: CaptureAnalysisMode;
  skipPreCaptureHaptic?: boolean;
  skipProcessingAnnouncement?: boolean;
  skipSpeechReset?: boolean;
};

const ACCENT = '#00C853';
const SURFACE = '#0F1B26';
const SURFACE_BORDER = '#22313D';
const TEXT_PRIMARY = '#F8FAFC';
const TEXT_SECONDARY = '#A9BBC6';
const speechVoiceCache = new Map<string, Promise<string | null>>();

function getScannerMode(mode: string | string[] | undefined): ScannerMode {
  const resolvedMode = Array.isArray(mode) ? mode[0] : mode;
  if (resolvedMode === 'object_analysis') {
    return 'object_analysis';
  }

  if (resolvedMode === 'expiry_check') {
    return 'expiry_check';
  }

  return 'ocr';
}

function getSingleParamValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function getBooleanParamValue(value: string | string[] | undefined): boolean {
  const resolvedValue = getSingleParamValue(value)?.trim().toLowerCase();
  return resolvedValue === '1' || resolvedValue === 'true' || resolvedValue === 'yes';
}

function getBase64FromPhoto(photo: CameraCapturedPicture): string | null {
  if (photo.base64) {
    return photo.base64;
  }

  if (photo.uri.startsWith('data:')) {
    return photo.uri.split(',')[1] ?? null;
  }

  return null;
}

function getMimeType(photo: CameraCapturedPicture): string {
  if (photo.uri.startsWith('data:')) {
    const match = photo.uri.match(/^data:(.*?);base64,/i);
    if (match?.[1]) {
      return match[1];
    }
  }

  if (photo.uri.toLowerCase().endsWith('.png')) {
    return 'image/png';
  }

  return 'image/jpeg';
}

function normalizeObjectAnalysisProfile(
  value: string | undefined,
  fallbackMode: AppMode
): ObjectAnalysisUserProfile {
  if (value === 'blind' || value === 'low_vision') {
    return value;
  }

  return fallbackMode === 'low_vision' ? 'low_vision' : 'blind';
}

function normalizeObjectAnalysisLanguage(
  value: string | undefined,
  fallbackLanguage: AppLanguage
): ObjectAnalysisLanguage {
  if (value === 'ar' || value === 'en' || value === 'fr') {
    return value;
  }

  return fallbackLanguage === 'ar' || fallbackLanguage === 'en' ? fallbackLanguage : 'fr';
}

function cleanupCapturedFile(uri?: string): void {
  if (!uri || !uri.startsWith('file://')) {
    return;
  }

  try {
    const file = new File(uri);
    if (file.exists) {
      file.delete();
    }
  } catch {
    // Camera captures are stored in cache. Cleanup is best-effort.
  }
}

function getSpeechLanguage(language: string): 'ar-SA' | 'en-US' | 'fr-FR' {
  if (language === 'ar') {
    return 'ar-SA';
  }

  if (language === 'en') {
    return 'en-US';
  }

  return 'fr-FR';
}

function getLongPressFullAnalysisHint(language: ObjectAnalysisLanguage): string {
  switch (language) {
    case 'ar':
      return '\u0627\u0636\u063a\u0637 \u0645\u0637\u0648\u0644\u0627\u064b \u0644\u062a\u0634\u063a\u064a\u0644 \u062a\u062d\u0644\u064a\u0644 \u0634\u0627\u0645\u0644 \u0644\u0644\u0635\u0648\u0631\u0629.';
    case 'en':
      return 'Long press for full image analysis.';
    default:
      return "Appui long pour une analyse complete de l'image.";
  }
}

async function getSpeechVoice(language: 'ar-SA' | 'en-US' | 'fr-FR'): Promise<string | null> {
  if (language !== 'ar-SA') {
    return null;
  }

  const cachedVoice = speechVoiceCache.get(language);
  if (cachedVoice) {
    return cachedVoice;
  }

  const nextVoice = Speech.getAvailableVoicesAsync()
    .then((voices) => {
      const normalizedLanguage = language.toLowerCase();
      const exactMatch = voices.find(
        (voice) => voice.language?.toLowerCase() === normalizedLanguage
      );
      const regionalMatch = voices.find((voice) => voice.language?.toLowerCase().startsWith('ar'));

      return exactMatch?.identifier ?? regionalMatch?.identifier ?? null;
    })
    .catch(() => null);

  speechVoiceCache.set(language, nextVoice);
  return nextVoice;
}

export default function CameraScanner() {
  const { t } = useTranslation();
  const params = useLocalSearchParams<CameraScannerParams>();
  const authHydrated = useAuthStore((state) => state.hasHydrated);
  const accessToken = useAuthStore((state) => state.accessToken);
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
  const sessionVerified = useAuthStore((state) => state.sessionVerified);
  const settingsLanguage = useSettingsStore((state) => state.settings.language);
  const settingsMode = useSettingsStore((state) => state.settings.mode);
  const fontScale = useSettingsStore((state) => state.settings.font_scale);
  const analysisLanguage = normalizeObjectAnalysisLanguage(
    getSingleParamValue(params.language),
    settingsLanguage
  );
  const analysisUserProfile = normalizeObjectAnalysisProfile(
    getSingleParamValue(params.userProfile),
    settingsMode
  );
  const scannerMode = getScannerMode(params.mode);
  const isObjectAnalysisMode = scannerMode === 'object_analysis';
  const isExpiryCheckMode = scannerMode === 'expiry_check';
  const captureOnAnyTap = settingsMode === 'blind' || getBooleanParamValue(params.captureOnAnyTap);
  const screenTitle = isObjectAnalysisMode
    ? t('home.objectAnalysis')
    : isExpiryCheckMode
      ? t('expiry.title')
      : t('ocr.title');
  const processingLabel = t('camera.analyzing');
  const idleGuidanceLabel = captureOnAnyTap ? t('camera.tapAnywhereToCapture') : t('camera.goodFrame');
  const idleGuidanceSubtext = captureOnAnyTap
    ? `${t('camera.captureAnywhereHint')} ${getLongPressFullAnalysisHint(analysisLanguage)}`
    : t('permissions.cameraReason');
  const captureAccessibilityLabel = captureOnAnyTap
    ? t('camera.doubleTapToCapture')
    : t('camera.capture');
  const emptyResultMessage = isObjectAnalysisMode
    ? t('scene.noObjects')
    : isExpiryCheckMode
      ? t('expiry.noDate')
      : t('ocr.noText');
  const [permission, requestPermission] = useCameraPermissions();
  const [isCameraReady, setIsCameraReady] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [scannerState, setScannerState] = useState<ScannerState>('camera');
  const [detectedText, setDetectedText] = useState('');
  const [feedbackMessage, setFeedbackMessage] = useState<string | null>(null);
  const cameraRef = useRef<CameraView>(null);
  const captureGestureLockRef = useRef(false);
  const isProcessingRef = useRef(false);
  const requestAbortRef = useRef<AbortController | null>(null);
  const speechRequestIdRef = useRef(0);
  const apiConfigured = isVisionApiConfigured();
  const sanitizedAccessToken = getSanitizedAccessToken(accessToken);
  const hasAuthenticatedIdentity =
    authHydrated && isAuthenticated && Boolean(sanitizedAccessToken);
  const sessionReady = hasAuthenticatedSession({
    accessToken,
    hasHydrated: authHydrated,
    isAuthenticated,
    sessionVerified,
  });

  useEffect(() => {
    if (!permission) {
      return;
    }

    if (!permission.granted && permission.canAskAgain) {
      void requestPermission();
    }
  }, [permission, requestPermission]);

  useEffect(() => {
    if (permission?.granted && scannerState === 'camera' && apiConfigured) {
      void speak(idleGuidanceLabel, analysisLanguage);
    }
  }, [analysisLanguage, apiConfigured, idleGuidanceLabel, permission?.granted, scannerState]);

  useEffect(() => {
    return () => {
      captureGestureLockRef.current = false;
      isProcessingRef.current = false;
      requestAbortRef.current?.abort();
      speechRequestIdRef.current += 1;
      stopSpeaking();
    };
  }, []);

  const resetScanner = useCallback(() => {
    setDetectedText('');
    setFeedbackMessage(null);
    setIsCameraReady(false);
    captureGestureLockRef.current = false;
    isProcessingRef.current = false;
    setIsProcessing(false);
    setScannerState('camera');
  }, []);

  const speakDetectedText = useCallback(
    (text: string) => {
      if (!text.trim()) {
        return;
      }

      const requestId = speechRequestIdRef.current + 1;
      speechRequestIdRef.current = requestId;
      stopSpeaking();
      void (async () => {
        const speechLanguage = getSpeechLanguage(analysisLanguage);
        const voice = await getSpeechVoice(speechLanguage);

        if (requestId !== speechRequestIdRef.current) {
          return;
        }

        Speech.speak(text, {
          language: speechLanguage,
          rate: 0.9,
          ...(voice ? { voice } : {}),
        });
      })();
    },
    [analysisLanguage]
  );

  const readDetectedText = useCallback(async () => {
    if (!detectedText.trim()) {
      return;
    }

    await hapticFeedback('light');
    speakDetectedText(detectedText);
  }, [detectedText, speakDetectedText]);

  const handleCameraReady = useCallback(() => {
    setIsCameraReady(true);
  }, []);

  const handleCameraMountError = useCallback(
    (event: CameraMountError) => {
      const message = event.message || t('common.error');
      setIsCameraReady(false);
      setFeedbackMessage(message);
      setScannerState('error');
    },
    [t]
  );

  const handleOpenSettings = useCallback(async () => {
    await hapticFeedback('light');
    try {
      await Linking.openSettings();
    } catch {
      await speak(t('permissions.required'), analysisLanguage);
    }
  }, [analysisLanguage, t]);

  const handleCapture = useCallback(async (options: HandleCaptureOptions = {}) => {
    if (isProcessingRef.current) {
      return;
    }

    if (!cameraRef.current) {
      return;
    }

    if (!isCameraReady) {
      return;
    }

    if (!apiConfigured) {
      router.replace('/settings' as any);
      return;
    }

    const camera = cameraRef.current;
    if (!camera) {
      return;
    }

    let photo: CameraCapturedPicture | undefined;

    try {
      const captureAnalysisMode = options.analysisMode ?? 'selected_mode';
      if (!options.skipSpeechReset) {
        stopSpeaking();
      }
      setFeedbackMessage(null);
      setDetectedText('');
      isProcessingRef.current = true;
      setIsProcessing(true);
      if (!options.skipPreCaptureHaptic) {
        await hapticFeedback('medium');
      }

      photo = await camera.takePictureAsync({
        base64: true,
        quality: 0.7,
      });

      const base64 = getBase64FromPhoto(photo);
      if (!base64) {
        throw new Error('Captured image could not be encoded.');
      }

      if (!options.skipProcessingAnnouncement) {
        await speak(processingLabel, analysisLanguage);
      }

      requestAbortRef.current?.abort();
      const controller = new AbortController();
      requestAbortRef.current = controller;
      const mimeType = getMimeType(photo);
      let resultText = '';

      if (captureAnalysisMode === 'everything') {
        const result = await analyzeEverything(base64, {
          language: analysisLanguage,
          mimeType,
          signal: controller.signal,
          userProfile: analysisUserProfile,
        });
        resultText = result.summary;
      } else if (isObjectAnalysisMode) {
        const result = await analyzeObject(base64, {
          language: analysisLanguage,
          mimeType,
          signal: controller.signal,
          userProfile: analysisUserProfile,
        });
        resultText = result.description;
      } else if (isExpiryCheckMode) {
        const result = await checkExpiryDate(base64, analysisLanguage, {
          mimeType,
          signal: controller.signal,
        });
        resultText = result.summary;
      } else {
        const result = await performOCR({
          base64,
          mimeType,
          signal: controller.signal,
        });

        if (result.noTextDetected || !result.text.trim()) {
          setFeedbackMessage(emptyResultMessage);
          setScannerState('empty');
          Alert.alert(emptyResultMessage);
          await hapticFeedback('warning');
          speakDetectedText(emptyResultMessage);
          return;
        }

        resultText = result.text;
      }

      if (!resultText.trim()) {
        setFeedbackMessage(emptyResultMessage);
        setScannerState('empty');
        Alert.alert(emptyResultMessage);
        await hapticFeedback('warning');
        speakDetectedText(emptyResultMessage);
        return;
      }

      setDetectedText(resultText);
      setScannerState('result');
      await hapticFeedback('success');
      speakDetectedText(resultText);
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') {
        return;
      }

      const message =
        error instanceof VisionApiError && error.code === 'missing_api_key'
          ? t('ocr.apiKeyMissing')
          : error instanceof VisionApiError && error.code === 'invalid_api_key'
            ? t('ocr.apiKeyInvalid')
            : error instanceof VisionApiError && error.code === 'quota_exceeded'
              ? t('camera.tooManyRequests')
            : error instanceof VisionApiError && error.code === 'invalid_response'
              ? t('common.error')
            : error instanceof Error && error.message
              ? error.message
              : t('common.error');

      setFeedbackMessage(message);
      setScannerState('error');
      await hapticFeedback('error');
      speakDetectedText(message);
    } finally {
      isProcessingRef.current = false;
      setIsProcessing(false);
      requestAbortRef.current = null;
      cleanupCapturedFile(photo?.uri);
    }
  }, [
    apiConfigured,
    emptyResultMessage,
    isCameraReady,
    isExpiryCheckMode,
    isObjectAnalysisMode,
    analysisLanguage,
    analysisUserProfile,
    processingLabel,
    speakDetectedText,
    t,
  ]);

  const handleAnyTapCapture = useCallback(async () => {
    if (!captureOnAnyTap || captureGestureLockRef.current || isProcessingRef.current || !isCameraReady) {
      return;
    }

    captureGestureLockRef.current = true;

    try {
      stopSpeaking();

      try {
        await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      } catch {
        // Direct haptic confirmation is best-effort.
      }

      void speak(t('camera.capturing'), analysisLanguage);
      await handleCapture({
        skipPreCaptureHaptic: true,
        skipProcessingAnnouncement: true,
        skipSpeechReset: true,
      });
    } finally {
      captureGestureLockRef.current = false;
    }
  }, [analysisLanguage, captureOnAnyTap, handleCapture, isCameraReady, t]);

  const handlePrimaryCapture = useCallback(async () => {
    if (captureGestureLockRef.current || isProcessingRef.current || !isCameraReady) {
      return;
    }

    captureGestureLockRef.current = true;

    try {
      await handleCapture();
    } finally {
      captureGestureLockRef.current = false;
    }
  }, [handleCapture, isCameraReady]);

  const handleUnifiedAnalysisCapture = useCallback(async () => {
    if (captureGestureLockRef.current || isProcessingRef.current || !isCameraReady) {
      return;
    }

    captureGestureLockRef.current = true;

    try {
      stopSpeaking();

      try {
        await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      } catch {
        // Direct haptic confirmation is best-effort.
      }

      void speak(t('camera.capturing'), analysisLanguage);
      await handleCapture({
        analysisMode: 'everything',
        skipPreCaptureHaptic: true,
        skipProcessingAnnouncement: true,
        skipSpeechReset: true,
      });
    } finally {
      captureGestureLockRef.current = false;
    }
  }, [analysisLanguage, handleCapture, isCameraReady, t]);

  if (authHydrated && !hasAuthenticatedIdentity) {
    return <Redirect href="/preauth/login" />;
  }

  if (hasAuthenticatedIdentity && !sessionVerified) {
    return (
      <SafeAreaView style={styles.centeredContainer}>
        <View style={styles.infoCard}>
          <ActivityIndicator size="large" color={ACCENT} />
          <Text style={[styles.infoTitle, { fontSize: 22 * fontScale }]}>
            {t('common.loading')}
          </Text>
        </View>
      </SafeAreaView>
    );
  }

  if (sessionReady && !apiConfigured) {
    return <Redirect href="/settings" />;
  }

  if (!permission) {
    return (
      <SafeAreaView style={styles.centeredContainer}>
        <View style={styles.infoCard}>
          <ActivityIndicator size="large" color={ACCENT} />
          <Text style={[styles.infoTitle, { fontSize: 22 * fontScale }]}>
            {t('common.loading')}
          </Text>
        </View>
      </SafeAreaView>
    );
  }

  if (!permission.granted) {
    const showOpenSettings = !permission.canAskAgain;

    return (
      <SafeAreaView style={styles.centeredContainer}>
        <View style={styles.topBar}>
          <TouchableOpacity
            style={styles.headerButton}
            onPress={() => router.back()}
            accessibilityLabel={t('common.back')}
            accessibilityRole="button"
          >
            <FontAwesome5 name="arrow-left" size={18} color={TEXT_PRIMARY} />
          </TouchableOpacity>
        </View>

        <View style={styles.infoCard}>
          <View style={[styles.iconShell, styles.warningShell]}>
            <FontAwesome5 name="camera" size={28} color={ACCENT} />
          </View>
          <Text style={[styles.infoTitle, { fontSize: 22 * fontScale }]}>
            {t('permissions.required')}
          </Text>
          <Text style={[styles.infoBody, { fontSize: 15 * fontScale }]}>
            {t('permissions.cameraReason')}
          </Text>

          <TouchableOpacity
            style={styles.primaryAction}
            onPress={showOpenSettings ? handleOpenSettings : requestPermission}
            accessibilityRole="button"
            accessibilityLabel={
              showOpenSettings ? t('permissions.openSettings') : t('permissions.grant')
            }
          >
            <Text style={[styles.primaryActionText, { fontSize: 16 * fontScale }]}>
              {showOpenSettings ? t('permissions.openSettings') : t('permissions.grant')}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.secondaryAction}
            onPress={() => router.back()}
            accessibilityRole="button"
            accessibilityLabel={t('common.back')}
          >
            <Text style={[styles.secondaryActionText, { fontSize: 16 * fontScale }]}>
              {t('common.back')}
            </Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  if (scannerState === 'result') {
    return (
      <SafeAreaView style={styles.centeredContainer}>
        <View style={styles.topBar}>
          <TouchableOpacity
            style={styles.headerButton}
            onPress={() => router.back()}
            accessibilityLabel={t('common.back')}
            accessibilityRole="button"
          >
            <FontAwesome5 name="arrow-left" size={18} color={TEXT_PRIMARY} />
          </TouchableOpacity>
          <Text style={[styles.headerTitle, { fontSize: 18 * fontScale }]}>
            {screenTitle}
          </Text>
          <View style={styles.headerSpacer} />
        </View>

        <ScrollView
          style={styles.resultScroll}
          contentContainerStyle={styles.resultContent}
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.resultCard}>
            <Text
              selectable
              style={[styles.resultText, { fontSize: 18 * fontScale }]}
            >
              {detectedText}
            </Text>
          </View>

          <TouchableOpacity
            style={styles.primaryAction}
            onPress={readDetectedText}
            accessibilityRole="button"
            accessibilityLabel={t('ocr.readAloud')}
          >
            <FontAwesome5 name="volume-up" size={18} color="#FFFFFF" />
            <Text style={[styles.primaryActionText, { fontSize: 16 * fontScale }]}>
              {t('ocr.readAloud')}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.secondaryAction}
            onPress={resetScanner}
            accessibilityRole="button"
            accessibilityLabel={t('common.retry')}
          >
            <Text style={[styles.secondaryActionText, { fontSize: 16 * fontScale }]}>
              {t('common.retry')}
            </Text>
          </TouchableOpacity>
        </ScrollView>
      </SafeAreaView>
    );
  }

  if (scannerState === 'empty' || scannerState === 'error') {
    const isEmptyState = scannerState === 'empty';

    return (
      <SafeAreaView style={styles.centeredContainer}>
        <View style={styles.topBar}>
          <TouchableOpacity
            style={styles.headerButton}
            onPress={() => router.back()}
            accessibilityLabel={t('common.back')}
            accessibilityRole="button"
          >
            <FontAwesome5 name="arrow-left" size={18} color={TEXT_PRIMARY} />
          </TouchableOpacity>
          <Text style={[styles.headerTitle, { fontSize: 18 * fontScale }]}>
            {screenTitle}
          </Text>
          <View style={styles.headerSpacer} />
        </View>

        <View style={styles.infoCard}>
          <View
            style={[
              styles.iconShell,
              isEmptyState ? styles.warningShell : styles.errorShell,
            ]}
          >
            <FontAwesome5
              name={isEmptyState ? 'file-alt' : 'exclamation-triangle'}
              size={26}
              color={isEmptyState ? '#F59E0B' : '#EF4444'}
            />
          </View>
          <Text style={[styles.infoTitle, { fontSize: 22 * fontScale }]}>
            {feedbackMessage ?? t('common.error')}
          </Text>

          <TouchableOpacity
            style={styles.primaryAction}
            onPress={resetScanner}
            accessibilityRole="button"
            accessibilityLabel={t('common.retry')}
          >
            <Text style={[styles.primaryActionText, { fontSize: 16 * fontScale }]}>
              {t('common.retry')}
            </Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <View style={styles.cameraScreen}>
      <View style={styles.cameraViewport}>
        <CameraView
          ref={cameraRef}
          style={styles.camera}
          facing="back"
          onCameraReady={handleCameraReady}
          onMountError={handleCameraMountError}
        />
        <SafeAreaView pointerEvents="box-none" style={styles.cameraOverlay}>
          {captureOnAnyTap ? (
            <Pressable
              style={styles.fullScreenCaptureArea}
              onPress={() => void handleAnyTapCapture()}
              onLongPress={() => void handleUnifiedAnalysisCapture()}
              delayLongPress={350}
              accessibilityRole="button"
              accessibilityLabel={captureAccessibilityLabel}
              accessibilityHint={idleGuidanceSubtext}
              accessibilityState={{ busy: isProcessing, disabled: isProcessing || !isCameraReady }}
            />
          ) : null}

          <View style={styles.topBar}>
            <TouchableOpacity
              style={styles.headerButton}
              onPress={() => router.back()}
              accessibilityLabel={t('common.back')}
              accessibilityRole="button"
            >
              <FontAwesome5 name="arrow-left" size={18} color={TEXT_PRIMARY} />
            </TouchableOpacity>
            <View style={styles.titleBadge}>
              <Text style={[styles.titleBadgeText, { fontSize: 14 * fontScale }]}>
                {screenTitle}
              </Text>
            </View>
            <View style={styles.headerSpacer} />
          </View>

          <View pointerEvents="none" style={styles.focusArea}>
            <View style={styles.focusFrame} />
          </View>

          <View pointerEvents={captureOnAnyTap ? 'none' : 'auto'} style={styles.bottomSheet}>
            <Text style={[styles.guidanceText, { fontSize: 18 * fontScale }]}>
              {isProcessing ? processingLabel : idleGuidanceLabel}
            </Text>
            <Text style={[styles.guidanceSubtext, { fontSize: 14 * fontScale }]}>
              {isProcessing ? screenTitle : idleGuidanceSubtext}
            </Text>

            {captureOnAnyTap ? (
              <View style={styles.captureAssistiveIndicator}>
                <FontAwesome5 name="hand-pointer" size={18} color={ACCENT} />
                <Text style={[styles.captureAssistiveText, { fontSize: 15 * fontScale }]}>
                  {t('camera.tapAnywhereToCapture')}
                </Text>
              </View>
            ) : (
              <TouchableOpacity
                style={[
                  styles.captureAction,
                  (isProcessing || !isCameraReady) && styles.captureActionDisabled,
                ]}
                onPress={() => void handlePrimaryCapture()}
                onLongPress={() => void handleUnifiedAnalysisCapture()}
                delayLongPress={350}
                disabled={isProcessing || !isCameraReady}
                accessibilityRole="button"
                accessibilityLabel={captureAccessibilityLabel}
                accessibilityHint={getLongPressFullAnalysisHint(analysisLanguage)}
              >
                {isProcessing ? (
                  <View style={styles.captureBusyState}>
                    <ActivityIndicator size="large" color="#FFFFFF" />
                  </View>
                ) : (
                  <View style={styles.captureRing}>
                    <View style={styles.captureCore} />
                  </View>
                )}
                <Text style={[styles.captureLabel, { fontSize: 16 * fontScale }]}>
                  {isProcessing ? processingLabel : t('camera.capture')}
                </Text>
              </TouchableOpacity>
            )}
          </View>
        </SafeAreaView>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bottomSheet: {
    backgroundColor: 'rgba(6, 16, 23, 0.9)',
    borderRadius: 26,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: 28,
    gap: 10,
  },
  camera: {
    ...StyleSheet.absoluteFillObject,
  },
  cameraOverlay: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingTop: 12,
    paddingBottom: 18,
    zIndex: 1,
  },
  cameraScreen: {
    flex: 1,
    backgroundColor: '#000000',
  },
  cameraViewport: {
    flex: 1,
  },
  captureAction: {
    alignItems: 'center',
    gap: 12,
    marginTop: 8,
  },
  captureAssistiveIndicator: {
    alignItems: 'center',
    borderColor: 'rgba(0, 200, 83, 0.38)',
    borderRadius: 18,
    borderStyle: 'dashed',
    borderWidth: 1,
    flexDirection: 'row',
    gap: 10,
    justifyContent: 'center',
    marginTop: 12,
    minHeight: 56,
    paddingHorizontal: 18,
  },
  captureAssistiveText: {
    color: TEXT_PRIMARY,
    fontWeight: '700',
    textAlign: 'center',
  },
  captureActionDisabled: {
    opacity: 0.72,
  },
  captureBusyState: {
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    borderColor: '#FFFFFF',
    borderRadius: 40,
    borderWidth: 4,
    height: 80,
    justifyContent: 'center',
    width: 80,
  },
  captureCore: {
    backgroundColor: ACCENT,
    borderRadius: 30,
    height: 60,
    width: 60,
  },
  captureLabel: {
    color: TEXT_PRIMARY,
    fontWeight: '800',
  },
  captureRing: {
    alignItems: 'center',
    borderColor: '#FFFFFF',
    borderRadius: 40,
    borderWidth: 4,
    height: 80,
    justifyContent: 'center',
    width: 80,
  },
  centeredContainer: {
    backgroundColor: '#071119',
    flex: 1,
    paddingHorizontal: 18,
    paddingTop: 16,
  },
  errorShell: {
    backgroundColor: 'rgba(239, 68, 68, 0.14)',
  },
  focusArea: {
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center',
  },
  focusFrame: {
    borderColor: ACCENT,
    borderRadius: 26,
    borderWidth: 3,
    height: '48%',
    maxHeight: 420,
    maxWidth: 320,
    width: '82%',
  },
  fullScreenCaptureArea: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 1,
  },
  guidanceSubtext: {
    color: TEXT_SECONDARY,
    lineHeight: 21,
    textAlign: 'center',
  },
  guidanceText: {
    color: TEXT_PRIMARY,
    fontWeight: '800',
    textAlign: 'center',
  },
  headerButton: {
    alignItems: 'center',
    backgroundColor: SURFACE,
    borderColor: SURFACE_BORDER,
    borderRadius: 22,
    borderWidth: 1,
    height: 44,
    justifyContent: 'center',
    width: 44,
  },
  headerSpacer: {
    height: 44,
    width: 44,
  },
  headerTitle: {
    color: TEXT_PRIMARY,
    fontWeight: '800',
  },
  iconShell: {
    alignItems: 'center',
    borderRadius: 28,
    height: 56,
    justifyContent: 'center',
    marginBottom: 6,
    width: 56,
  },
  infoBody: {
    color: TEXT_SECONDARY,
    lineHeight: 22,
    textAlign: 'center',
  },
  infoCard: {
    alignItems: 'center',
    backgroundColor: SURFACE,
    borderColor: SURFACE_BORDER,
    borderRadius: 28,
    borderWidth: 1,
    flex: 1,
    gap: 14,
    justifyContent: 'center',
    paddingHorizontal: 24,
    paddingVertical: 30,
  },
  infoTitle: {
    color: TEXT_PRIMARY,
    fontWeight: '800',
    textAlign: 'center',
  },
  primaryAction: {
    alignItems: 'center',
    backgroundColor: ACCENT,
    borderRadius: 18,
    flexDirection: 'row',
    gap: 10,
    justifyContent: 'center',
    marginTop: 8,
    minHeight: 56,
    paddingHorizontal: 24,
    width: '100%',
  },
  primaryActionText: {
    color: '#FFFFFF',
    fontWeight: '800',
  },
  resultCard: {
    backgroundColor: SURFACE,
    borderColor: SURFACE_BORDER,
    borderRadius: 24,
    borderWidth: 1,
    padding: 18,
  },
  resultContent: {
    gap: 14,
    paddingBottom: 24,
  },
  resultScroll: {
    flex: 1,
  },
  resultText: {
    color: TEXT_PRIMARY,
    lineHeight: 28,
  },
  secondaryAction: {
    alignItems: 'center',
    backgroundColor: SURFACE,
    borderColor: SURFACE_BORDER,
    borderRadius: 18,
    borderWidth: 1,
    justifyContent: 'center',
    minHeight: 56,
    paddingHorizontal: 24,
    width: '100%',
  },
  secondaryActionText: {
    color: TEXT_PRIMARY,
    fontWeight: '700',
  },
  titleBadge: {
    alignItems: 'center',
    backgroundColor: 'rgba(15, 27, 38, 0.9)',
    borderColor: 'rgba(255, 255, 255, 0.08)',
    borderRadius: 999,
    borderWidth: 1,
    justifyContent: 'center',
    minHeight: 44,
    paddingHorizontal: 16,
  },
  titleBadgeText: {
    color: TEXT_PRIMARY,
    fontWeight: '800',
  },
  topBar: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 16,
    zIndex: 3,
  },
  warningShell: {
    backgroundColor: 'rgba(0, 200, 83, 0.14)',
  },
});
