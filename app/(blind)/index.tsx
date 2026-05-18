import { CameraHomeBackdrop } from '@/components/CameraHomeBackdrop';
import { hapticFeedback, speak } from '@/services/accessibility';
import { triggerEmergency } from '@/services/emergencyService';
import { isVisionApiConfigured } from '@/services/visionApi';
import { useSettingsStore } from '@/stores/settingsStore';
import { FontAwesome5 } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useTranslation } from '@/i18n/LanguageContext';
import { useCallback, useEffect } from 'react';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

type HomeAction = {
  key: string;
  icon: 'calendar-check' | 'file-alt' | 'eye' | 'link' | 'microphone' | 'phone';
  label: string;
  hint: string;
  accent: string;
  onPress: () => void | Promise<void>;
};

export default function BlindHomeScreen() {
  const { t } = useTranslation();
  const fullName = useSettingsStore((state) => state.fullName);
  const language = useSettingsStore((state) => state.settings.language);
  const userProfile = useSettingsStore((state) => state.settings.mode);

  const triggerSos = useCallback(async () => {
    try {
      await triggerEmergency({
        triggerSource: 'button',
        navigate: true,
      });
    } catch {
      // The shared emergency service already handles user-facing failures.
    }
  }, []);

  useEffect(() => {
    void speak(
      `${t('home.greeting', { name: fullName || 'User' })}. ${t('home.voiceReady')} ${t('home.cameraPreviewReady')} ${t('emergency.tripleTap')}`,
      language
    );
  }, [fullName, language, t]);

  const actions: HomeAction[] = [
    {
      key: 'voice-assistant',
      icon: 'microphone',
      label: t('home.speakToVisioGuard'),
      hint: t('voiceAssistant.holdToTalk'),
      accent: '#2563EB',
      onPress: async () => {
        await hapticFeedback('medium');
        router.push('/voice-assistant');
      },
    },
    {
      key: 'ocr',
      icon: 'file-alt',
      label: t('home.readText'),
      hint: t('camera.goodFrame'),
      accent: '#0EA5E9',
      onPress: async () => {
        await hapticFeedback('medium');
        router.push(
          (isVisionApiConfigured()
            ? `/camera/ocr?captureOnAnyTap=true&language=${encodeURIComponent(language)}`
            : '/settings') as any
        );
      },
    },
    {
      key: 'vision',
      icon: 'eye',
      label: t('home.objectAnalysis'),
      hint: t('scene.title'),
      accent: '#22C55E',
      onPress: async () => {
        await hapticFeedback('medium');
        router.push(
          (isVisionApiConfigured()
            ? `/camera/ocr?mode=object_analysis&captureOnAnyTap=true&userProfile=${encodeURIComponent(userProfile)}&language=${encodeURIComponent(language)}`
            : '/settings') as any
        );
      },
    },
    {
      key: 'pairing',
      icon: 'link',
      label: t('pairing.title'),
      hint: t('pairing.generateCode'),
      accent: '#F97316',
      onPress: async () => {
        await hapticFeedback('medium');
        router.push('/pairing');
      },
    },
    {
      key: 'expiry',
      icon: 'calendar-check',
      label: t('home.checkDates'),
      hint: t('expiry.title'),
      accent: '#F59E0B',
      onPress: async () => {
        await hapticFeedback('medium');
        router.push(
          (isVisionApiConfigured()
            ? `/camera/ocr?mode=expiry_check&captureOnAnyTap=true&language=${encodeURIComponent(language)}`
            : '/settings') as any
        );
      },
    },
    {
      key: 'call',
      icon: 'phone',
      label: t('home.callAssistant'),
      hint: t('assist.requesting'),
      accent: '#8B5CF6',
      onPress: async () => {
        await hapticFeedback('medium');
        router.push('/assist/session?type=help');
      },
    },
  ];

  return (
    <SafeAreaView style={styles.container}>
      <CameraHomeBackdrop />
      <View pointerEvents="none" style={styles.cameraTint} />
      <ScrollView contentContainerStyle={styles.contentLayer} showsVerticalScrollIndicator={false}>
        <View style={styles.topBar}>
          <View style={styles.topBarSpacer} />
          <TouchableOpacity
            style={styles.settingsIconButton}
            onPress={() => router.push('/settings')}
            accessibilityRole="button"
            accessibilityLabel={t('settings.title')}
          >
            <FontAwesome5 name="cog" size={16} color="#D7E4EA" />
          </TouchableOpacity>
        </View>

        <View
          style={styles.heroCard}
          accessible
          accessibilityRole="text"
          accessibilityLabel={t('home.greeting', { name: fullName || '' })}
        >
          <Text style={styles.greeting}>{t('home.greeting', { name: fullName || '' })}</Text>
          <Text style={styles.heroTitle}>{t('emergency.title')}</Text>
          <Text style={styles.heroCopy}>{t('emergency.tripleTap')}</Text>
          <Text style={styles.voiceReady}>{t('home.voiceReady')}</Text>
          <Text style={styles.voiceReady}>{t('home.cameraPreviewReady')}</Text>
          <TouchableOpacity
            style={styles.sosButton}
            onPress={triggerSos}
            accessibilityRole="button"
            accessibilityLabel={t('emergency.title')}
            accessibilityHint={t('emergency.contactingAssistant')}
          >
            <FontAwesome5 name="exclamation-triangle" size={16} color="#FFFFFF" />
            <Text style={styles.sosButtonText}>{t('emergency.title')}</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.actionsGrid}>
          {actions.map((action) => (
            <TouchableOpacity
              key={action.key}
              style={[styles.actionCard, { borderColor: `${action.accent}55` }]}
              onPress={action.onPress}
              activeOpacity={0.85}
              accessibilityRole="button"
              accessibilityLabel={action.label}
              accessibilityHint={action.hint}
            >
              <View style={[styles.actionIcon, { backgroundColor: `${action.accent}1A` }]}>
                <FontAwesome5 name={action.icon} size={22} color={action.accent} />
              </View>
              <Text style={styles.actionLabel}>{action.label}</Text>
              <Text style={styles.actionHint}>{action.hint}</Text>
            </TouchableOpacity>
          ))}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#071119',
  },
  cameraTint: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(3, 7, 18, 0.74)',
  },
  contentLayer: {
    paddingHorizontal: 18,
    paddingTop: 16,
    paddingBottom: 20,
  },
  topBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
  topBarSpacer: {
    flex: 1,
  },
  heroCard: {
    backgroundColor: 'rgba(15, 27, 38, 0.92)',
    borderRadius: 24,
    padding: 22,
    borderWidth: 1,
    borderColor: '#233444',
    marginBottom: 18,
  },
  greeting: {
    color: '#D7E4EA',
    fontSize: 18,
    fontWeight: '700',
    marginBottom: 12,
  },
  heroTitle: {
    color: '#FFFFFF',
    fontSize: 28,
    fontWeight: '800',
    marginBottom: 10,
  },
  heroCopy: {
    color: '#94A3B8',
    fontSize: 15,
    lineHeight: 22,
    marginBottom: 18,
  },
  voiceReady: {
    color: '#BFDBFE',
    fontSize: 14,
    fontWeight: '700',
    marginBottom: 6,
  },
  sosButton: {
    minHeight: 54,
    borderRadius: 16,
    backgroundColor: '#DC2626',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  sosButtonText: {
    color: '#FFFFFF',
    fontSize: 17,
    fontWeight: '800',
  },
  actionsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: 14,
  },
  actionCard: {
    width: '47%',
    backgroundColor: '#0F1B26',
    borderRadius: 22,
    padding: 18,
    borderWidth: 1,
    minHeight: 170,
  },
  actionIcon: {
    width: 48,
    height: 48,
    borderRadius: 24,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 16,
  },
  actionLabel: {
    color: '#FFFFFF',
    fontSize: 20,
    fontWeight: '800',
    marginBottom: 8,
  },
  actionHint: {
    color: '#94A3B8',
    fontSize: 14,
    lineHeight: 20,
  },
  settingsIconButton: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: '#0B1620',
    borderWidth: 1,
    borderColor: '#233444',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
