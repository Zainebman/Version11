import { AlertMap } from '@/components/AlertMap';
import { useEmergencyCallController } from '@/components/EmergencyCallProvider';
import { useTranslation } from '@/i18n/LanguageContext';
import { hapticFeedback, speak } from '@/services/accessibility';
import { api } from '@/services/apiClient';
import {
  subscribeEmergencyCallDebug,
  type EmergencyCallLogEntry,
} from '@/services/emergencyCallDebug';
import {
  sendManualEmergencyLocationUpdate,
  startEmergencyLocationTracking,
  stopEmergencyLocationTracking,
} from '@/services/emergencyLocationTracking';
import { triggerEmergency } from '@/services/emergencyService';
import { realtimeClient } from '@/services/realtime';
import { useAppStore } from '@/stores/appStore';
import { useAuthStore } from '@/stores/authStore';
import { useSettingsStore } from '@/stores/settingsStore';
import type { AssistanceSession, EmergencyAlert, RealtimeEnvelope } from '@/types/emergency';
import { FontAwesome5 } from '@expo/vector-icons';
import { AudioModule, RecordingPresets, useAudioRecorder } from 'expo-audio';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { router, useLocalSearchParams } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

const FINAL_SESSION_STATUSES = new Set(['ended', 'cancelled', 'failed']);
const LIVE_SESSION_STATUSES = new Set(['pending', 'accepted', 'connecting', 'connected']);

function statusColor(status: string, sessionType: string): string {
  switch (status) {
    case 'connected':
      return '#16A34A';
    case 'accepted':
    case 'connecting':
      return '#0EA5E9';
    case 'ended':
    case 'cancelled':
    case 'failed':
      return '#64748B';
    default:
      return sessionType === 'emergency' ? '#DC2626' : '#F59E0B';
  }
}

function formatTimestamp(value?: string | null): string {
  if (!value) {
    return '';
  }

  try {
    return new Date(value).toLocaleString();
  } catch {
    return value;
  }
}

function formatDebugPayload(data?: Record<string, unknown>) {
  if (!data || Object.keys(data).length === 0) {
    return null;
  }

  try {
    return JSON.stringify(data);
  } catch {
    return '[unserializable debug payload]';
  }
}

function mergeSessionLocation(session: AssistanceSession, event: RealtimeEnvelope): AssistanceSession {
  return {
    ...session,
    latitude: typeof event.latitude === 'number' ? event.latitude : session.latitude,
    longitude: typeof event.longitude === 'number' ? event.longitude : session.longitude,
    location_accuracy:
      typeof event.accuracy === 'number' ? event.accuracy : session.location_accuracy,
    last_location_at:
      typeof event.timestamp === 'string' ? event.timestamp : session.last_location_at,
  };
}

export default function AssistSessionScreen() {
  const { t } = useTranslation();
  const params = useLocalSearchParams<{ type?: string; sessionId?: string }>();
  const language = useSettingsStore((state) => state.settings.language);
  const currentUserId = useSettingsStore((state) => state.userId);
  const role = useAuthStore((state) => state.role);
  const setActiveSession = useAppStore((state) => state.setActiveSession);
  const upsertSession = useAppStore((state) => state.upsertSession);
  const upsertAlert = useAppStore((state) => state.upsertAlert);
  const [cameraPermission] = useCameraPermissions();
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const cameraRef = useRef<CameraView>(null);
  const locationTrackingStartedRef = useRef(false);
  const sessionRef = useRef<AssistanceSession | null>(null);

  const requestedType = params.type ?? 'help';
  const [sessionId, setSessionId] = useState<string | null>(
    typeof params.sessionId === 'string' ? params.sessionId : null
  );
  const [session, setSession] = useState<AssistanceSession | null>(null);
  const [latestAlert, setLatestAlert] = useState<EmergencyAlert | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [debugLogs, setDebugLogs] = useState<EmergencyCallLogEntry[]>([]);
  const voiceCall = useEmergencyCallController();

  const applySessionUpdate = useCallback(
    (nextSession: AssistanceSession) => {
      sessionRef.current = nextSession;
      setSession(nextSession);
      upsertSession(nextSession);
      setActiveSession(nextSession);
    },
    [setActiveSession, upsertSession]
  );

  useEffect(() => {
    sessionRef.current = session;
  }, [session]);

  const isEmergencySession = (session?.session_type ?? requestedType) === 'emergency';
  const isUserAssistant = Boolean(role === 'assistant' || currentUserId === session?.assistant_user_id);
  const canShareLocation = Boolean(session && currentUserId === session.blind_user_id);
  const callEnabled = voiceCall.enabled && voiceCall.sessionId === sessionId;
  const hangupCall = voiceCall.hangup;

  const sessionTitle = useMemo(() => {
    if (!session) {
      return isEmergencySession ? t('emergency.title') : t('assist.title');
    }

    if (isUserAssistant) {
      return session.blind_user_name || t('assist.title');
    }

    return session.assistant_user_name || t('assist.title');
  }, [isEmergencySession, isUserAssistant, session, t]);

  const callStatusLabel = useMemo(() => {
    switch (voiceCall.callState) {
      case 'preparing':
        return t('assist.preparingCall');
      case 'waiting':
        return t('assist.waitingForConnection');
      case 'ringing':
        return t('assist.callReady');
      case 'connecting':
        return t('assist.callConnecting');
      case 'connected':
        return t('assist.connected');
      case 'failed':
        return t('assist.callFailed');
      case 'ended':
        return t('assist.ended');
      default:
        return t('assist.callIdle');
    }
  }, [t, voiceCall.callState]);

  const loadSession = useCallback(
    async (targetSessionId: string) => {
      const nextSession = await api.get<AssistanceSession>(`/assist/sessions/${targetSessionId}`);
      applySessionUpdate(nextSession);
      setSessionId(nextSession.id);
      return nextSession;
    },
    [applySessionUpdate]
  );

  const initializeSession = useCallback(async () => {
    setLoading(true);
    try {
      if (sessionId) {
        await loadSession(sessionId);
        return;
      }

      if (requestedType === 'emergency') {
        const response = await triggerEmergency({
          triggerSource: 'manual',
          navigate: false,
        });

        if (!response?.session) {
          throw new Error(t('common.error'));
        }

        applySessionUpdate(response.session);
        setSessionId(response.session.id);
        if (response.alert) {
          setLatestAlert(response.alert);
          upsertAlert(response.alert);
        }
        return;
      }

      const createdSession = await api.post<AssistanceSession>('/assist/sessions', {
        session_type: requestedType,
      });
      applySessionUpdate(createdSession);
      setSessionId(createdSession.id);
      await hapticFeedback('success');
      await speak('assist.requesting', language);
    } catch (error: unknown) {
      const message = error instanceof Error && error.message ? error.message : t('common.error');
      await hapticFeedback('error');
      await speak(message, language);
      Alert.alert(t('common.error'), message, [
        {
          text: t('common.ok'),
          onPress: () => router.back(),
        },
      ]);
    } finally {
      setLoading(false);
    }
  }, [
    language,
    loadSession,
    requestedType,
    sessionId,
    t,
    applySessionUpdate,
    upsertAlert,
  ]);

  useEffect(() => {
    void initializeSession();
  }, [initializeSession]);

  useEffect(() => {
    if (!sessionId) {
      return;
    }

    const unsubscribe = realtimeClient.subscribe((event: RealtimeEnvelope) => {
      if (event.session && event.session.id === sessionId) {
        applySessionUpdate(event.session);

        if (FINAL_SESSION_STATUSES.has(event.session.status) && isEmergencySession) {
          void stopEmergencyLocationTracking(event.session.id);
        }
      }

      if (event.alert && event.alert.session_id === sessionId) {
        setLatestAlert(event.alert);
        upsertAlert(event.alert);
      }

      if (event.type === 'location.update' && event.session_id === sessionId) {
        const currentSession = sessionRef.current;
        if (!currentSession) {
          return;
        }

        applySessionUpdate(mergeSessionLocation(currentSession, event));
      }
    });

    return unsubscribe;
  }, [applySessionUpdate, isEmergencySession, sessionId, upsertAlert]);

  useEffect(() => {
    if (
      !sessionId ||
      !session ||
      !isEmergencySession ||
      currentUserId !== session.blind_user_id ||
      !LIVE_SESSION_STATUSES.has(session.status) ||
      locationTrackingStartedRef.current
    ) {
      return;
    }

    locationTrackingStartedRef.current = true;
    void startEmergencyLocationTracking(sessionId).catch(() => {
      locationTrackingStartedRef.current = false;
    });
  }, [currentUserId, isEmergencySession, session, sessionId]);

  useEffect(() => {
    if (!session || !FINAL_SESSION_STATUSES.has(session.status)) {
      return;
    }

    locationTrackingStartedRef.current = false;
  }, [session]);

  useEffect(() => {
    if (
      !sessionId ||
      !session ||
      voiceCall.callState !== 'connecting' ||
      session.status === 'connecting' ||
      session.status === 'connected' ||
      FINAL_SESSION_STATUSES.has(session.status)
    ) {
      return;
    }

    void api.patch<AssistanceSession>(`/assist/sessions/${sessionId}`, { status: 'connecting' })
      .then((nextSession) => {
        applySessionUpdate(nextSession);
      })
      .catch(() => undefined);
  }, [applySessionUpdate, session, sessionId, voiceCall.callState]);

  useEffect(() => {
    if (!__DEV__) {
      return;
    }

    return subscribeEmergencyCallDebug((entries) => {
      setDebugLogs((current) => {
        const currentLastId = current[current.length - 1]?.id ?? null;
        const nextLastId = entries[entries.length - 1]?.id ?? null;

        if (current.length === entries.length && currentLastId === nextLastId) {
          return current;
        }

        return entries;
      });
    });
  }, []);

  const refreshSession = useCallback(async () => {
    if (!sessionId) {
      return;
    }

    setRefreshing(true);
    try {
      await loadSession(sessionId);
    } catch (error: unknown) {
      const message = error instanceof Error && error.message ? error.message : t('common.error');
      Alert.alert(t('common.error'), message);
    } finally {
      setRefreshing(false);
    }
  }, [loadSession, sessionId, t]);

  const acceptSession = useCallback(async () => {
    if (!sessionId || !session) {
      return;
    }

    setActionLoading(true);
    try {
      const nextSession =
        session.session_type === 'emergency'
          ? await api.post<AssistanceSession>(`/assist/sessions/${sessionId}/accept`, {})
          : await api.patch<AssistanceSession>(`/assist/sessions/${sessionId}`, { status: 'accepted' });

      applySessionUpdate(nextSession);
      await hapticFeedback('success');
      await speak(
        session.session_type === 'emergency' ? 'assist.acceptedEmergency' : 'assist.connected',
        language
      );
    } catch (error: unknown) {
      const message = error instanceof Error && error.message ? error.message : t('common.error');
      await hapticFeedback('error');
      Alert.alert(t('common.error'), message);
    } finally {
      setActionLoading(false);
    }
  }, [applySessionUpdate, language, session, sessionId, t]);

  const endSession = useCallback(async () => {
    if (!sessionId) {
      router.back();
      return;
    }

    setActionLoading(true);
    try {
      const endedSession =
        session?.session_type === 'emergency'
          ? await api.post<AssistanceSession>(`/assist/sessions/${sessionId}/end`, {})
          : await api.patch<AssistanceSession>(`/assist/sessions/${sessionId}`, { status: 'ended' });

      applySessionUpdate(endedSession);
    } catch {
      // Fall through and close the screen even if the backend is unreachable.
    } finally {
      hangupCall();
      if (isEmergencySession) {
        await stopEmergencyLocationTracking(sessionId);
      }
      locationTrackingStartedRef.current = false;
      setActionLoading(false);
      router.back();
    }
  }, [applySessionUpdate, hangupCall, isEmergencySession, session?.session_type, sessionId]);

  const startRecording = useCallback(async () => {
    try {
      const permission = await AudioModule.requestRecordingPermissionsAsync();
      if (!permission.granted) {
        Alert.alert(t('common.error'), t('assist.microphoneRequired'));
        return;
      }

      recorder.record();
      setIsRecording(true);
      await hapticFeedback('medium');
    } catch {
      await hapticFeedback('error');
    }
  }, [recorder, t]);

  const stopRecording = useCallback(async () => {
    if (!sessionId) {
      return;
    }

    setIsRecording(false);
    try {
      await recorder.stop();
      const uri = recorder.uri;
      if (uri) {
        await api.uploadFile(`/assist/sessions/${sessionId}/push-to-talk`, uri, 'file');
        await hapticFeedback('success');
      }
    } catch {
      await hapticFeedback('error');
    }
  }, [recorder, sessionId]);

  const sendImage = useCallback(async () => {
    if (!cameraRef.current || !sessionId) {
      return;
    }

    try {
      const photo = await cameraRef.current.takePictureAsync({ quality: 0.7 });
      if (photo?.uri) {
        await api.uploadFile(`/assist/sessions/${sessionId}/send-image`, photo.uri, 'file');
        await hapticFeedback('success');
        await speak('assist.imageSent', language);
      }
    } catch {
      await hapticFeedback('error');
    }
  }, [language, sessionId]);

  const shareLocationNow = useCallback(async () => {
    if (!sessionId) {
      return;
    }

    const updated = await sendManualEmergencyLocationUpdate(sessionId);
    if (updated) {
      await hapticFeedback('success');
      await speak('assist.locationUpdated', language);
      void refreshSession();
      return;
    }

    await hapticFeedback('error');
    Alert.alert(t('common.error'), t('assist.locationUnavailable'));
  }, [language, refreshSession, sessionId, t]);

  if (loading) {
    return (
      <SafeAreaView style={styles.loadingContainer}>
        <ActivityIndicator size="large" color="#E11D48" />
        <Text style={styles.loadingText}>{t('common.loading')}</Text>
      </SafeAreaView>
    );
  }

  if (!session) {
    return (
      <SafeAreaView style={styles.loadingContainer}>
        <Text style={styles.loadingText}>{t('common.error')}</Text>
      </SafeAreaView>
    );
  }

  const liveLocationAvailable = session.latitude != null && session.longitude != null;
  const showAcceptButton = isUserAssistant && session.status === 'pending';
  const showRetryButton = !FINAL_SESSION_STATUSES.has(session.status) && voiceCall.callState === 'failed';
  const sessionDebugLogs = __DEV__
    ? debugLogs
        .filter((entry) => entry.sessionId == null || entry.sessionId === session.id)
        .slice(-12)
        .reverse()
    : [];

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity
          onPress={endSession}
          accessibilityLabel={t('common.back')}
          accessibilityRole="button"
        >
          <FontAwesome5 name="times" size={20} color="#FFFFFF" />
        </TouchableOpacity>
        <Text style={styles.title}>{sessionTitle}</Text>
        <View style={[styles.statusBadge, { backgroundColor: statusColor(session.status, session.session_type) }]}>
          <Text style={styles.statusText}>{session.status.toUpperCase()}</Text>
        </View>
      </View>

      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        {isEmergencySession ? (
          <View style={styles.emergencyBanner}>
            <FontAwesome5 name="shield-alt" size={18} color="#FFFFFF" />
            <Text style={styles.emergencyBannerText}>{t('assist.emergencyActive')}</Text>
          </View>
        ) : null}

        <View style={styles.primaryCard}>
          <Text style={styles.primaryTitle}>
            {isUserAssistant ? session.blind_user_name || t('assist.title') : session.assistant_user_name || t('assist.title')}
          </Text>
          <Text style={styles.primaryCopy}>
            {isUserAssistant ? t('assist.incomingEmergencyPrompt') : t('assist.waitingForAssistant')}
          </Text>
          <Text style={styles.primaryMeta}>
            {t('assist.sessionStarted')} {formatTimestamp(session.created_at)}
          </Text>
          {session.accepted_at ? (
            <Text style={styles.primaryMeta}>
              {t('assist.requestAccepted')} {formatTimestamp(session.accepted_at)}
            </Text>
          ) : null}
          {latestAlert?.trigger_source ? (
            <Text style={styles.primaryMeta}>
              {t('assist.triggeredBy')} {latestAlert.trigger_source.replace(/_/g, ' ')}
            </Text>
          ) : null}
        </View>

        <View style={styles.callCard}>
          <Text style={styles.sectionTitle}>{t('assist.callSection')}</Text>
          <Text style={styles.callStatus}>{callStatusLabel}</Text>
          <Text style={styles.callHint}>
            {session.status === 'pending'
              ? isUserAssistant
                ? t('assist.acceptToStart')
                : t('assist.waitingForAssistant')
              : t('assist.callAccessibilityHint')}
          </Text>

          {showAcceptButton ? (
            <TouchableOpacity
              style={styles.primaryActionButton}
              onPress={() => {
                void acceptSession();
              }}
              accessibilityRole="button"
              accessibilityLabel={t('assist.acceptEmergency')}
              disabled={actionLoading}
            >
              {actionLoading ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <>
                  <FontAwesome5 name="phone" size={18} color="#FFFFFF" />
                  <Text style={styles.primaryActionText}>{t('assist.acceptEmergency')}</Text>
                </>
              )}
            </TouchableOpacity>
          ) : null}

          {showRetryButton ? (
            <TouchableOpacity
              style={styles.secondaryActionButton}
              onPress={() => {
                void voiceCall.retry();
              }}
              accessibilityRole="button"
              accessibilityLabel={t('assist.retryCall')}
            >
              <FontAwesome5 name="sync" size={16} color="#FFFFFF" />
              <Text style={styles.secondaryActionText}>{t('assist.retryCall')}</Text>
            </TouchableOpacity>
          ) : null}

          {callEnabled ? (
            <View style={styles.inlineActions}>
              <TouchableOpacity
                style={styles.inlineActionButton}
                onPress={voiceCall.toggleMute}
                accessibilityRole="button"
                accessibilityLabel={voiceCall.isMuted ? t('assist.unmute') : t('assist.mute')}
              >
                <FontAwesome5
                  name={voiceCall.isMuted ? 'microphone-slash' : 'microphone'}
                  size={16}
                  color="#FFFFFF"
                />
                <Text style={styles.inlineActionText}>
                  {voiceCall.isMuted ? t('assist.unmute') : t('assist.mute')}
                </Text>
              </TouchableOpacity>

              {canShareLocation ? (
                <TouchableOpacity
                  style={styles.inlineActionButton}
                  onPress={shareLocationNow}
                  accessibilityRole="button"
                  accessibilityLabel={t('assist.shareLocation')}
                >
                  <FontAwesome5 name="map-marker-alt" size={16} color="#FFFFFF" />
                  <Text style={styles.inlineActionText}>{t('assist.shareLocation')}</Text>
                </TouchableOpacity>
              ) : null}
            </View>
          ) : null}
        </View>

        <View style={styles.mapCard}>
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitle}>{t('assist.liveLocation')}</Text>
            <TouchableOpacity
              onPress={() => {
                void refreshSession();
              }}
              accessibilityRole="button"
              accessibilityLabel={t('common.retry')}
            >
              {refreshing ? (
                <ActivityIndicator color="#93A4AE" />
              ) : (
                <FontAwesome5 name="sync" size={14} color="#93A4AE" />
              )}
            </TouchableOpacity>
          </View>
          {liveLocationAvailable ? (
            <>
              <AlertMap
                latitude={session.latitude as number}
                longitude={session.longitude as number}
                title={session.blind_user_name || t('emergency.title')}
                description={formatTimestamp(session.last_location_at || session.created_at)}
                accessibilityLabel={t('assist.liveLocation')}
                accuracy={session.location_accuracy}
              />
              <Text style={styles.locationMeta}>
                {t('assist.lastLocationUpdate')} {formatTimestamp(session.last_location_at || session.created_at)}
              </Text>
            </>
          ) : (
            <Text style={styles.emptyStateText}>{t('assist.locationUnavailable')}</Text>
          )}
        </View>

        <View style={styles.mediaCard}>
          <Text style={styles.sectionTitle}>{t('assist.extraTools')}</Text>
          <TouchableOpacity
            style={[styles.pttButton, isRecording && styles.pttButtonActive]}
            onPressIn={startRecording}
            onPressOut={stopRecording}
            accessibilityRole="button"
            accessibilityLabel={t('assist.pushToTalk')}
          >
            <FontAwesome5 name="microphone" size={26} color="#FFFFFF" />
            <Text style={styles.pttText}>
              {isRecording ? t('assist.recording') : t('assist.pushToTalk')}
            </Text>
          </TouchableOpacity>

          <View style={styles.inlineActions}>
            <TouchableOpacity
              style={styles.inlineActionButton}
              onPress={sendImage}
              accessibilityRole="button"
              accessibilityLabel={t('assist.sendImage')}
            >
              <FontAwesome5 name="camera" size={16} color="#FFFFFF" />
              <Text style={styles.inlineActionText}>{t('assist.sendImage')}</Text>
            </TouchableOpacity>

            {canShareLocation ? (
              <TouchableOpacity
                style={styles.inlineActionButton}
                onPress={shareLocationNow}
                accessibilityRole="button"
                accessibilityLabel={t('assist.shareLocation')}
              >
                <FontAwesome5 name="location-arrow" size={16} color="#FFFFFF" />
                <Text style={styles.inlineActionText}>{t('assist.shareLocation')}</Text>
              </TouchableOpacity>
            ) : null}
          </View>

          <View style={styles.cameraShell}>
            {cameraPermission?.granted ? (
              <CameraView ref={cameraRef} style={styles.cameraPreview} facing="back" />
            ) : (
              <View style={styles.cameraPlaceholder}>
                <FontAwesome5 name="camera" size={34} color="#64748B" />
                <Text style={styles.emptyStateText}>{t('assist.cameraUnavailable')}</Text>
              </View>
            )}
          </View>
        </View>

        {__DEV__ && sessionDebugLogs.length > 0 ? (
          <View style={styles.debugCard}>
            <Text style={styles.sectionTitle}>Call Debug</Text>
            {sessionDebugLogs.map((entry) => {
              const payloadText = formatDebugPayload(entry.data);
              return (
                <View key={entry.id} style={styles.debugRow}>
                  <Text style={styles.debugTimestamp}>
                    {new Date(entry.at).toLocaleTimeString()} [{entry.level}]
                  </Text>
                  <Text style={styles.debugMessage}>{entry.message}</Text>
                  {payloadText ? <Text style={styles.debugPayload}>{payloadText}</Text> : null}
                </View>
              );
            })}
          </View>
        ) : null}

        <TouchableOpacity
          style={styles.endButton}
          onPress={() => {
            void endSession();
          }}
          accessibilityRole="button"
          accessibilityLabel={isEmergencySession ? t('assist.endEmergency') : t('common.done')}
        >
          <FontAwesome5 name="phone-slash" size={18} color="#FFFFFF" />
          <Text style={styles.endButtonText}>
            {isEmergencySession ? t('assist.endEmergency') : t('common.done')}
          </Text>
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#071119',
  },
  loadingContainer: {
    flex: 1,
    backgroundColor: '#071119',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 14,
  },
  loadingText: {
    color: '#D7E4EA',
    fontSize: 16,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingTop: 16,
    paddingBottom: 10,
  },
  title: {
    flex: 1,
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '800',
    textAlign: 'center',
    marginHorizontal: 12,
  },
  statusBadge: {
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
    minWidth: 84,
    alignItems: 'center',
  },
  statusText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '800',
  },
  content: {
    paddingHorizontal: 18,
    paddingBottom: 36,
    gap: 14,
  },
  emergencyBanner: {
    backgroundColor: '#B91C1C',
    borderRadius: 18,
    paddingHorizontal: 16,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  emergencyBannerText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
  },
  primaryCard: {
    backgroundColor: '#0F1B26',
    borderRadius: 24,
    borderWidth: 1,
    borderColor: '#22313D',
    padding: 20,
  },
  primaryTitle: {
    color: '#FFFFFF',
    fontSize: 24,
    fontWeight: '800',
    marginBottom: 8,
  },
  primaryCopy: {
    color: '#D7E4EA',
    fontSize: 15,
    lineHeight: 22,
    marginBottom: 10,
  },
  primaryMeta: {
    color: '#94A3B8',
    fontSize: 13,
    marginBottom: 4,
  },
  callCard: {
    backgroundColor: '#0F1B26',
    borderRadius: 24,
    borderWidth: 1,
    borderColor: '#22313D',
    padding: 20,
    gap: 12,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  sectionTitle: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '800',
  },
  callStatus: {
    color: '#7DD3FC',
    fontSize: 20,
    fontWeight: '800',
  },
  callHint: {
    color: '#CBD5E1',
    fontSize: 14,
    lineHeight: 21,
  },
  primaryActionButton: {
    minHeight: 58,
    borderRadius: 18,
    backgroundColor: '#16A34A',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  primaryActionText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '800',
  },
  secondaryActionButton: {
    minHeight: 52,
    borderRadius: 16,
    backgroundColor: '#334155',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  secondaryActionText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
  inlineActions: {
    flexDirection: 'row',
    gap: 10,
  },
  inlineActionButton: {
    flex: 1,
    minHeight: 48,
    borderRadius: 16,
    backgroundColor: '#1E293B',
    borderWidth: 1,
    borderColor: '#334155',
    justifyContent: 'center',
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 12,
  },
  inlineActionText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  mapCard: {
    backgroundColor: '#0F1B26',
    borderRadius: 24,
    borderWidth: 1,
    borderColor: '#22313D',
    padding: 20,
  },
  locationMeta: {
    color: '#94A3B8',
    fontSize: 13,
  },
  mediaCard: {
    backgroundColor: '#0F1B26',
    borderRadius: 24,
    borderWidth: 1,
    borderColor: '#22313D',
    padding: 20,
    gap: 14,
  },
  pttButton: {
    minHeight: 84,
    borderRadius: 20,
    backgroundColor: '#2563EB',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  pttButtonActive: {
    backgroundColor: '#DC2626',
  },
  pttText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '800',
  },
  cameraShell: {
    minHeight: 220,
    borderRadius: 20,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: '#22313D',
    backgroundColor: '#0B1620',
  },
  cameraPreview: {
    flex: 1,
  },
  cameraPlaceholder: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    gap: 10,
    padding: 20,
  },
  debugCard: {
    backgroundColor: '#08131E',
    borderRadius: 24,
    borderWidth: 1,
    borderColor: '#1E293B',
    padding: 20,
    gap: 12,
  },
  debugRow: {
    gap: 4,
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#162230',
  },
  debugTimestamp: {
    color: '#7DD3FC',
    fontSize: 11,
    fontWeight: '700',
  },
  debugMessage: {
    color: '#E2E8F0',
    fontSize: 13,
    fontWeight: '600',
  },
  debugPayload: {
    color: '#94A3B8',
    fontSize: 11,
    lineHeight: 16,
  },
  emptyStateText: {
    color: '#94A3B8',
    fontSize: 14,
    textAlign: 'center',
    lineHeight: 20,
  },
  endButton: {
    minHeight: 58,
    borderRadius: 18,
    backgroundColor: '#DC2626',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    marginTop: 8,
  },
  endButtonText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '800',
  },
});
