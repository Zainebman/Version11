import { useAssistantDashboardActions } from '@/hooks/useAssistantDashboardActions';
import { useTranslation } from '@/i18n/LanguageContext';
import { isAuthenticationRequiredError } from '@/services/apiClient';
import { useAppStore } from '@/stores/appStore';
import type { AssistanceSession } from '@/types/emergency';
import { FontAwesome5 } from '@expo/vector-icons';
import React, { useCallback, useMemo } from 'react';
import { ActivityIndicator, Alert, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

const FINAL_SESSION_STATUSES = new Set(['ended', 'cancelled', 'failed']);

function normalizeToken(value?: string | null): string {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function isFinalSessionStatus(status?: string | null): boolean {
  return FINAL_SESSION_STATUSES.has(normalizeToken(status));
}

function canClearEmergencyHistorySession(session: AssistanceSession): boolean {
  return normalizeToken(session.session_type) === 'emergency' && isFinalSessionStatus(session.status);
}

export default function AssistantHistory() {
  const { t } = useTranslation();
  const sessions = useAppStore((s) => s.sessions);
  const { clearEmergencyCall, clearingCallIds } = useAssistantDashboardActions();
  const historySessions = useMemo(
    () => sessions.filter((session) => isFinalSessionStatus(session.status)),
    [sessions]
  );

  const handleClearSession = useCallback(
    async (session: AssistanceSession) => {
      try {
        await clearEmergencyCall(session);
      } catch (error: unknown) {
        if (isAuthenticationRequiredError(error)) {
          return;
        }

        const message = error instanceof Error && error.message ? error.message : t('common.error');
        Alert.alert(t('common.error'), message);
      }
    },
    [clearEmergencyCall, t]
  );

  return (
    <SafeAreaView style={styles.container}>
      <Text style={styles.title}>{t('dashboard.history')}</Text>
      {historySessions.length === 0 ? (
        <View style={styles.empty}>
          <Text style={styles.emptyText}>{t('dashboard.noSessions')}</Text>
        </View>
      ) : (
        <FlatList
          data={historySessions}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => {
            const canClearEmergencyCall = canClearEmergencyHistorySession(item);
            const isClearing = clearingCallIds.has(item.id);

            return (
              <View style={styles.card}>
                <View style={styles.cardHeader}>
                  <View style={styles.cardCopy}>
                    <Text style={styles.cardType}>{item.session_type.toUpperCase()}</Text>
                    <Text style={styles.cardName}>
                      {item.blind_user_name || t('emergency.title')}
                    </Text>
                    <Text style={styles.cardDate}>{new Date(item.created_at).toLocaleString()}</Text>
                  </View>
                  <Pressable
                    style={({ pressed }) => [
                      styles.clearButton,
                      !canClearEmergencyCall && styles.clearButtonDisabled,
                      isClearing && styles.clearButtonDisabled,
                      pressed && !isClearing && styles.actionButtonPressed,
                    ]}
                    onPress={() => {
                      if (isClearing) {
                        return;
                      }

                      if (!canClearEmergencyCall) {
                        Alert.alert(
                          t('dashboard.clearAction', { defaultValue: 'Clear' }),
                          t('dashboard.clearNotAvailableHint', {
                            defaultValue: 'Only historical emergency calls can be cleared.',
                          })
                        );
                        return;
                      }

                      void handleClearSession(item);
                    }}
                    disabled={isClearing}
                    hitSlop={6}
                    accessibilityRole="button"
                    accessibilityState={{ disabled: isClearing, busy: isClearing }}
                    accessibilityLabel={t('dashboard.clearEmergencyCall', {
                      defaultValue: 'Clear emergency call',
                    })}
                    accessibilityHint={
                      canClearEmergencyCall
                        ? t('dashboard.clearHint', {
                            defaultValue: 'Remove this historical emergency call from the dashboard.',
                          })
                        : t('dashboard.clearNotAvailableHint', {
                            defaultValue: 'Only historical emergency calls can be cleared.',
                          })
                    }
                  >
                    {isClearing ? (
                      <ActivityIndicator size="small" color="#FBCFE8" />
                    ) : (
                      <View style={styles.clearButtonContent}>
                        <FontAwesome5
                          name="trash-alt"
                          size={12}
                          color={canClearEmergencyCall ? '#FBCFE8' : '#94A3B8'}
                        />
                        <Text
                          style={[
                            styles.clearButtonText,
                            !canClearEmergencyCall && styles.clearButtonTextDisabled,
                          ]}
                        >
                          {t('dashboard.clearAction', { defaultValue: 'Clear' })}
                        </Text>
                      </View>
                    )}
                  </Pressable>
                </View>
                <Text style={styles.cardStatus}>{item.status.toUpperCase()}</Text>
              </View>
            );
          }}
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0A0A1A', padding: 16 },
  title: { fontSize: 24, fontWeight: 'bold', color: '#FFF', marginBottom: 16 },
  empty: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  emptyText: { color: '#666', fontSize: 16 },
  card: {
    backgroundColor: '#1A1A2E', borderRadius: 12, padding: 16,
    marginBottom: 12, borderLeftWidth: 4, borderLeftColor: '#FF6600',
  },
  cardHeader: {
    flexDirection: 'row',
    gap: 12,
    alignItems: 'flex-start',
    justifyContent: 'space-between',
  },
  cardCopy: {
    flex: 1,
  },
  cardType: { color: '#FF6600', fontSize: 16, fontWeight: 'bold' },
  cardName: { color: '#FFF', fontSize: 15, fontWeight: '600', marginTop: 4 },
  cardDate: { color: '#666', fontSize: 12, marginTop: 4 },
  cardStatus: { color: '#94A3B8', fontSize: 12, fontWeight: '700', marginTop: 12 },
  clearButton: {
    minWidth: 88,
    minHeight: 44,
    borderRadius: 10,
    paddingHorizontal: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#3F1D2E',
    borderWidth: 1,
    borderColor: '#7F1D4A',
    zIndex: 99,
    elevation: 8,
  },
  clearButtonContent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  clearButtonDisabled: {
    opacity: 0.58,
  },
  actionButtonPressed: {
    opacity: 0.84,
  },
  clearButtonText: {
    color: '#FBCFE8',
    fontSize: 13,
    fontWeight: '700',
  },
  clearButtonTextDisabled: {
    color: '#94A3B8',
  },
});
