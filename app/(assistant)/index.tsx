import { AlertMap } from '@/components/AlertMap';
import { useAssistantDashboardActions } from '@/hooks/useAssistantDashboardActions';
import { useTranslation } from '@/i18n/LanguageContext';
import { hapticFeedback } from '@/services/accessibility';
import { api, isAuthenticationRequiredError } from '@/services/apiClient';
import { useAppStore } from '@/stores/appStore';
import {
  getSanitizedAccessToken,
  hasAuthenticatedSession,
  useAuthStore,
} from '@/stores/authStore';
import { useDashboardPreferencesStore } from '@/stores/dashboardPreferencesStore';
import { useSettingsStore } from '@/stores/settingsStore';
import type { AssistanceSession, EmergencyAlert } from '@/types/emergency';
import { FontAwesome5 } from '@expo/vector-icons';
import { Redirect, router } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

const FINAL_SESSION_STATUSES = new Set(['ended', 'cancelled', 'failed']);
const EMPTY_HIDDEN_ALERT_IDS: string[] = [];

function normalizeToken(value?: string | null): string {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function isFinalSessionStatus(status?: string | null): boolean {
  return FINAL_SESSION_STATUSES.has(normalizeToken(status));
}

function isEmergencySessionType(sessionType?: string | null): boolean {
  return normalizeToken(sessionType) === 'emergency';
}

function riskColor(level: string): string {
  switch (level) {
    case 'HIGH':
      return '#DC2626';
    case 'MEDIUM':
      return '#F59E0B';
    default:
      return '#16A34A';
  }
}

function formatTimestamp(value?: string | null): string {
  if (!value) {
    return '';
  }

  return new Date(value).toLocaleString();
}

function formatAlertType(alertType: string): string {
  return alertType.replace(/_/g, ' ').replace(/\b\w/g, (value) => value.toUpperCase());
}

function openSession(sessionId: string) {
  router.push(`/assist/session?sessionId=${encodeURIComponent(sessionId)}` as any);
}

function canDismissAlert(
  alert: EmergencyAlert,
  sessionsById: Map<string, AssistanceSession>
): boolean {
  const alertStatus = normalizeToken(alert.status);

  if (!alert.session_id) {
    return ['acknowledged', 'resolved'].includes(alertStatus);
  }

  const session = sessionsById.get(alert.session_id);
  if (!session) {
    return ['acknowledged', 'resolved'].includes(alertStatus);
  }

  return isFinalSessionStatus(session.status);
}

function filterHiddenAlerts(
  items: EmergencyAlert[],
  hiddenAlertIdSet: ReadonlySet<string>
): EmergencyAlert[] {
  if (items.length === 0 || hiddenAlertIdSet.size === 0) {
    return items;
  }

  const nextItems = items.filter((alert) => !hiddenAlertIdSet.has(alert.id));
  return nextItems.length === items.length ? items : nextItems;
}

export default function AssistantDashboardScreen() {
  const { t } = useTranslation();
  const authHydrated = useAuthStore((state) => state.hasHydrated);
  const accessToken = useAuthStore((state) => state.accessToken);
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
  const sessionVerified = useAuthStore((state) => state.sessionVerified);
  const currentUserId = useSettingsStore((state) => state.userId);
  const sessions = useAppStore((state) => state.sessions);
  const setSessions = useAppStore((state) => state.setSessions);
  const upsertSession = useAppStore((state) => state.upsertSession);
  const pairings = useAppStore((state) => state.pairings);
  const setPairings = useAppStore((state) => state.setPairings);
  const alerts = useAppStore((state) => state.alerts);
  const setAlerts = useAppStore((state) => state.setAlerts);
  const upsertAlert = useAppStore((state) => state.upsertAlert);
  const setActiveSession = useAppStore((state) => state.setActiveSession);
  const dashboardPreferencesHydrated = useDashboardPreferencesStore((state) => state.hasHydrated);
  const hiddenAlertIdsByUser = useDashboardPreferencesStore((state) => state.hiddenAlertIdsByUser);
  const hiddenAlertIds = useMemo(
    () =>
      currentUserId
        ? hiddenAlertIdsByUser[currentUserId] ?? EMPTY_HIDDEN_ALERT_IDS
        : EMPTY_HIDDEN_ALERT_IDS,
    [currentUserId, hiddenAlertIdsByUser]
  );
  const [loading, setLoading] = useState(false);
  const [selectedAlertId, setSelectedAlertId] = useState<string | null>(null);
  const hiddenAlertIdSet = useMemo(() => new Set(hiddenAlertIds), [hiddenAlertIds]);
  const sanitizedAccessToken = getSanitizedAccessToken(accessToken);
  const sessionReady = hasAuthenticatedSession({
    accessToken,
    hasHydrated: authHydrated,
    isAuthenticated,
    sessionVerified,
  });
  const sessionsById = useMemo(
    () => new Map(sessions.map((session) => [session.id, session])),
    [sessions]
  );
  const { dismissAlert, dismissingAlertIds } = useAssistantDashboardActions();

  const loadDashboard = useCallback(async () => {
    if (!sessionReady) {
      setLoading(false);
      return;
    }

    setLoading(true);
    try {
      const [sessionData, pairingData, alertData] = await Promise.all([
        api.get<AssistanceSession[]>('/assist/sessions'),
        api.get('/pairing/status'),
        api.get<EmergencyAlert[]>('/alerts'),
      ]);

      setSessions(sessionData);
      setPairings(pairingData);
      setAlerts(alertData);
    } catch (error) {
      if (isAuthenticationRequiredError(error)) {
        return;
      }

      console.error('[assistant-dashboard] Failed to refresh pairing dashboard', error);
    } finally {
      setLoading(false);
    }
  }, [sessionReady, setAlerts, setPairings, setSessions]);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const visibleAlerts = useMemo(
    () => filterHiddenAlerts(alerts, hiddenAlertIdSet),
    [alerts, hiddenAlertIdSet]
  );
  const activeSessions = useMemo(
    () => sessions.filter((session) => !isFinalSessionStatus(session.status)),
    [sessions]
  );
  const activePairings = useMemo(
    () => pairings.filter((pairing) => pairing.status === 'active'),
    [pairings]
  );
  const hasActivePairing = activePairings.length > 0;
  const openAlerts = useMemo(
    () =>
      hasActivePairing
        ? visibleAlerts.filter((alert) => !['resolved', 'acknowledged'].includes(normalizeToken(alert.status)))
        : [],
    [hasActivePairing, visibleAlerts]
  );
  const selectedAlert = useMemo(
    () => visibleAlerts.find((alert) => alert.id === selectedAlertId) || visibleAlerts[0],
    [selectedAlertId, visibleAlerts]
  );
  const hasSelectedLocation =
    selectedAlert?.latitude != null && selectedAlert?.longitude != null;

  useEffect(() => {
    setSelectedAlertId((current) => {
      if (current && visibleAlerts.some((alert) => alert.id === current)) {
        return current;
      }

      return visibleAlerts[0]?.id ?? null;
    });
  }, [visibleAlerts]);

  const acceptEmergency = useCallback(
    async (alert: EmergencyAlert) => {
      try {
        if (alert.session_id) {
          const session = await api.post<AssistanceSession>(
            `/assist/sessions/${alert.session_id}/accept`,
            {}
          );
          upsertSession(session);
          setActiveSession(session);
          upsertAlert({
            ...alert,
            status: 'acknowledged',
            acknowledged_at: new Date().toISOString(),
          });
          await hapticFeedback('success');
          openSession(session.id);
          return;
        }

        const updatedAlert = await api.post<EmergencyAlert>(`/alerts/${alert.id}/acknowledge`, {});
        upsertAlert(updatedAlert);
        await hapticFeedback('success');
      } catch (error: unknown) {
        if (isAuthenticationRequiredError(error)) {
          return;
        }

        const message = error instanceof Error && error.message ? error.message : t('common.error');
        Alert.alert(t('common.error'), message);
      }
    },
    [setActiveSession, t, upsertAlert, upsertSession]
  );

  const dismissAlertFromDashboard = useCallback(
    async (alert: EmergencyAlert) => {
      if (selectedAlertId === alert.id) {
        setSelectedAlertId(null);
      }

      try {
        await dismissAlert(alert);
      } catch (error: unknown) {
        if (isAuthenticationRequiredError(error)) {
          return;
        }

        const message = error instanceof Error && error.message ? error.message : t('common.error');
        Alert.alert(t('common.error'), message);
      }
    },
    [dismissAlert, selectedAlertId, sessionsById, t]
  );

  const handleAlertPress = useCallback(
    (alert: EmergencyAlert) => {
      setSelectedAlertId(alert.id);
    },
    []
  );

  const isDashboardLoading = loading || !dashboardPreferencesHydrated || !sessionReady;
  const shouldRedirectToLogin =
    authHydrated && (!isAuthenticated || !sanitizedAccessToken);

  if (shouldRedirectToLogin) {
    return <Redirect href="/preauth/login" />;
  }

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.screenLayer}>
        <View style={styles.header}>
          <View>
            <Text style={styles.eyebrow}>{t('dashboard.title')}</Text>
            <Text style={styles.title}>VisionAssist</Text>
          </View>
          <View style={styles.headerActions}>
            <TouchableOpacity
              style={styles.iconButton}
              onPress={() => router.push('/pairing')}
              accessibilityRole="button"
              accessibilityLabel={t('pairing.title')}
            >
              <FontAwesome5 name="link" size={18} color="#FFFFFF" />
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.iconButton}
              onPress={() => router.push('/settings')}
              accessibilityRole="button"
              accessibilityLabel={t('settings.title')}
            >
              <FontAwesome5 name="cog" size={18} color="#FFFFFF" />
            </TouchableOpacity>
          </View>
        </View>

        <ScrollView
          contentContainerStyle={styles.content}
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.statsRow}>
            <StatCard label={t('dashboard.activeSessions')} value={activeSessions.length} accent="#0EA5E9" />
            <StatCard label={t('dashboard.pairedUsers')} value={activePairings.length} accent="#16A34A" />
            <StatCard label={t('dashboard.emergencies')} value={openAlerts.length} accent="#DC2626" />
          </View>

          <Text style={styles.sectionTitle}>{t('dashboard.pairedUsers')}</Text>
          <View style={styles.cardGroup}>
            {activePairings.length === 0 ? (
              <EmptyCard label={isDashboardLoading ? t('common.loading') : t('assistantSettings.noPairedUser')} />
            ) : (
              activePairings.map((pairing) => (
                <View
                  key={pairing.id}
                  style={styles.pairingCard}
                  accessible
                  accessibilityRole="text"
                  accessibilityLabel={pairing.blind_user_name || pairing.assistant_user_name || pairing.status}
                >
                  <View style={styles.statusDot} />
                  <View style={styles.pairingCopy}>
                    <Text style={styles.pairingName}>
                      {pairing.blind_user_name || pairing.assistant_user_name || pairing.status}
                    </Text>
                    <Text style={styles.pairingMeta}>{pairing.status.toUpperCase()}</Text>
                  </View>
                </View>
              ))
            )}
          </View>

          {hasActivePairing ? (
            <>
              <Text style={styles.sectionTitle}>{t('dashboard.activeSessions')}</Text>
              <View style={styles.cardGroup}>
                {activeSessions.length === 0 ? (
                  <EmptyCard label={isDashboardLoading ? t('common.loading') : t('dashboard.noSessions')} />
                ) : (
                  activeSessions.map((session) => (
                    <View
                      key={session.id}
                      style={styles.sessionCard}
                    >
                      <View style={styles.sessionHeader}>
                        <Pressable
                          style={({ pressed }) => [
                            styles.sessionPrimaryAction,
                            pressed && styles.primaryCardPressed,
                          ]}
                          onPress={() => {
                            setActiveSession(session);
                            openSession(session.id);
                          }}
                          accessibilityRole="button"
                          accessibilityLabel={`${session.blind_user_name || t('assist.title')} ${session.status}`}
                        >
                          <View style={styles.sessionIcon}>
                            <FontAwesome5
                              name={isEmergencySessionType(session.session_type) ? 'phone-alt' : 'hands-helping'}
                              size={16}
                              color="#FFFFFF"
                            />
                          </View>
                          <View style={styles.sessionCopy}>
                            <Text style={styles.sessionTitle}>
                              {session.blind_user_name || t('assist.title')}
                            </Text>
                            <Text style={styles.sessionMeta}>
                              {session.session_type.toUpperCase()} - {session.status.toUpperCase()}
                            </Text>
                          </View>
                          <FontAwesome5 name="chevron-right" size={14} color="#94A3B8" />
                        </Pressable>
                        <View style={styles.sessionActions} pointerEvents="box-none">
                          {isEmergencySessionType(session.session_type) ? (
                            <Pressable
                              style={({ pressed }) => [
                                styles.inlineActionButton,
                                styles.inlineActionButtonDanger,
                                styles.inlineActionButtonDisabled,
                                pressed && styles.actionButtonPressed,
                              ]}
                              onPress={() => {
                                Alert.alert(
                                  t('dashboard.clearAction', { defaultValue: 'Clear' }),
                                  t('dashboard.clearDisabledHint', {
                                    defaultValue: 'Emergency calls can be cleared after they end.',
                                  })
                                );
                              }}
                              accessibilityRole="button"
                              accessibilityLabel={t('dashboard.clearEmergencyCall', {
                                defaultValue: 'Clear emergency call',
                              })}
                              accessibilityHint={t('dashboard.clearDisabledHint', {
                                defaultValue: 'Emergency calls can be cleared after they end.',
                              })}
                            >
                              <View style={styles.inlineActionButtonContent}>
                                <FontAwesome5 name="trash-alt" size={12} color="#94A3B8" />
                                <Text style={styles.inlineActionButtonTextDisabled}>
                                  {t('dashboard.clearAction', { defaultValue: 'Clear' })}
                                </Text>
                              </View>
                            </Pressable>
                          ) : null}
                        </View>
                      </View>
                    </View>
                  ))
                )}
              </View>

              <Text style={styles.sectionTitle}>{t('dashboard.emergencies')}</Text>
              {hasSelectedLocation ? (
                <View style={styles.mapCard}>
                  <AlertMap
                    latitude={selectedAlert.latitude as number}
                    longitude={selectedAlert.longitude as number}
                    title={selectedAlert.blind_user_name || t('emergency.title')}
                    description={`${selectedAlert.risk_level} ${formatTimestamp(selectedAlert.created_at)}`}
                    accessibilityLabel={`${selectedAlert.risk_level} ${t('emergency.title')}`}
                    accuracy={selectedAlert.accuracy}
                  />
                  <Text style={styles.mapCaption}>
                    {selectedAlert.blind_user_name || t('emergency.title')} - {formatAlertType(selectedAlert.alert_type)}
                  </Text>
                  <Text style={styles.mapMeta}>{formatTimestamp(selectedAlert.created_at)}</Text>
                </View>
              ) : (
                <EmptyCard label={isDashboardLoading ? t('common.loading') : t('dashboard.noSessions')} />
              )}

              <View style={styles.cardGroup}>
                {visibleAlerts.length === 0 ? (
                  <EmptyCard label={isDashboardLoading ? t('common.loading') : t('dashboard.noSessions')} />
                ) : (
                  visibleAlerts.map((alert) => {
                    const selected = alert.id === selectedAlert?.id;
                    const accent = riskColor(alert.risk_level);
                    const allowDismiss = canDismissAlert(alert, sessionsById);
                    const allowAcknowledge = !['acknowledged', 'resolved'].includes(
                      normalizeToken(alert.status)
                    );
                    const isDismissing = dismissingAlertIds.has(alert.id);

                    return (
                      <View
                        key={alert.id}
                        style={[
                          styles.alertCard,
                          { borderColor: selected ? accent : '#22313D' },
                        ]}
                      >
                        <Pressable
                          style={({ pressed }) => [
                            styles.alertCardPressable,
                            pressed && styles.primaryCardPressed,
                          ]}
                          onPress={() => {
                            handleAlertPress(alert);
                          }}
                          accessibilityRole="button"
                          accessibilityLabel={`${alert.risk_level} ${formatAlertType(alert.alert_type)}`}
                        >
                          <View style={styles.alertHeader}>
                            <View style={[styles.alertIcon, { backgroundColor: `${accent}1A` }]}>
                              <FontAwesome5 name="exclamation-circle" size={16} color={accent} />
                            </View>
                            <View style={styles.alertCopy}>
                              <Text style={styles.alertTitle}>
                                {alert.blind_user_name || t('emergency.title')}
                              </Text>
                              <Text style={styles.alertMeta}>
                                {formatAlertType(alert.alert_type)} - {formatTimestamp(alert.created_at)}
                              </Text>
                            </View>
                            <View style={[styles.riskBadge, { backgroundColor: accent }]}>
                              <Text style={styles.riskBadgeText}>{alert.risk_level}</Text>
                            </View>
                          </View>
                        </Pressable>

                        <View style={styles.alertFooter}>
                          <Text style={styles.alertStatus}>{alert.status.toUpperCase()}</Text>
                          <View style={styles.alertActions} pointerEvents="box-none">
                            {alert.session_id ? (
                              <Pressable
                                style={({ pressed }) => [
                                  styles.openSessionButton,
                                  pressed && styles.actionButtonPressed,
                                ]}
                                onPress={() => {
                                  openSession(alert.session_id as string);
                                }}
                                hitSlop={6}
                                accessibilityRole="button"
                                accessibilityLabel={t('emergency.openEmergency')}
                              >
                                <Text style={styles.openSessionText}>{t('emergency.openEmergency')}</Text>
                              </Pressable>
                            ) : null}
                            {allowAcknowledge ? (
                              <Pressable
                                style={({ pressed }) => [
                                  styles.ackButton,
                                  pressed && styles.actionButtonPressed,
                                ]}
                                onPress={() => {
                                  void acceptEmergency(alert);
                                }}
                                hitSlop={6}
                                accessibilityRole="button"
                                accessibilityLabel={t('assist.acceptEmergency')}
                              >
                                <Text style={styles.ackButtonText}>{t('assist.acceptEmergency')}</Text>
                              </Pressable>
                            ) : null}
                            <Pressable
                              style={({ pressed }) => [
                                styles.dismissButton,
                                !allowDismiss && styles.inlineActionButtonDisabled,
                                isDismissing && styles.actionButtonDisabled,
                                pressed && !isDismissing && styles.actionButtonPressed,
                              ]}
                              onPress={() => {
                                if (isDismissing) {
                                  return;
                                }

                                if (!allowDismiss) {
                                  Alert.alert(
                                    t('dashboard.dismissAction', { defaultValue: 'Dismiss' }),
                                    t('dashboard.dismissDisabledHint', {
                                      defaultValue:
                                        'This alert can be dismissed after it is acknowledged or the emergency call has ended.',
                                    })
                                  );
                                  return;
                                }

                                void dismissAlertFromDashboard(alert);
                              }}
                              disabled={isDismissing}
                              hitSlop={6}
                              accessibilityRole="button"
                              accessibilityState={{ disabled: isDismissing, busy: isDismissing }}
                              accessibilityLabel={t('dashboard.dismissAlert', {
                                defaultValue: 'Dismiss alert',
                              })}
                              accessibilityHint={
                                allowDismiss
                                  ? t('dashboard.dismissHint', {
                                      defaultValue: 'Dismiss completed alerts from this dashboard.',
                                    })
                                  : t('dashboard.dismissDisabledHint', {
                                      defaultValue:
                                        'This alert can be dismissed after it is acknowledged or the emergency call has ended.',
                                    })
                              }
                            >
                              {isDismissing ? (
                                <ActivityIndicator size="small" color="#FCA5A5" />
                              ) : (
                                <View style={styles.inlineActionButtonContent}>
                                  <FontAwesome5
                                    name="trash-alt"
                                    size={12}
                                    color={allowDismiss ? '#FBCFE8' : '#94A3B8'}
                                  />
                                  <Text
                                    style={[
                                      styles.dismissButtonText,
                                      !allowDismiss && styles.inlineActionButtonTextDisabled,
                                    ]}
                                  >
                                    {t('dashboard.dismissAction', { defaultValue: 'Dismiss' })}
                                  </Text>
                                </View>
                              )}
                            </Pressable>
                          </View>
                        </View>
                      </View>
                    );
                  })
                )}
              </View>
            </>
          ) : null}
        </ScrollView>
      </View>
    </SafeAreaView>
  );
}

function StatCard({
  label,
  value,
  accent,
}: {
  label: string;
  value: number;
  accent: string;
}) {
  return (
    <View style={[styles.statCard, { borderColor: `${accent}55` }]}>
      <Text style={[styles.statValue, { color: accent }]}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

function EmptyCard({ label }: { label: string }) {
  return (
    <View style={styles.emptyCard}>
      <FontAwesome5 name="map-marker-alt" size={22} color="#577082" />
      <Text style={styles.emptyText}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#071119',
    paddingHorizontal: 18,
    paddingTop: 16,
  },
  screenLayer: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 18,
  },
  headerActions: {
    flexDirection: 'row',
    gap: 10,
  },
  eyebrow: {
    color: '#93A4AE',
    fontSize: 13,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 1,
  },
  title: {
    color: '#FFFFFF',
    fontSize: 30,
    fontWeight: '800',
    marginTop: 4,
  },
  iconButton: {
    width: 46,
    height: 46,
    borderRadius: 23,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#0F1B26',
    borderWidth: 1,
    borderColor: '#22313D',
  },
  content: {
    paddingBottom: 132,
  },
  statsRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 22,
  },
  statCard: {
    flex: 1,
    backgroundColor: '#0F1B26',
    borderRadius: 18,
    borderWidth: 1,
    paddingVertical: 18,
    paddingHorizontal: 12,
    alignItems: 'center',
  },
  statValue: {
    fontSize: 28,
    fontWeight: '800',
    marginBottom: 6,
  },
  statLabel: {
    color: '#A0B1BC',
    fontSize: 12,
    textAlign: 'center',
    lineHeight: 17,
  },
  sectionTitle: {
    color: '#D7E4EA',
    fontSize: 18,
    fontWeight: '700',
    marginBottom: 12,
  },
  cardGroup: {
    gap: 12,
    marginBottom: 20,
  },
  pairingCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#0F1B26',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#22313D',
    padding: 16,
  },
  pairingCopy: {
    flex: 1,
  },
  pairingName: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
    marginBottom: 4,
  },
  pairingMeta: {
    color: '#93A4AE',
    fontSize: 12,
    fontWeight: '600',
  },
  statusDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: '#16A34A',
    marginRight: 14,
  },
  sessionCard: {
    backgroundColor: '#0F1B26',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#22313D',
    padding: 16,
  },
  sessionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  sessionPrimaryAction: {
    flex: 1,
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 14,
    paddingRight: 12,
  },
  primaryCardPressed: {
    opacity: 0.88,
  },
  sessionIcon: {
    width: 42,
    height: 42,
    borderRadius: 21,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#0EA5E9',
    marginRight: 12,
  },
  sessionCopy: {
    flex: 1,
  },
  sessionTitle: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
    marginBottom: 4,
  },
  sessionMeta: {
    color: '#93A4AE',
    fontSize: 12,
    fontWeight: '600',
  },
  sessionActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginLeft: 12,
    zIndex: 99,
    elevation: 8,
  },
  mapCard: {
    backgroundColor: '#0F1B26',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#22313D',
    padding: 12,
    marginBottom: 18,
  },
  mapCaption: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
    marginBottom: 4,
  },
  mapMeta: {
    color: '#93A4AE',
    fontSize: 12,
  },
  alertCard: {
    position: 'relative',
    backgroundColor: '#0F1B26',
    borderRadius: 20,
    borderWidth: 1,
    padding: 16,
  },
  alertCardPressable: {
    borderRadius: 16,
  },
  alertHeader: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  alertIcon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 12,
  },
  alertCopy: {
    flex: 1,
  },
  alertTitle: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
    marginBottom: 4,
  },
  alertMeta: {
    color: '#93A4AE',
    fontSize: 12,
    lineHeight: 18,
  },
  riskBadge: {
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  riskBadgeText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '800',
  },
  alertFooter: {
    marginTop: 14,
    gap: 12,
  },
  alertStatus: {
    color: '#A0B1BC',
    fontSize: 12,
    fontWeight: '700',
  },
  alertActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    zIndex: 99,
    elevation: 8,
  },
  ackButton: {
    flexGrow: 1,
    flexBasis: 132,
    minHeight: 44,
    borderRadius: 12,
    paddingHorizontal: 14,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#16A34A',
    zIndex: 99,
    elevation: 8,
  },
  ackButtonText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '800',
  },
  openSessionButton: {
    flexGrow: 1,
    flexBasis: 132,
    minHeight: 44,
    borderRadius: 12,
    paddingHorizontal: 14,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#1E293B',
    borderWidth: 1,
    borderColor: '#334155',
    zIndex: 99,
    elevation: 8,
  },
  openSessionText: {
    color: '#E2E8F0',
    fontSize: 13,
    fontWeight: '700',
  },
  dismissButton: {
    flexGrow: 1,
    flexBasis: 132,
    minHeight: 44,
    borderRadius: 12,
    paddingHorizontal: 14,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#3F1D2E',
    borderWidth: 1,
    borderColor: '#7F1D4A',
    zIndex: 99,
    elevation: 8,
  },
  inlineActionButton: {
    minWidth: 44,
    minHeight: 44,
    borderRadius: 10,
    paddingHorizontal: 12,
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 1,
    zIndex: 99,
    elevation: 8,
  },
  inlineActionButtonDanger: {
    backgroundColor: '#27111D',
    borderColor: '#4A1D31',
  },
  inlineActionButtonContent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  dismissButtonText: {
    color: '#FBCFE8',
    fontSize: 13,
    fontWeight: '700',
  },
  inlineActionButtonTextDisabled: {
    color: '#94A3B8',
  },
  inlineActionButtonDisabled: {
    opacity: 0.58,
  },
  actionButtonPressed: {
    opacity: 0.84,
  },
  actionButtonDisabled: {
    opacity: 0.72,
  },
  emptyCard: {
    backgroundColor: '#0F1B26',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#22313D',
    paddingVertical: 30,
    paddingHorizontal: 16,
    alignItems: 'center',
    gap: 10,
    marginBottom: 18,
  },
  emptyText: {
    color: '#93A4AE',
    fontSize: 14,
    textAlign: 'center',
  },
});
