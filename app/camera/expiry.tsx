import { hapticFeedback, hapticVibrate, speak } from '@/services/accessibility';
import { api } from '@/services/apiClient';
import { useSettingsStore } from '@/stores/settingsStore';
import { FontAwesome5 } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';
import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from '@/i18n/LanguageContext';
import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

/**
 * BF5: Food safety — expiry date detection.
 * Vibration alert if product is expired.
 */
export default function ExpiryScreen() {
  const { t } = useTranslation();
  const { imageUri } = useLocalSearchParams<{ imageUri?: string }>();
  const language = useSettingsStore((s) => s.settings.language);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<{
    all_dates: string[];
    expiry_date_iso: string | null;
    is_expired: boolean | null;
    days_remaining: number | null;
    confidence: number;
    retry_hint: string | null;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const processImage = useCallback(async (uri: string) => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.uploadFile('/ai/expiry', uri, 'file', { language });
      if (!data.ok) {
        throw new Error(data.message || t('common.error'));
      }
      const r = data.result;
      setResult({
        all_dates: r.all_dates || [],
        expiry_date_iso: r.expiry_date_iso,
        is_expired: r.is_expired,
        days_remaining: r.days_remaining,
        confidence: data.confidence,
        retry_hint: r.retry_hint,
      });

      if (r.is_expired === true) {
        await hapticVibrate();
        await hapticFeedback('error');
        await speak(t('expiry.expired'), language);
      } else if (r.expiry_date_iso) {
        await hapticFeedback('success');
        const daysMsg = r.days_remaining != null
          ? ` ${r.days_remaining} ${language === 'fr' ? 'jours restants' :
            language === 'ar' ? 'أيام متبقية' : 'days remaining'}.`
          : '';
        await speak(t('expiry.bestGuess', { date: r.expiry_date_iso }) + '. ' + t('expiry.valid') + daysMsg, language);
      } else if (r.retry_hint) {
        await hapticFeedback('warning');
        await speak(r.retry_hint, language);
      } else {
        await speak(t('expiry.noDate'), language);
      }
    } catch (err: any) {
      setError(err.message || t('common.error'));
      await hapticFeedback('error');
    } finally {
      setLoading(false);
    }
  }, [language, t]);

  useEffect(() => {
    if (imageUri) {
      processImage(decodeURIComponent(imageUri));
    } else {
      router.replace('/camera/framing?mode=expiry');
    }
  }, [imageUri, processImage]);

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => router.back()}
          accessibilityLabel={t('common.back')}
        >
          <FontAwesome5 name="arrow-left" size={20} color="#FFF" />
        </TouchableOpacity>
        <Text style={styles.title}>{t('expiry.title')}</Text>
        <View style={{ width: 20 }} />
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#9C27B0" />
          <Text style={styles.loadingText}>{t('camera.analyzing')}</Text>
        </View>
      ) : error ? (
        <View style={styles.center}>
          <FontAwesome5 name="exclamation-triangle" size={40} color="#E50914" />
          <Text style={styles.errorText}>{error}</Text>
          <TouchableOpacity
            style={styles.retryButton}
            onPress={() => router.replace('/camera/framing?mode=expiry')}
            accessibilityLabel={t('common.retry')}
          >
            <Text style={styles.retryText}>{t('common.retry')}</Text>
          </TouchableOpacity>
        </View>
      ) : result ? (
        <View style={styles.resultContainer}>
          {/* Main status */}
          <View style={[
            styles.statusCard,
            result.is_expired === true ? styles.expiredCard :
            result.is_expired === false ? styles.validCard : styles.unknownCard,
          ]}>
            <FontAwesome5
              name={result.is_expired === true ? 'times-circle' : result.is_expired === false ? 'check-circle' : 'question-circle'}
              size={64}
              color={result.is_expired === true ? '#E50914' : result.is_expired === false ? '#00C853' : '#FF9800'}
            />
            <Text style={[
              styles.statusText,
              { color: result.is_expired === true ? '#E50914' : result.is_expired === false ? '#00C853' : '#FF9800' },
            ]}>
              {result.is_expired === true ? t('expiry.expired') :
               result.is_expired === false ? t('expiry.valid') :
               t('expiry.noDate')}
            </Text>
          </View>

          {/* Best guess */}
          {result.expiry_date_iso && (
            <View style={styles.dateCard}>
              <FontAwesome5 name="calendar" size={20} color="#9C27B0" />
              <Text style={styles.dateText}>
                {t('expiry.bestGuess', { date: result.expiry_date_iso })}
              </Text>
            </View>
          )}

          {/* Days remaining */}
          {result.days_remaining != null && !result.is_expired && (
            <View style={styles.dateCard}>
              <FontAwesome5 name="clock" size={20} color="#00C853" />
              <Text style={styles.dateText}>
                {result.days_remaining} {language === 'fr' ? 'jours restants' :
                  language === 'ar' ? 'أيام متبقية' : 'days remaining'}
              </Text>
            </View>
          )}

          {/* Retry hint */}
          {result.retry_hint && (
            <View style={[styles.dateCard, { borderColor: '#FF9800', borderWidth: 1 }]}>
              <FontAwesome5 name="info-circle" size={20} color="#FF9800" />
              <Text style={[styles.dateText, { color: '#FF9800' }]}>{result.retry_hint}</Text>
            </View>
          )}

          {/* All detected dates */}
          {result.all_dates.length > 1 && (
            <View style={styles.allDates}>
              {result.all_dates.map((d, i) => (
                <Text key={i} style={styles.dateItem}>- {d}</Text>
              ))}
            </View>
          )}

          <TouchableOpacity
            style={styles.newScanButton}
            onPress={() => router.replace('/camera/framing?mode=expiry')}
            accessibilityLabel={t('camera.capture')}
          >
            <FontAwesome5 name="camera" size={16} color="#FFF" />
            <Text style={styles.newScanText}>{t('camera.capture')}</Text>
          </TouchableOpacity>
        </View>
      ) : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0A0A1A', padding: 16 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 },
  title: { fontSize: 20, fontWeight: 'bold', color: '#FFF' },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: 16 },
  loadingText: { color: '#CCC', fontSize: 16 },
  errorText: { color: '#E50914', fontSize: 16 },
  retryButton: { backgroundColor: '#0066FF', borderRadius: 12, paddingHorizontal: 24, paddingVertical: 12 },
  retryText: { color: '#FFF', fontWeight: 'bold' },
  resultContainer: { flex: 1, justifyContent: 'center', gap: 20 },
  statusCard: {
    borderRadius: 20, padding: 32, alignItems: 'center', gap: 16, borderWidth: 2,
  },
  expiredCard: { backgroundColor: '#1A0505', borderColor: '#E50914' },
  validCard: { backgroundColor: '#051A0A', borderColor: '#00C853' },
  unknownCard: { backgroundColor: '#1A1A0A', borderColor: '#FF9800' },
  statusText: { fontSize: 28, fontWeight: 'bold' },
  dateCard: {
    flexDirection: 'row', backgroundColor: '#1A1A2E', borderRadius: 12,
    padding: 16, gap: 12, alignItems: 'center',
  },
  dateText: { color: '#FFF', fontSize: 16, flex: 1 },
  allDates: { backgroundColor: '#1A1A2E', borderRadius: 12, padding: 16 },
  dateItem: { color: '#CCC', fontSize: 14, marginBottom: 4 },
  newScanButton: {
    flexDirection: 'row', backgroundColor: '#333', borderRadius: 12,
    padding: 14, alignItems: 'center', justifyContent: 'center', gap: 8,
  },
  newScanText: { color: '#FFF', fontSize: 16 },
});
