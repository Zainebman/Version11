import { hapticFeedback, speak } from '@/services/accessibility';
import { api } from '@/services/apiClient';
import { useSettingsStore } from '@/stores/settingsStore';
import { FontAwesome5 } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';
import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from '@/i18n/LanguageContext';
import { ActivityIndicator, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

/**
 * BF4: Universal identification assistant (Objects + Colors + Scene).
 */
export default function SceneScreen() {
  const { t } = useTranslation();
  const { imageUri } = useLocalSearchParams<{ imageUri?: string }>();
  const language = useSettingsStore((s) => s.settings.language);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<{
    caption: string;
    objects: any[];
    colors: any[];
    warnings: string[];
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const processImage = useCallback(async (uri: string) => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.uploadFile('/ai/scene', uri, 'file', { language });
      if (!data.ok) {
        throw new Error(data.message || t('common.error'));
      }
      setResult({
        caption: data.result.summary_text,
        objects: data.result.objects,
        colors: data.result.colors,
        warnings: [],
      });
      await hapticFeedback('success');
      await speak(data.result.summary_text, language);
    } catch (err: any) {
      setError(err.message || t('common.error'));
      await hapticFeedback('error');
      const retryMsg = language === 'fr' ? 'Réessayez avec une image plus claire' :
        language === 'ar' ? 'حاول مرة أخرى بصورة أوضح' : 'Try again with a clearer image';
      await speak(retryMsg, language);
    } finally {
      setLoading(false);
    }
  }, [language, t]);

  useEffect(() => {
    if (imageUri) {
      processImage(decodeURIComponent(imageUri));
    } else {
      router.replace('/camera/framing?mode=scene');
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
        <Text style={styles.title}>{t('scene.title')}</Text>
        <View style={{ width: 20 }} />
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#FF9800" />
          <Text style={styles.loadingText}>{t('camera.analyzing')}</Text>
        </View>
      ) : error ? (
        <View style={styles.center}>
          <FontAwesome5 name="exclamation-triangle" size={40} color="#E50914" />
          <Text style={styles.errorText}>{error}</Text>
          <TouchableOpacity
            style={styles.retryButton}
            onPress={() => router.replace('/camera/framing?mode=scene')}
            accessibilityLabel={t('common.retry')}
          >
            <Text style={styles.retryText}>{t('common.retry')}</Text>
          </TouchableOpacity>
        </View>
      ) : result ? (
        <ScrollView style={styles.scroll}>
          {/* Caption */}
          <TouchableOpacity
            style={styles.captionCard}
            onPress={() => speak(result.caption, language)}
            accessibilityLabel={result.caption}
          >
            <FontAwesome5 name="volume-up" size={16} color="#FF9800" />
            <Text style={styles.captionText}>{result.caption}</Text>
          </TouchableOpacity>

          {/* Objects */}
          <Text style={styles.sectionTitle}>{t('scene.objects')}</Text>
          {result.objects.length === 0 ? (
            <Text style={styles.emptyText}>{t('scene.noObjects')}</Text>
          ) : (
            result.objects.map((obj, i) => (
              <View key={i} style={styles.objectRow}>
                <View style={styles.objectDot} />
                <Text style={styles.objectName}>{obj.name}</Text>
                <Text style={styles.objectConf}>{Math.round(obj.confidence * 100)}%</Text>
              </View>
            ))
          )}

          {/* Colors */}
          <Text style={styles.sectionTitle}>{t('scene.colors')}</Text>
          <View style={styles.colorsRow}>
            {result.colors.map((color: any, i: number) => (
              <View key={i} style={styles.colorChip}>
                <View style={[styles.colorCircle, { backgroundColor: `rgb(${color.rgb?.join(',') || '128,128,128'})` }]} />
                <Text style={styles.colorName}>{color.name}</Text>
                <Text style={styles.colorPct}>{color.percentage}%</Text>
              </View>
            ))}
          </View>

          <TouchableOpacity
            style={styles.newScanButton}
            onPress={() => router.replace('/camera/framing?mode=scene')}
            accessibilityLabel={t('camera.capture')}
          >
            <FontAwesome5 name="camera" size={16} color="#FFF" />
            <Text style={styles.newScanText}>{t('camera.capture')}</Text>
          </TouchableOpacity>
        </ScrollView>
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
  scroll: { flex: 1 },
  captionCard: {
    flexDirection: 'row', backgroundColor: '#1A1A2E', borderRadius: 12,
    padding: 16, gap: 12, alignItems: 'flex-start', borderWidth: 1, borderColor: '#FF9800',
    marginBottom: 20,
  },
  captionText: { flex: 1, color: '#FFF', fontSize: 16, lineHeight: 24 },
  sectionTitle: { fontSize: 16, fontWeight: '600', color: '#CCC', marginBottom: 10, marginTop: 8 },
  emptyText: { color: '#666', fontSize: 14 },
  objectRow: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: '#1A1A2E',
  },
  objectDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#FF9800' },
  objectName: { flex: 1, color: '#FFF', fontSize: 15 },
  objectConf: { color: '#888', fontSize: 13 },
  colorsRow: { flexDirection: 'row', gap: 12, marginBottom: 20 },
  colorChip: { alignItems: 'center', gap: 4 },
  colorCircle: { width: 32, height: 32, borderRadius: 16, borderWidth: 2, borderColor: '#333' },
  colorName: { color: '#CCC', fontSize: 12 },
  colorPct: { color: '#666', fontSize: 10 },
  newScanButton: {
    flexDirection: 'row', backgroundColor: '#333', borderRadius: 12,
    padding: 14, alignItems: 'center', justifyContent: 'center', gap: 8, marginTop: 20,
  },
  newScanText: { color: '#FFF', fontSize: 16 },
});
