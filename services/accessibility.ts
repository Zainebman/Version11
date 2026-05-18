import * as Haptics from 'expo-haptics';
import * as Speech from 'expo-speech';
import { Platform } from 'react-native';
import { getLanguageLocale } from '../i18n';
import {
  hasTranslationKey,
  isSupportedLanguage,
  translate,
  type TranslationOptions,
} from '../i18n/translations';
import { useSettingsStore } from '../stores/settingsStore';

export async function speak(
  textKeyOrText: string,
  lang?: string,
  options?: TranslationOptions
): Promise<void> {
  const settings = useSettingsStore.getState().settings;
  if (!settings.tts_enabled) return;

  const language = isSupportedLanguage(lang) ? lang : settings.language;
  const langCode = getLanguageLocale(language);
  const text = hasTranslationKey(textKeyOrText, language)
    ? translate(textKeyOrText, language, options)
    : textKeyOrText;

  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timeout);
      resolve();
    };
    const timeout = setTimeout(finish, Platform.OS === 'web' ? 800 : 10000);

    try {
      Speech.speak(text, {
        language: langCode,
        rate: 0.9,
        onDone: finish,
        onStopped: finish,
        onError: finish,
      });
    } catch {
      finish();
    }
  });
}

export function stopSpeaking(): void {
  Speech.stop();
}

export async function hapticFeedback(type: 'light' | 'medium' | 'heavy' | 'success' | 'warning' | 'error' = 'medium'): Promise<void> {
  const settings = useSettingsStore.getState().settings;
  if (!settings.haptics_enabled) return;

  try {
    switch (type) {
      case 'light':
        await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        break;
      case 'medium':
        await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
        break;
      case 'heavy':
        await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy);
        break;
      case 'success':
        await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        break;
      case 'warning':
        await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
        break;
      case 'error':
        await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
        break;
    }
  } catch {
    // Haptics are best-effort, especially on web.
  }
}

export async function hapticVibrate(pattern: number[] = [0, 100, 100, 100]): Promise<void> {
  const settings = useSettingsStore.getState().settings;
  if (!settings.haptics_enabled) return;

  // Use heavy impact multiple times for pattern
  for (let i = 0; i < 3; i++) {
    await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy);
    await new Promise((r) => setTimeout(r, 100));
  }
}
