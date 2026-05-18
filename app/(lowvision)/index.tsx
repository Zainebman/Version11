import { CameraHomeBackdrop } from '@/components/CameraHomeBackdrop';
import { hapticFeedback, speak } from '@/services/accessibility';
import { isVisionApiConfigured } from '@/services/visionApi';
import { useSettingsStore } from '@/stores/settingsStore';
import { FontAwesome5 } from '@expo/vector-icons';
import { router } from 'expo-router';
import React, { useEffect } from 'react';
import { useTranslation } from '@/i18n/LanguageContext';
import { Alert, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

type Feature = {
  icon: string;
  label: string;
  color: string;
  route?: string;
  comingSoon?: boolean;
  needsVisionApi?: boolean;
};

export default function LowVisionHome() {
  const { t } = useTranslation();
  const fullName = useSettingsStore((s) => s.fullName);
  const language = useSettingsStore((s) => s.settings.language);
  const userProfile = useSettingsStore((s) => s.settings.mode);
  const fontScale = useSettingsStore((s) => s.settings.font_scale);

  useEffect(() => {
    void speak(
      `${t('home.greeting', { name: fullName || 'User' })}. ${t('home.voiceReady')} ${t('home.cameraPreviewReady')} ${t('emergency.tripleTap')}`,
      language
    );
  }, [fullName, language, t]);

  const features: Feature[] = [
    {
      icon: 'file-alt',
      label: t('home.readText'),
      color: '#00C853',
      route: '/camera/ocr',
      needsVisionApi: true,
    },
    {
      icon: 'search',
      label: t('home.objectAnalysis'),
      color: '#FF9800',
      route: `/camera/ocr?mode=object_analysis&userProfile=${encodeURIComponent(userProfile)}&language=${encodeURIComponent(language)}`,
      needsVisionApi: true,
    },
    {
      icon: 'calendar-check',
      label: t('home.checkDates'),
      color: '#9C27B0',
      route: `/camera/ocr?mode=expiry_check&language=${encodeURIComponent(language)}`,
      needsVisionApi: true,
    },
    { icon: 'exclamation-triangle', label: t('home.hazardDetection'), color: '#E50914', comingSoon: true },
    { icon: 'route', label: t('home.navigate'), color: '#00BCD4', route: '/navigation/route' },
    { icon: 'phone', label: t('home.callAssistant'), color: '#0066FF', route: '/assist/session?type=help' },
  ];

  return (
    <SafeAreaView style={styles.container}>
      <CameraHomeBackdrop />
      <View pointerEvents="none" style={styles.cameraTint} />
      <ScrollView contentContainerStyle={styles.scroll}>
        <View style={styles.topBar}>
          <View style={styles.topBarSpacer} />
          <TouchableOpacity
            style={styles.settingsIconButton}
            onPress={() => router.push('/settings')}
            accessibilityLabel={t('settings.title')}
            accessibilityRole="button"
          >
            <FontAwesome5 name="cog" size={18} color="#D7E4EA" />
          </TouchableOpacity>
        </View>

        <Text
          style={[styles.greeting, { fontSize: 28 * fontScale }]}
        >
          {t('home.greeting', { name: fullName || '' })}
        </Text>

        {/* Voice button */}
        <TouchableOpacity
          style={styles.voiceButton}
          onPress={() => {
            hapticFeedback('medium');
            router.push('/voice-assistant');
          }}
          accessibilityLabel={t('home.speakToVisioGuard')}
          accessibilityHint={t('voiceAssistant.holdToTalk')}
          accessibilityRole="button"
        >
          <FontAwesome5 name="microphone" size={36} color="#FFF" />
          <Text style={[styles.voiceText, { fontSize: 18 * fontScale }]}>
            {t('home.speakToVisioGuard')}
          </Text>
        </TouchableOpacity>

        {/* Feature grid */}
        <View style={styles.grid}>
          {features.map((f, i) => (
            <TouchableOpacity
              key={i}
              style={[styles.featureCard, { borderColor: f.color }]}
              onPress={() => {
                hapticFeedback(f.comingSoon ? 'light' : 'medium');
                if (f.comingSoon) {
                  Alert.alert(f.label, t('common.comingSoon'));
                  return;
                }
                if (f.needsVisionApi && !isVisionApiConfigured()) {
                  router.push('/settings' as any);
                  return;
                }
                router.push(f.route as any);
              }}
              accessibilityLabel={f.label}
              accessibilityHint={f.comingSoon ? t('common.comingSoon') : undefined}
              accessibilityRole="button"
            >
              <FontAwesome5 name={f.icon} size={28} color={f.color} />
              <Text style={[styles.featureLabel, { fontSize: 14 * fontScale }]}>{f.label}</Text>
            </TouchableOpacity>
          ))}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0A0A1A' },
  cameraTint: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(5, 8, 24, 0.76)',
  },
  scroll: { padding: 20, gap: 20 },
  topBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  topBarSpacer: {
    flex: 1,
  },
  greeting: { fontWeight: 'bold', color: '#FFF' },
  voiceButton: {
    backgroundColor: '#0066FF',
    borderRadius: 20,
    padding: 24,
    alignItems: 'center',
    gap: 12,
    minHeight: 100,
  },
  voiceText: { color: '#FFF', fontWeight: 'bold' },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
    justifyContent: 'space-between',
  },
  featureCard: {
    width: '48%',
    backgroundColor: '#1A1A2E',
    borderWidth: 2,
    borderRadius: 16,
    padding: 20,
    alignItems: 'center',
    gap: 10,
    minHeight: 100,
  },
  featureLabel: { color: '#CCC', fontWeight: '600', textAlign: 'center' },
  settingsIconButton: {
    width: 48,
    height: 48,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: '#233444',
    backgroundColor: '#0F1B26',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
