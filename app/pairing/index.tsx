import { useLanguage } from '@/i18n/LanguageContext';
import { hapticFeedback } from '@/services/accessibility';
import {
  api,
  isApiRequestError,
  isAuthenticationRequiredError,
} from '@/services/apiClient';
import { getOrCreatePairingCode, speakPairingCode } from '@/services/pairingCode';
import { useAppStore } from '@/stores/appStore';
import { useAuthStore } from '@/stores/authStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { getHomeRouteForMode } from '@/utils/appRoutes';
import {
  formatPairingCode,
  normalizePairingCode,
  PAIRING_CODE_LENGTH,
  PAIRING_CODE_PLACEHOLDER,
  spellPairingCode,
  sanitizePairingCodeInput,
} from '@/utils/pairingCode';
import {
  getRouteAfterPairing,
  hasActivePairing,
  type PairingStatus,
} from '@/utils/postLoginFlow';
import { FontAwesome5 } from '@expo/vector-icons';
import { CameraView, type BarcodeScanningResult, useCameraPermissions } from 'expo-camera';
import { router } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Linking,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import QRCode from 'react-native-qrcode-svg';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

type FeedbackState =
  | {
      type: 'success' | 'error';
      message: string;
    }
  | null;

const QR_CODE_SIZE = 180;

export default function PairingScreen() {
  const { t, speak } = useLanguage();
  const { bottom } = useSafeAreaInsets();
  const authHydrated = useAuthStore((state) => state.hasHydrated);
  const accessToken = useAuthStore((state) => state.accessToken);
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
  const sessionVerified = useAuthStore((state) => state.sessionVerified);
  const language = useSettingsStore((state) => state.settings.language);
  const mode = useSettingsStore((state) => state.settings.mode);
  const pairingOnboardingComplete = useSettingsStore(
    (state) => state.pairingOnboardingComplete
  );
  const setPairingOnboardingComplete = useSettingsStore(
    (state) => state.setPairingOnboardingComplete
  );
  const permissionsOnboardingComplete = useSettingsStore(
    (state) => state.permissionsOnboardingComplete
  );
  const setPermissionsOnboardingComplete = useSettingsStore(
    (state) => state.setPermissionsOnboardingComplete
  );
  const pairings = useAppStore((state) => state.pairings);
  const setPairings = useAppStore((state) => state.setPairings);
  const [generatedCode, setGeneratedCode] = useState<string | null>(null);
  const [enterCode, setEnterCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [loadingCode, setLoadingCode] = useState(false);
  const [statusChecked, setStatusChecked] = useState(false);
  const [feedback, setFeedback] = useState<FeedbackState>(null);
  const [scannerVisible, setScannerVisible] = useState(false);
  const [scannerReady, setScannerReady] = useState(false);
  const [scannerEnabled, setScannerEnabled] = useState(false);
  const [scannerNotice, setScannerNotice] = useState<string | null>(null);
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const advancing = useRef(false);
  const scannerResetTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const canAcceptInvite = mode === 'assistant';
  const sessionReady =
    authHydrated && isAuthenticated && sessionVerified && Boolean(accessToken);

  const activePairings = useMemo(
    () => pairings.filter((pairing) => pairing.status === 'active'),
    [pairings]
  );
  const canSubmitCode = !loading && normalizePairingCode(enterCode) !== null;

  const scanButtonLabel = String(
    t('pairing.scanQrButton', { defaultValue: 'Scan QR' })
  );
  const scannerTitle = String(
    t('pairing.scanQrTitle', { defaultValue: 'Scan pairing QR' })
  );
  const scannerGuidance = String(
    t('pairing.scanQrSubtitle', {
      defaultValue: 'Align the QR code inside the frame to connect automatically.',
    })
  );
  const scannerInvalidMessage = String(
    t('pairing.scanQrInvalid', {
      defaultValue: 'This QR code does not contain a valid 6-digit pairing code.',
    })
  );
  const scannerPermissionTitle = String(
    t('pairing.scanQrPermissionTitle', {
      defaultValue: 'Camera access is required',
    })
  );
  const scannerPermissionBody = String(
    t('pairing.scanQrPermissionBody', {
      defaultValue:
        'Allow camera access to scan a pairing QR code instead of typing the code manually.',
    })
  );
  const scannerCancelLabel = String(
    t('common.cancel', { defaultValue: 'Cancel' })
  );

  const sanitizeScannedPayload = useCallback((value: string) => {
    return value.trim().replace(/\s/g, '');
  }, []);

  const completePairingStep = useCallback(async () => {
    if (pairingOnboardingComplete || advancing.current) {
      return;
    }

    advancing.current = true;
    setPairingOnboardingComplete(true);
    await hapticFeedback('success');
    await speak('pairing.success', { lang: language });
    router.replace(getRouteAfterPairing(mode, permissionsOnboardingComplete) as any);
  }, [
    language,
    mode,
    pairingOnboardingComplete,
    permissionsOnboardingComplete,
    setPairingOnboardingComplete,
    speak,
  ]);

  const loadPairings = useCallback(
    async (advanceWhenActive = !pairingOnboardingComplete) => {
      if (!sessionReady) {
        setStatusChecked(false);
        return;
      }

      try {
        const data = await api.get<PairingStatus[]>('/pairing/status');
        setPairings(data);
        setStatusChecked(true);

        if (advanceWhenActive && !canAcceptInvite && hasActivePairing(data)) {
          await completePairingStep();
        }
      } catch (error) {
        if (isAuthenticationRequiredError(error)) {
          return;
        }

        console.error('[pairing] Failed to load pairing status', error);
        setStatusChecked(true);
        if (!statusChecked) {
          setFeedback((current) =>
            current ?? {
              type: 'error',
              message: t('pairing.statusLoadFailed', {
                defaultValue:
                  'We could not refresh your pairing status. Please check your connection and try again.',
              }),
            }
          );
        }
      }
    },
    [
      canAcceptInvite,
      completePairingStep,
      pairingOnboardingComplete,
      sessionReady,
      setPairings,
      statusChecked,
      t,
    ]
  );

  const loadIdentityCode = useCallback(async () => {
    if (!sessionReady) {
      setGeneratedCode(null);
      setLoadingCode(false);
      return;
    }

    if (canAcceptInvite) {
      setGeneratedCode(null);
      setLoadingCode(false);
      return;
    }

    setLoadingCode(true);
    try {
      const data = await getOrCreatePairingCode();
      setGeneratedCode(data.code);
    } catch (error) {
      if (isAuthenticationRequiredError(error)) {
        return;
      }

      console.error('[pairing] Failed to load pairing code', error);
      setGeneratedCode(null);
      setFeedback((current) =>
        current ?? {
          type: 'error',
          message: t('pairing.codeUnavailable'),
        }
      );
    } finally {
      setLoadingCode(false);
    }
  }, [canAcceptInvite, sessionReady, t]);

  useEffect(() => {
    if (!sessionReady) {
      setLoading(false);
      setLoadingCode(false);
      return;
    }

    void loadPairings(!pairingOnboardingComplete);
    void loadIdentityCode();
  }, [loadIdentityCode, loadPairings, pairingOnboardingComplete, sessionReady]);

  useEffect(() => {
    if (!sessionReady || pairingOnboardingComplete) {
      return;
    }

    const timer = setInterval(() => {
      void loadPairings(true);
    }, 3000);

    return () => clearInterval(timer);
  }, [loadPairings, pairingOnboardingComplete, sessionReady]);

  useEffect(() => {
    return () => {
      if (scannerResetTimeoutRef.current) {
        clearTimeout(scannerResetTimeoutRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!scannerVisible) {
      return;
    }

    setScannerEnabled(Boolean(cameraPermission?.granted));
  }, [cameraPermission?.granted, scannerVisible]);

  const repeatCode = useCallback(async () => {
    if (!generatedCode) {
      return;
    }

    await hapticFeedback('light');
    await speakPairingCode(generatedCode, language);
  }, [generatedCode, language]);

  const closeScanner = useCallback(() => {
    if (scannerResetTimeoutRef.current) {
      clearTimeout(scannerResetTimeoutRef.current);
      scannerResetTimeoutRef.current = null;
    }

    setScannerVisible(false);
    setScannerEnabled(false);
    setScannerNotice(null);
    setScannerReady(false);
  }, []);

  const openScanner = useCallback(async () => {
    await hapticFeedback('light');
    setScannerVisible(true);
    setScannerNotice(null);
    setScannerReady(false);
    setScannerEnabled(Boolean(cameraPermission?.granted));

    if (cameraPermission && !cameraPermission.granted && cameraPermission.canAskAgain) {
      const permissionResponse = await requestCameraPermission();
      setScannerEnabled(permissionResponse.granted);
    }
  }, [cameraPermission, requestCameraPermission]);

  const requestScannerPermission = useCallback(async () => {
    await hapticFeedback('light');
    const permissionResponse = await requestCameraPermission();
    setScannerEnabled(permissionResponse.granted);
  }, [requestCameraPermission]);

  const openScannerSettings = useCallback(async () => {
    await hapticFeedback('light');
    try {
      await Linking.openSettings();
    } catch {
      Alert.alert(scannerPermissionTitle, scannerPermissionBody);
    }
  }, [scannerPermissionBody, scannerPermissionTitle]);

  const handleInvalidScan = useCallback(async () => {
    if (scannerResetTimeoutRef.current) {
      clearTimeout(scannerResetTimeoutRef.current);
    }

    setScannerEnabled(false);
    setScannerNotice(scannerInvalidMessage);
    await hapticFeedback('warning');

    scannerResetTimeoutRef.current = setTimeout(() => {
      setScannerNotice(null);
      setScannerEnabled(true);
    }, 1500);
  }, [scannerInvalidMessage]);

  const acceptCode = useCallback(async (submittedCode?: string) => {
    const directCodeCandidate =
      typeof submittedCode === 'string'
        ? sanitizeScannedPayload(submittedCode)
        : enterCode;
    const code = normalizePairingCode(directCodeCandidate);

    if (!canAcceptInvite) {
      const message = String(
        t('pairing.failed', {
          defaultValue: 'Pairing is not available for this account type.',
        })
      );
      console.warn('[pairing] Blocked pairing submit for non-assistant role', {
        canAcceptInvite,
        hasAccessToken: Boolean(accessToken),
        isAuthenticated,
        mode,
        sessionReady,
        sessionVerified,
        submittedCode: directCodeCandidate,
      });
      setFeedback({ type: 'error', message });
      await hapticFeedback('warning');
      Alert.alert(t('common.error'), message);
      return;
    }

    if (!code) {
      const message = t('pairing.invalidCode');
      setFeedback({ type: 'error', message });
      await hapticFeedback('warning');
      await speak('pairing.invalidCode', { lang: language });
      Alert.alert(t('common.error'), message);
      return;
    }

    console.log('[pairing] Submitting pairing request', {
      code,
      hasAccessToken: Boolean(accessToken),
      isAuthenticated,
      mode,
      requestSource: submittedCode ? 'qr-scan' : 'manual-input',
      sessionReady,
      sessionVerified,
    });

    setFeedback(null);
    setLoading(true);
    try {
      const pairing = await api.post<PairingStatus>('/pairing/link', { pairing_code: code });
      await loadPairings(false);
      setEnterCode('');
      setPairingOnboardingComplete(true);
      const message = t('pairing.connectedTo', {
        name:
          pairing.blind_user_name ||
          t('pairing.connectedUserFallback', { defaultValue: 'the selected user' }),
      });
      setFeedback({ type: 'success', message });
      await hapticFeedback('success');
      await speak('pairing.success', { lang: language });
      Alert.alert(
        t('pairing.successTitle', { defaultValue: 'Pairing successful' }),
        message
      );
    } catch (err: any) {
      if (isAuthenticationRequiredError(err)) {
        return;
      }

      const errorStatus = isApiRequestError(err) ? err.status : undefined;
      const errorBody = isApiRequestError(err) ? err.body : undefined;
      const errorBodyText =
        typeof errorBody === 'string'
          ? errorBody
          : errorBody
            ? JSON.stringify(errorBody)
            : '';

      console.error('[pairing] Failed to connect using pairing code', {
        body: errorBody,
        code,
        error: err,
        hasAccessToken: Boolean(accessToken),
        isAuthenticated,
        mode,
        path: isApiRequestError(err) ? err.path : '/pairing/link',
        sessionReady,
        sessionVerified,
        status: errorStatus,
      });

      const message = err?.message || t('pairing.failed');
      setFeedback({ type: 'error', message });
      await hapticFeedback('error');
      await speak('pairing.failed', { lang: language });
      Alert.alert(
        t('common.error'),
        [message, errorStatus ? `HTTP ${errorStatus}` : null, errorBodyText || null]
          .filter(Boolean)
          .join('\n')
      );
    } finally {
      setLoading(false);
    }
  }, [
    accessToken,
    canAcceptInvite,
    enterCode,
    isAuthenticated,
    language,
    loadPairings,
    mode,
    sanitizeScannedPayload,
    sessionReady,
    sessionVerified,
    setPairingOnboardingComplete,
    speak,
    t,
  ]);

  const handleBarcodeScanned = useCallback(
    async ({ data }: BarcodeScanningResult) => {
      if (!scannerVisible || !scannerEnabled || loading) {
        return;
      }

      const rawScannedValue = String(data ?? '');
      const sanitizedScannedValue = sanitizeScannedPayload(rawScannedValue);
      const normalizedScannedValue = normalizePairingCode(sanitizedScannedValue);

      if (!normalizedScannedValue) {
        await handleInvalidScan();
        return;
      }

      setScannerEnabled(false);
      setScannerNotice(null);
      setFeedback(null);
      setEnterCode(normalizedScannedValue);
      closeScanner();

      await hapticFeedback('success');
      void acceptCode(normalizedScannedValue);
    },
    [
      acceptCode,
      closeScanner,
      handleInvalidScan,
      loading,
      sanitizeScannedPayload,
      scannerEnabled,
      scannerVisible,
    ]
  );

  const continueToHome = useCallback(async () => {
    setPairingOnboardingComplete(true);
    setPermissionsOnboardingComplete(true);
    await hapticFeedback('success');
    router.replace(getHomeRouteForMode(mode) as any);
  }, [mode, setPairingOnboardingComplete, setPermissionsOnboardingComplete]);

  const emptyStateMessage = statusChecked
    ? canAcceptInvite
      ? t('assistantSettings.noPairedUser')
      : t('pairing.waitingForAssistant')
    : t('common.loading');

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={styles.header}>
          <View style={styles.iconRing}>
            <FontAwesome5 name="link" size={30} color="#60A5FA" />
          </View>
          <Text style={styles.title}>
            {canAcceptInvite
              ? t('pairing.connectTitle', { defaultValue: 'Connect to User' })
              : t('pairing.title')}
          </Text>
          <Text style={styles.subtitle}>
            {canAcceptInvite ? t('pairing.assistantIntro') : t('pairing.blindIntro')}
          </Text>
        </View>

        {!canAcceptInvite ? (
          <View style={styles.panel}>
            <Text style={styles.panelTitle}>{t('pairing.myPairingCode')}</Text>
            <Text style={styles.identityDescription}>{t('pairing.uniqueCodeInstructions')}</Text>
            <View
              style={styles.codeCard}
              accessible
              accessibilityRole="text"
              accessibilityLabel={t('pairing.codeAccessibilityLabel', {
                code: generatedCode ? spellPairingCode(generatedCode) : t('common.loading'),
              })}
            >
              <Text
                style={styles.codeText}
                adjustsFontSizeToFit
                minimumFontScale={0.42}
              >
                {generatedCode
                  ? formatPairingCode(generatedCode)
                  : loadingCode
                    ? t('common.loading')
                    : PAIRING_CODE_PLACEHOLDER}
              </Text>
              <Text style={styles.codeHint}>{t('pairing.waitingForAssistant')}</Text>
            </View>

            {generatedCode ? (
              <View style={styles.qrCard}>
                <QRCode
                  value={generatedCode}
                  size={QR_CODE_SIZE}
                  backgroundColor="#FFFFFF"
                  color="#03111F"
                  quietZone={12}
                />
              </View>
            ) : null}

            <TouchableOpacity
              style={[styles.primaryButton, !generatedCode && styles.buttonDisabled]}
              onPress={repeatCode}
              disabled={!generatedCode}
              accessibilityRole="button"
              accessibilityLabel={t('pairing.speakCode')}
              accessibilityHint={t('accessibility.doubleTapConfirm')}
            >
              <FontAwesome5 name="volume-up" size={18} color="#FFFFFF" />
              <Text style={styles.primaryButtonText}>{t('pairing.speakCode')}</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <View style={styles.panel}>
            <Text style={styles.panelTitle}>
              {t('pairing.enterCode')}{' '}
            </Text>
            <Text style={styles.identityDescription}>
              {t('pairing.connectSubtitle', {
                defaultValue: 'Enter the 6-digit pairing code shown in the blind or low-vision user profile.',
              })}
            </Text>
            <TextInput
              style={styles.codeInput}
              value={formatPairingCode(enterCode)}
              onChangeText={(value) => {
                setEnterCode(sanitizePairingCodeInput(value));
                if (feedback?.type === 'error') {
                  setFeedback(null);
                }
              }}
              placeholder={PAIRING_CODE_PLACEHOLDER}
              placeholderTextColor="#94A3B8"
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="number-pad"
              textContentType="oneTimeCode"
              maxLength={PAIRING_CODE_LENGTH}
              editable={!loading}
              accessibilityRole="text"
              accessibilityLabel={t('pairing.inputAccessibilityLabel')}
            />
            <TouchableOpacity
              style={[styles.scanButton, loading && styles.buttonDisabled]}
              onPress={() => {
                void openScanner();
              }}
              disabled={loading}
              accessibilityRole="button"
              accessibilityLabel={scanButtonLabel}
              accessibilityHint={t('accessibility.doubleTapActivate')}
              activeOpacity={0.82}
            >
              <FontAwesome5 name="qrcode" size={18} color="#BFDBFE" />
              <Text style={styles.scanButtonText}>{scanButtonLabel}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.primaryButton, !canSubmitCode && styles.buttonDisabled]}
              onPress={() => {
                void acceptCode();
              }}
              disabled={!canSubmitCode}
              accessibilityRole="button"
              accessibilityLabel={t('pairing.submitCode')}
              accessibilityHint={t('accessibility.doubleTapConfirm')}
            >
              {loading ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <FontAwesome5 name="check" size={18} color="#FFFFFF" />
              )}
              <Text style={styles.primaryButtonText}>
                {loading
                  ? t('pairing.connecting', { defaultValue: 'Connecting...' })
                  : t('pairing.submitCode')}
              </Text>
            </TouchableOpacity>
          </View>
        )}

        {feedback ? (
          <View
            style={[
              styles.feedbackCard,
              feedback.type === 'success' ? styles.feedbackSuccess : styles.feedbackError,
            ]}
            accessible
            accessibilityRole="text"
          >
            <FontAwesome5
              name={feedback.type === 'success' ? 'check-circle' : 'exclamation-circle'}
              size={18}
              color={feedback.type === 'success' ? '#DCFCE7' : '#FECACA'}
            />
            <Text style={styles.feedbackText}>{feedback.message}</Text>
          </View>
        ) : null}

        <View style={styles.panel}>
          <Text style={styles.panelTitle}>{t('dashboard.pairedUsers')}</Text>
          {activePairings.length === 0 ? (
            <View style={styles.emptyState}>
              <FontAwesome5 name="hourglass-half" size={22} color="#93A4AE" />
              <Text style={styles.emptyText}>{emptyStateMessage}</Text>
            </View>
          ) : (
            activePairings.map((pairing) => (
              <View
                key={pairing.id}
                style={styles.pairingCard}
                accessible
                accessibilityRole="text"
                accessibilityLabel={t('pairing.activePairing')}
              >
                <View style={styles.statusDot} />
                <View style={styles.pairingCopy}>
                  <Text style={styles.pairingName}>
                    {pairing.blind_user_name ||
                      pairing.assistant_user_name ||
                      t('pairing.activePairing')}
                  </Text>
                  <Text style={styles.pairingStatus}>{pairing.status.toUpperCase()}</Text>
                </View>
              </View>
            ))
          )}
        </View>

        <TouchableOpacity
          style={styles.continueHomeButton}
          onPress={continueToHome}
          accessibilityRole="button"
          accessibilityLabel={t('pairing.continueToHome')}
          accessibilityHint={t('accessibility.doubleTapConfirm')}
          activeOpacity={0.82}
        >
          <Text style={styles.continueHomeButtonText}>{t('pairing.continueToHome')}</Text>
          <FontAwesome5 name="arrow-right" size={18} color="#000000" />
        </TouchableOpacity>
      </ScrollView>

      <Modal
        animationType="slide"
        presentationStyle="fullScreen"
        statusBarTranslucent
        transparent={false}
        visible={scannerVisible}
        onRequestClose={closeScanner}
      >
        <View style={styles.scannerModalRoot}>
          {!cameraPermission ? (
            <SafeAreaView style={styles.scannerLoadingState} edges={['top', 'bottom', 'left', 'right']}>
              <ActivityIndicator size="large" color="#FFFFFF" />
              <Text style={styles.scannerPermissionTitle}>{t('common.loading')}</Text>
            </SafeAreaView>
          ) : !cameraPermission.granted ? (
            <SafeAreaView style={styles.scannerPermissionState} edges={['top', 'bottom', 'left', 'right']}>
              <View style={styles.scannerPermissionCard}>
                <View style={styles.scannerPermissionIcon}>
                  <FontAwesome5 name="camera" size={24} color="#BFDBFE" />
                </View>
                <Text style={styles.scannerPermissionTitle}>{scannerPermissionTitle}</Text>
                <Text style={styles.scannerPermissionBody}>{scannerPermissionBody}</Text>

                <TouchableOpacity
                  style={styles.scannerPrimaryAction}
                  onPress={() => {
                    void (
                      cameraPermission.canAskAgain
                        ? requestScannerPermission()
                        : openScannerSettings()
                    );
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={
                    cameraPermission.canAskAgain
                      ? t('permissions.grant')
                      : t('permissions.openSettings')
                  }
                  activeOpacity={0.82}
                >
                  <FontAwesome5
                    name={cameraPermission.canAskAgain ? 'camera' : 'cog'}
                    size={16}
                    color="#03111F"
                  />
                  <Text style={styles.scannerPrimaryActionText}>
                    {cameraPermission.canAskAgain
                      ? t('permissions.grant')
                      : t('permissions.openSettings')}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.scannerSecondaryAction}
                  onPress={closeScanner}
                  accessibilityRole="button"
                  accessibilityLabel={scannerCancelLabel}
                  activeOpacity={0.82}
                >
                  <Text style={styles.scannerSecondaryActionText}>{scannerCancelLabel}</Text>
                </TouchableOpacity>
              </View>
            </SafeAreaView>
          ) : (
            <View style={styles.scannerCameraShell}>
              <CameraView
                style={styles.scannerCamera}
                facing="back"
                barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
                onCameraReady={() => setScannerReady(true)}
                onMountError={(event) => {
                  setScannerEnabled(false);
                  setScannerNotice(event.message || t('common.error'));
                }}
                onBarcodeScanned={scannerEnabled ? handleBarcodeScanned : undefined}
              />

              <SafeAreaView style={styles.scannerOverlay} edges={['top', 'bottom', 'left', 'right']}>
                <View style={styles.scannerTopBar}>
                  <View style={styles.scannerTitleChip}>
                    <FontAwesome5 name="qrcode" size={14} color="#BFDBFE" />
                    <Text style={styles.scannerTitleChipText}>{scannerTitle}</Text>
                  </View>

                  <TouchableOpacity
                    style={styles.scannerCloseButton}
                    onPress={closeScanner}
                    accessibilityRole="button"
                    accessibilityLabel={scannerCancelLabel}
                    activeOpacity={0.82}
                  >
                    <FontAwesome5 name="times" size={18} color="#FFFFFF" />
                  </TouchableOpacity>
                </View>

                <View pointerEvents="none" style={styles.scannerFrameShell}>
                  <View style={styles.scannerFrame} />
                </View>

                <View
                  style={[
                    styles.scannerBottomSheet,
                    { paddingBottom: Math.max(bottom, 16) + 12 },
                  ]}
                >
                  <Text style={styles.scannerBottomTitle}>
                    {scannerNotice ?? scannerTitle}
                  </Text>
                  <Text style={styles.scannerBottomBody}>
                    {scannerNotice ??
                      (scannerReady
                        ? scannerGuidance
                        : t('common.loading'))}
                  </Text>

                  <TouchableOpacity
                    style={styles.scannerCancelButton}
                    onPress={closeScanner}
                    accessibilityRole="button"
                    accessibilityLabel={scannerCancelLabel}
                    activeOpacity={0.82}
                  >
                    <Text style={styles.scannerCancelButtonText}>{scannerCancelLabel}</Text>
                  </TouchableOpacity>
                </View>
              </SafeAreaView>
            </View>
          )}
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#06111B',
  },
  content: {
    paddingHorizontal: 20,
    paddingTop: 26,
    paddingBottom: 34,
  },
  header: {
    alignItems: 'center',
    marginBottom: 24,
  },
  iconRing: {
    width: 78,
    height: 78,
    borderRadius: 39,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#1D4ED81A',
    borderWidth: 1.5,
    borderColor: '#60A5FA66',
    marginBottom: 16,
  },
  title: {
    color: '#FFFFFF',
    fontSize: 32,
    fontWeight: '900',
    marginBottom: 10,
    textAlign: 'center',
  },
  subtitle: {
    color: '#C8D4DD',
    fontSize: 16,
    lineHeight: 23,
    textAlign: 'center',
  },
  panel: {
    backgroundColor: '#0D1A26',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#274056',
    padding: 18,
    marginBottom: 16,
  },
  panelTitle: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '800',
    marginBottom: 14,
  },
  identityDescription: {
    color: '#9DB0BC',
    fontSize: 14,
    lineHeight: 20,
    marginBottom: 14,
  },
  codeCard: {
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 18,
    borderWidth: 2,
    borderColor: '#60A5FA',
    backgroundColor: '#08131F',
    paddingVertical: 28,
    paddingHorizontal: 14,
    marginBottom: 16,
  },
  codeText: {
    color: '#FFFFFF',
    fontSize: 38,
    fontWeight: '900',
    letterSpacing: 6,
    textAlign: 'center',
  },
  codeHint: {
    color: '#BFDBFE',
    fontSize: 15,
    fontWeight: '700',
    marginTop: 10,
    textAlign: 'center',
  },
  qrCard: {
    alignSelf: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 16,
    marginBottom: 16,
  },
  primaryButton: {
    minHeight: 56,
    borderRadius: 16,
    backgroundColor: '#2563EB',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  primaryButtonText: {
    color: '#FFFFFF',
    fontSize: 17,
    fontWeight: '900',
  },
  buttonDisabled: {
    opacity: 0.55,
  },
  codeInput: {
    minHeight: 68,
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: '#60A5FA66',
    backgroundColor: '#08131F',
    color: '#FFFFFF',
    fontSize: 32,
    fontWeight: '900',
    textAlign: 'center',
    letterSpacing: 6,
    marginBottom: 14,
  },
  scanButton: {
    minHeight: 54,
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: '#60A5FA66',
    backgroundColor: '#08131F',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    marginBottom: 14,
  },
  scanButtonText: {
    color: '#BFDBFE',
    fontSize: 16,
    fontWeight: '800',
  },
  feedbackCard: {
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 14,
    marginBottom: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  feedbackSuccess: {
    backgroundColor: '#14532D',
    borderColor: '#22C55E66',
  },
  feedbackError: {
    backgroundColor: '#4C0519',
    borderColor: '#FB718566',
  },
  feedbackText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
    flex: 1,
    lineHeight: 20,
  },
  emptyState: {
    minHeight: 92,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#274056',
    backgroundColor: '#08131F',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  emptyText: {
    color: '#C8D4DD',
    fontSize: 15,
    fontWeight: '700',
    textAlign: 'center',
  },
  pairingCard: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#16A34A66',
    backgroundColor: '#08131F',
    padding: 16,
  },
  statusDot: {
    width: 13,
    height: 13,
    borderRadius: 7,
    backgroundColor: '#22C55E',
    marginRight: 14,
  },
  pairingCopy: {
    flex: 1,
  },
  pairingName: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '800',
    marginBottom: 4,
  },
  pairingStatus: {
    color: '#86EFAC',
    fontSize: 12,
    fontWeight: '900',
  },
  continueHomeButton: {
    minHeight: 64,
    borderRadius: 16,
    backgroundColor: '#A3E635',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingHorizontal: 18,
  },
  continueHomeButtonText: {
    color: '#000000',
    fontSize: 19,
    fontWeight: '900',
  },
  scannerModalRoot: {
    flex: 1,
    backgroundColor: '#020617',
  },
  scannerLoadingState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 16,
    paddingHorizontal: 24,
    backgroundColor: '#020617',
  },
  scannerPermissionState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
    backgroundColor: '#020617',
  },
  scannerPermissionCard: {
    width: '100%',
    maxWidth: 420,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: '#274056',
    backgroundColor: '#0D1A26',
    padding: 24,
    alignItems: 'center',
  },
  scannerPermissionIcon: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: '#1D4ED81A',
    borderWidth: 1,
    borderColor: '#60A5FA66',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  scannerPermissionTitle: {
    color: '#FFFFFF',
    fontSize: 24,
    fontWeight: '900',
    textAlign: 'center',
    marginBottom: 10,
  },
  scannerPermissionBody: {
    color: '#C8D4DD',
    fontSize: 15,
    lineHeight: 22,
    textAlign: 'center',
    marginBottom: 20,
  },
  scannerPrimaryAction: {
    minHeight: 54,
    width: '100%',
    borderRadius: 16,
    backgroundColor: '#BFDBFE',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    marginBottom: 12,
  },
  scannerPrimaryActionText: {
    color: '#03111F',
    fontSize: 16,
    fontWeight: '900',
  },
  scannerSecondaryAction: {
    minHeight: 50,
    width: '100%',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#274056',
    alignItems: 'center',
    justifyContent: 'center',
  },
  scannerSecondaryActionText: {
    color: '#E2E8F0',
    fontSize: 16,
    fontWeight: '800',
  },
  scannerCameraShell: {
    flex: 1,
    backgroundColor: '#000000',
  },
  scannerCamera: {
    ...StyleSheet.absoluteFillObject,
  },
  scannerOverlay: {
    flex: 1,
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 12,
  },
  scannerTopBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  scannerTitleChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: 999,
    backgroundColor: '#020617CC',
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  scannerTitleChipText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
  },
  scannerCloseButton: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: '#020617CC',
    alignItems: 'center',
    justifyContent: 'center',
  },
  scannerFrameShell: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scannerFrame: {
    width: 240,
    height: 240,
    borderRadius: 28,
    borderWidth: 3,
    borderColor: '#FFFFFF',
    backgroundColor: '#FFFFFF08',
  },
  scannerBottomSheet: {
    borderRadius: 24,
    borderWidth: 1,
    borderColor: '#274056',
    backgroundColor: '#020617D9',
    paddingTop: 18,
    paddingHorizontal: 18,
  },
  scannerBottomTitle: {
    color: '#FFFFFF',
    fontSize: 20,
    fontWeight: '900',
    textAlign: 'center',
    marginBottom: 8,
  },
  scannerBottomBody: {
    color: '#C8D4DD',
    fontSize: 15,
    lineHeight: 22,
    textAlign: 'center',
    marginBottom: 16,
  },
  scannerCancelButton: {
    minHeight: 52,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#274056',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  scannerCancelButtonText: {
    color: '#E2E8F0',
    fontSize: 16,
    fontWeight: '800',
  },
});
