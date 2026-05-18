import { useTranslation } from '@/i18n/LanguageContext';
import { useVoiceAssistant } from '@/hooks/useVoiceAssistant';
import { type VoiceAssistantLanguage } from '@/services/voiceAssistant';
import { FontAwesome5 } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useRef } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

const LANGUAGE_OPTIONS: {
  labelKey: string;
  value: VoiceAssistantLanguage;
}[] = [
  { labelKey: 'voiceAssistant.languageArabic', value: 'ar' },
  { labelKey: 'voiceAssistant.languageFrench', value: 'fr' },
  { labelKey: 'voiceAssistant.languageEnglish', value: 'en' },
];

function formatDuration(durationMillis: number): string {
  const totalSeconds = Math.max(0, Math.floor(durationMillis / 1000));
  const minutes = Math.floor(totalSeconds / 60)
    .toString()
    .padStart(2, '0');
  const seconds = (totalSeconds % 60).toString().padStart(2, '0');
  return `${minutes}:${seconds}`;
}

export default function VoiceAssistantScreen() {
  const { t } = useTranslation();
  const scrollRef = useRef<ScrollView | null>(null);
  const {
    activeLanguage,
    clearConversation,
    conversation,
    isLoading,
    isPlaying,
    isRecording,
    processingMs,
    recorderDurationMillis,
    setActiveLanguage,
    startRecording,
    statusMessage,
    stopPlayback,
    stopRecording,
  } = useVoiceAssistant();

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.backgroundOrbTop} />
      <View style={styles.backgroundOrbBottom} />

      <ScrollView
        ref={scrollRef}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: true })}
      >
        <View style={styles.topBar}>
          <TouchableOpacity
            style={styles.iconButton}
            onPress={() => router.back()}
            accessibilityRole="button"
            accessibilityLabel={t('common.back')}
          >
            <FontAwesome5 name="arrow-left" size={18} color="#FFFFFF" />
          </TouchableOpacity>

          <Text style={styles.title}>{t('voiceAssistant.title')}</Text>

          <TouchableOpacity
            style={styles.iconButton}
            onPress={() => void clearConversation()}
            accessibilityRole="button"
            accessibilityLabel={t('voiceAssistant.clearConversation')}
          >
            <FontAwesome5 name="trash-alt" size={16} color="#FFFFFF" />
          </TouchableOpacity>
        </View>

        <View style={styles.heroCard}>
          <Text style={styles.heroTitle}>{t('voiceAssistant.title')}</Text>
          <Text style={styles.heroCopy}>{t('voiceAssistant.subtitle')}</Text>

          <View style={styles.statusRow}>
            <View
              style={[
                styles.statusBadge,
                isRecording
                  ? styles.statusBadgeRecording
                  : isPlaying
                    ? styles.statusBadgeSpeaking
                    : isLoading
                      ? styles.statusBadgeThinking
                      : styles.statusBadgeIdle,
              ]}
            >
              {(isLoading || isPlaying) && !isRecording ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <View style={styles.statusDot} />
              )}
              <Text style={styles.statusBadgeText}>{statusMessage}</Text>
            </View>

            <Text style={styles.metaText}>{formatDuration(recorderDurationMillis)}</Text>
          </View>

          {processingMs ? (
            <Text style={styles.processingMeta}>
              {Math.round(processingMs / 10) / 100}s
            </Text>
          ) : null}
        </View>

        <View style={styles.languageCard}>
          <Text style={styles.sectionLabel}>{t('voiceAssistant.languageLabel')}</Text>
          <View style={styles.languagePills}>
            {LANGUAGE_OPTIONS.map((option) => {
              const selected = option.value === activeLanguage;
              return (
                <TouchableOpacity
                  key={option.value}
                  style={[styles.languagePill, selected && styles.languagePillActive]}
                  onPress={() => setActiveLanguage(option.value)}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  accessibilityLabel={t(option.labelKey)}
                >
                  <Text
                    style={[
                      styles.languagePillText,
                      selected && styles.languagePillTextActive,
                    ]}
                  >
                    {t(option.labelKey)}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>

        <View style={styles.chatCard}>
          {conversation.length === 0 ? (
            <View style={styles.emptyState}>
              <Text style={styles.emptyTitle}>{t('voiceAssistant.conversationEmptyTitle')}</Text>
              <Text style={styles.emptyBody}>{t('voiceAssistant.conversationEmptyBody')}</Text>
            </View>
          ) : (
            conversation.map((message) => {
              const isUser = message.role === 'user';
              return (
                <View
                  key={message.id}
                  style={[
                    styles.messageRow,
                    isUser ? styles.messageRowUser : styles.messageRowAssistant,
                  ]}
                >
                  <View
                    style={[
                      styles.messageBubble,
                      isUser ? styles.userBubble : styles.assistantBubble,
                    ]}
                  >
                    <Text style={styles.messageLabel}>
                      {isUser ? t('voiceAssistant.youLabel') : t('voiceAssistant.assistantLabel')}
                    </Text>
                    <Text style={styles.messageText}>{message.text}</Text>
                  </View>
                </View>
              );
            })
          )}
        </View>
      </ScrollView>

      <View style={styles.controlsCard}>
        <Pressable
          style={[
            styles.recordButton,
            isRecording && styles.recordButtonActive,
            isLoading && styles.recordButtonDisabled,
          ]}
          onPressIn={() => void startRecording()}
          onPressOut={() => void stopRecording()}
          disabled={isLoading}
          accessibilityRole="button"
          accessibilityLabel={t('voiceAssistant.holdToTalk')}
          accessibilityHint={t('voiceAssistant.releaseToSend')}
        >
          <FontAwesome5
            name={isRecording ? 'microphone-alt' : 'microphone'}
            size={32}
            color="#FFFFFF"
          />
          <Text style={styles.recordButtonText}>
            {isRecording ? t('voiceAssistant.releaseToSend') : t('voiceAssistant.holdToTalk')}
          </Text>
        </Pressable>

        <TouchableOpacity
          style={[styles.stopButton, !isPlaying && styles.stopButtonDisabled]}
          onPress={() => void stopPlayback()}
          disabled={!isPlaying}
          accessibilityRole="button"
          accessibilityLabel={t('voiceAssistant.stopSpeaking')}
        >
          <FontAwesome5 name="stop" size={14} color="#FFFFFF" />
          <Text style={styles.stopButtonText}>{t('voiceAssistant.stopSpeaking')}</Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#071119',
  },
  backgroundOrbTop: {
    position: 'absolute',
    top: -90,
    right: -70,
    width: 220,
    height: 220,
    borderRadius: 110,
    backgroundColor: 'rgba(56, 189, 248, 0.12)',
  },
  backgroundOrbBottom: {
    position: 'absolute',
    bottom: 120,
    left: -90,
    width: 240,
    height: 240,
    borderRadius: 120,
    backgroundColor: 'rgba(14, 165, 233, 0.08)',
  },
  content: {
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: 180,
    gap: 18,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  iconButton: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: '#0F1B26',
    borderWidth: 1,
    borderColor: '#22313D',
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    flex: 1,
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '800',
    textAlign: 'center',
  },
  heroCard: {
    backgroundColor: '#0E1822',
    borderRadius: 26,
    borderWidth: 1,
    borderColor: '#1E3342',
    padding: 22,
    gap: 14,
  },
  heroTitle: {
    color: '#FFFFFF',
    fontSize: 26,
    fontWeight: '800',
  },
  heroCopy: {
    color: '#B6C7D3',
    fontSize: 15,
    lineHeight: 22,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    flexWrap: 'wrap',
  },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  statusBadgeIdle: {
    backgroundColor: '#122535',
  },
  statusBadgeRecording: {
    backgroundColor: '#42161A',
  },
  statusBadgeThinking: {
    backgroundColor: '#402A10',
  },
  statusBadgeSpeaking: {
    backgroundColor: '#143122',
  },
  statusDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: '#7DD3FC',
  },
  statusBadgeText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  metaText: {
    color: '#9BB2C1',
    fontSize: 14,
    fontWeight: '700',
  },
  processingMeta: {
    alignSelf: 'flex-start',
    color: '#7DD3FC',
    fontSize: 13,
    fontWeight: '700',
  },
  languageCard: {
    backgroundColor: '#0E1822',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#1E3342',
    padding: 18,
    gap: 12,
  },
  sectionLabel: {
    color: '#D7E4EA',
    fontSize: 13,
    fontWeight: '800',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
  },
  languagePills: {
    flexDirection: 'row',
    gap: 10,
    flexWrap: 'wrap',
  },
  languagePill: {
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: '#122535',
    borderWidth: 1,
    borderColor: '#1F384B',
  },
  languagePillActive: {
    backgroundColor: '#0C6DFD',
    borderColor: '#60A5FA',
  },
  languagePillText: {
    color: '#D7E4EA',
    fontSize: 14,
    fontWeight: '700',
  },
  languagePillTextActive: {
    color: '#FFFFFF',
  },
  chatCard: {
    backgroundColor: '#09131B',
    borderRadius: 24,
    borderWidth: 1,
    borderColor: '#182B39',
    padding: 16,
    gap: 12,
    minHeight: 300,
  },
  emptyState: {
    flex: 1,
    minHeight: 240,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingHorizontal: 18,
  },
  emptyTitle: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '800',
    textAlign: 'center',
  },
  emptyBody: {
    color: '#9BB2C1',
    fontSize: 15,
    lineHeight: 22,
    textAlign: 'center',
  },
  messageRow: {
    width: '100%',
    marginBottom: 10,
  },
  messageRowUser: {
    alignItems: 'flex-end',
  },
  messageRowAssistant: {
    alignItems: 'flex-start',
  },
  messageBubble: {
    maxWidth: '88%',
    borderRadius: 22,
    paddingHorizontal: 16,
    paddingVertical: 14,
    gap: 8,
  },
  userBubble: {
    backgroundColor: '#0C6DFD',
    borderTopRightRadius: 8,
  },
  assistantBubble: {
    backgroundColor: '#11212D',
    borderWidth: 1,
    borderColor: '#1F384B',
    borderTopLeftRadius: 8,
  },
  messageLabel: {
    color: '#CFE7FF',
    fontSize: 12,
    fontWeight: '800',
    textTransform: 'uppercase',
    letterSpacing: 0.6,
  },
  messageText: {
    color: '#FFFFFF',
    fontSize: 16,
    lineHeight: 24,
  },
  controlsCard: {
    position: 'absolute',
    left: 16,
    right: 16,
    bottom: 16,
    backgroundColor: '#0D1821',
    borderRadius: 28,
    borderWidth: 1,
    borderColor: '#1D3140',
    padding: 16,
    gap: 12,
  },
  recordButton: {
    minHeight: 92,
    borderRadius: 22,
    backgroundColor: '#0C6DFD',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    borderWidth: 2,
    borderColor: '#60A5FA',
  },
  recordButtonActive: {
    backgroundColor: '#DC2626',
    borderColor: '#FCA5A5',
  },
  recordButtonDisabled: {
    opacity: 0.7,
  },
  recordButtonText: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '800',
  },
  stopButton: {
    minHeight: 48,
    borderRadius: 16,
    backgroundColor: '#172833',
    borderWidth: 1,
    borderColor: '#274153',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  stopButtonDisabled: {
    opacity: 0.45,
  },
  stopButtonText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
});
