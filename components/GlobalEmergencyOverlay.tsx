import { FontAwesome5 } from '@expo/vector-icons';
import { router, useSegments } from 'expo-router';
import { type ReactNode, useCallback, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { runOnJS } from 'react-native-reanimated';

import { useTranslation } from '@/i18n/LanguageContext';
import { hapticFeedback, speak } from '@/services/accessibility';
import { api } from '@/services/apiClient';
import { triggerEmergency } from '@/services/emergencyService';
import { useAppStore } from '@/stores/appStore';
import { useAuthStore } from '@/stores/authStore';
import { useSettingsStore } from '@/stores/settingsStore';

type GlobalEmergencyOverlayProps = {
  children: ReactNode;
};

const TAP_DEBOUNCE_MS = 1200;

function formatRelativeTimestamp(value?: string | null): string | null {
  if (!value) {
    return null;
  }

  try {
    return new Date(value).toLocaleTimeString();
  } catch {
    return null;
  }
}

export function GlobalEmergencyOverlay({ children }: GlobalEmergencyOverlayProps) {
  const { t } = useTranslation();
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
  const role = useAuthStore((state) => state.role);
  const mode = useSettingsStore((state) => state.settings.mode);
  const highContrast = useSettingsStore((state) => state.settings.high_contrast);
  const language = useSettingsStore((state) => state.settings.language);
  const segments = useSegments();
  const incomingEmergency = useAppStore((state) => state.incomingEmergency);
  const clearIncomingEmergency = useAppStore((state) => state.clearIncomingEmergency);
  const setActiveSession = useAppStore((state) => state.setActiveSession);
  const upsertSession = useAppStore((state) => state.upsertSession);
  const upsertAlert = useAppStore((state) => state.upsertAlert);
  const isEmergencyActive = useAppStore((state) => state.isEmergencyActive);
  const [acceptingIncoming, setAcceptingIncoming] = useState(false);
  const lastTripleTapAt = useRef(0);

  const emergencyEnabled =
    isAuthenticated &&
    role !== 'assistant' &&
    (role === 'blind' || role === 'malvoyant' || (!role && (mode === 'blind' || mode === 'low_vision')));
  const showEmergencyButton =
    emergencyEnabled && !(segments[0] === 'assist' && segments[1] === 'session' && isEmergencyActive);

  const onTriggerEmergency = useCallback(
    async (triggerSource: 'button' | 'triple_tap') => {
      await triggerEmergency({
        triggerSource,
        navigate: true,
      });
    },
    []
  );

  const handleTripleTap = useCallback(() => {
    const now = Date.now();
    if (now - lastTripleTapAt.current < TAP_DEBOUNCE_MS) {
      return;
    }

    lastTripleTapAt.current = now;
    void onTriggerEmergency('triple_tap');
  }, [onTriggerEmergency]);

  const tripleTapGesture = useMemo(
    () =>
      Gesture.Tap()
        .numberOfTaps(3)
        .maxDelay(260)
        .maxDuration(220)
        .shouldCancelWhenOutside(false)
        .cancelsTouchesInView(false)
        .onEnd((_event, success) => {
          if (success) {
            runOnJS(handleTripleTap)();
          }
        }),
    [handleTripleTap]
  );

  const acceptIncomingEmergency = useCallback(async () => {
    const sessionId = incomingEmergency?.session?.id;
    if (!sessionId) {
      return;
    }

    setAcceptingIncoming(true);
    try {
      const session = await api.post(`/assist/sessions/${sessionId}/accept`, {});
      upsertSession(session);
      setActiveSession(session);
      if (incomingEmergency.alert) {
        upsertAlert({
          ...incomingEmergency.alert,
          status: 'acknowledged',
          acknowledged_at: new Date().toISOString(),
        });
      }

      clearIncomingEmergency();
      await hapticFeedback('success');
      await speak('emergency.assistantOpeningSession', language);
      router.push(`/assist/session?sessionId=${encodeURIComponent(sessionId)}&type=emergency` as any);
    } catch (error: unknown) {
      const message = error instanceof Error && error.message ? error.message : t('common.error');
      await hapticFeedback('error');
      Alert.alert(t('common.error'), message);
    } finally {
      setAcceptingIncoming(false);
    }
  }, [
    clearIncomingEmergency,
    incomingEmergency,
    language,
    setActiveSession,
    t,
    upsertAlert,
    upsertSession,
  ]);

  const content = (
    <View style={styles.shell}>
      {children}

      {showEmergencyButton ? (
        <View pointerEvents="box-none" style={styles.overlayLayer}>
          <TouchableOpacity
            style={[
              styles.emergencyButton,
              highContrast && styles.emergencyButtonHighContrast,
              isEmergencyActive && styles.emergencyButtonActive,
            ]}
            onPress={() => {
              void onTriggerEmergency('button');
            }}
            accessibilityRole="button"
            accessibilityLabel={t('emergency.title')}
            accessibilityHint={t('emergency.contactingAssistant')}
            accessibilityState={{ busy: isEmergencyActive }}
          >
            <FontAwesome5 name="exclamation-triangle" size={28} color="#FFFFFF" />
            <Text style={styles.emergencyButtonText}>{t('emergency.title')}</Text>
          </TouchableOpacity>
        </View>
      ) : null}

      {role === 'assistant' && incomingEmergency ? (
        <View pointerEvents="box-none" style={styles.modalLayer}>
          <View style={styles.incomingCard} accessible accessibilityRole="alert">
            <View style={styles.incomingHeader}>
              <View style={styles.incomingIcon}>
                <FontAwesome5 name="bell" size={18} color="#FFFFFF" />
              </View>
              <View style={styles.incomingCopy}>
                <Text style={styles.incomingEyebrow}>{t('emergency.title')}</Text>
                <Text style={styles.incomingTitle}>
                  {incomingEmergency.alert.blind_user_name ||
                    incomingEmergency.session?.blind_user_name ||
                    t('dashboard.pairedUsers')}
                </Text>
                <Text style={styles.incomingMeta}>
                  {formatRelativeTimestamp(incomingEmergency.alert.created_at) ??
                    formatRelativeTimestamp(incomingEmergency.received_at) ??
                    ''}
                </Text>
              </View>
            </View>

            <Text style={styles.incomingBody}>{t('emergency.assistantIncomingBody')}</Text>

            <View style={styles.incomingActions}>
              <TouchableOpacity
                style={styles.openButton}
                onPress={() => {
                  clearIncomingEmergency();
                  const sessionId = incomingEmergency.session?.id ?? incomingEmergency.alert.session_id;
                  if (sessionId) {
                    router.push(`/assist/session?sessionId=${encodeURIComponent(sessionId)}&type=emergency` as any);
                  }
                }}
                accessibilityRole="button"
                accessibilityLabel={t('emergency.openEmergency')}
              >
                <Text style={styles.openButtonText}>{t('emergency.openEmergency')}</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.acceptButton}
                onPress={() => {
                  void acceptIncomingEmergency();
                }}
                accessibilityRole="button"
                accessibilityLabel={t('assist.acceptEmergency')}
                disabled={acceptingIncoming}
              >
                {acceptingIncoming ? (
                  <ActivityIndicator color="#FFFFFF" />
                ) : (
                  <>
                    <FontAwesome5 name="phone" size={16} color="#FFFFFF" />
                    <Text style={styles.acceptButtonText}>{t('assist.acceptEmergency')}</Text>
                  </>
                )}
              </TouchableOpacity>
            </View>

            <TouchableOpacity
              style={styles.dismissButton}
              onPress={clearIncomingEmergency}
              accessibilityRole="button"
              accessibilityLabel={t('common.cancel')}
            >
              <Text style={styles.dismissButtonText}>{t('common.cancel')}</Text>
            </TouchableOpacity>
          </View>
        </View>
      ) : null}
    </View>
  );

  if (!emergencyEnabled) {
    return content;
  }

  return <GestureDetector gesture={tripleTapGesture}>{content}</GestureDetector>;
}

const styles = StyleSheet.create({
  shell: {
    flex: 1,
  },
  overlayLayer: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'flex-end',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingBottom: 28,
  },
  emergencyButton: {
    minWidth: 180,
    minHeight: 84,
    borderRadius: 28,
    backgroundColor: '#DC2626',
    borderWidth: 2,
    borderColor: '#FCA5A5',
    paddingHorizontal: 22,
    paddingVertical: 16,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    shadowColor: '#000000',
    shadowOpacity: 0.35,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 10 },
    elevation: 12,
  },
  emergencyButtonHighContrast: {
    borderColor: '#FFFFFF',
    borderWidth: 3,
  },
  emergencyButtonActive: {
    backgroundColor: '#991B1B',
  },
  emergencyButtonText: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '800',
  },
  modalLayer: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'flex-start',
    paddingTop: 52,
    paddingHorizontal: 16,
  },
  incomingCard: {
    borderRadius: 24,
    backgroundColor: '#081018',
    borderWidth: 1,
    borderColor: '#7F1D1D',
    padding: 18,
    shadowColor: '#000000',
    shadowOpacity: 0.32,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 10 },
    elevation: 14,
  },
  incomingHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 12,
  },
  incomingIcon: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: '#DC2626',
    justifyContent: 'center',
    alignItems: 'center',
  },
  incomingCopy: {
    flex: 1,
  },
  incomingEyebrow: {
    color: '#FCA5A5',
    fontSize: 12,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 1,
    marginBottom: 4,
  },
  incomingTitle: {
    color: '#FFFFFF',
    fontSize: 20,
    fontWeight: '800',
    marginBottom: 4,
  },
  incomingMeta: {
    color: '#B6C2CA',
    fontSize: 13,
  },
  incomingBody: {
    color: '#E2E8F0',
    fontSize: 15,
    lineHeight: 22,
    marginBottom: 16,
  },
  incomingActions: {
    flexDirection: 'row',
    gap: 10,
  },
  openButton: {
    flex: 1,
    minHeight: 52,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#334155',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#111827',
  },
  openButtonText: {
    color: '#E2E8F0',
    fontSize: 15,
    fontWeight: '700',
  },
  acceptButton: {
    flex: 1.2,
    minHeight: 52,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 8,
    backgroundColor: '#16A34A',
  },
  acceptButtonText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
  },
  dismissButton: {
    alignSelf: 'center',
    marginTop: 14,
    paddingVertical: 8,
    paddingHorizontal: 12,
  },
  dismissButtonText: {
    color: '#94A3B8',
    fontSize: 13,
    fontWeight: '700',
  },
});
