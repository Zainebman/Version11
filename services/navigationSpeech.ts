import { getLanguageLocale } from '@/i18n';
import { isSupportedLanguage } from '@/i18n/translations';
import { useSettingsStore } from '@/stores/settingsStore';
import * as Speech from 'expo-speech';

type SpeakNavigationOptions = {
  interrupt?: boolean;
  pitch?: number;
  rate?: number;
};

export async function speakNavigationCue(
  text: string,
  languageHint?: string,
  options: SpeakNavigationOptions = {}
): Promise<boolean> {
  const settings = useSettingsStore.getState().settings;
  if (!settings.tts_enabled || !text.trim()) {
    return false;
  }

  const language = isSupportedLanguage(languageHint) ? languageHint : settings.language;

  try {
    if (options.interrupt) {
      await Speech.stop().catch(() => undefined);
    } else {
      const currentlySpeaking = await Speech.isSpeakingAsync().catch(() => false);
      if (currentlySpeaking) {
        return false;
      }
    }

    Speech.speak(text, {
      language: getLanguageLocale(language),
      pitch: options.pitch ?? 1,
      rate: options.rate ?? 0.95,
    });
    return true;
  } catch {
    return false;
  }
}

export async function stopNavigationCue(): Promise<void> {
  try {
    await Speech.stop();
  } catch {
    // Navigation speech is best-effort.
  }
}
