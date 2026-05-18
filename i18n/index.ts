import AsyncStorage from '@react-native-async-storage/async-storage';
import { I18nManager } from 'react-native';

import {
  isSupportedLanguage,
  languageLocales,
  translate,
  type LanguageCode,
  type TranslationOptions,
} from './translations';

export const LANGUAGE_KEY = 'visionassist.language';
const LEGACY_LANGUAGE_KEY = 'visioguard_language';

export const RTL_LANGUAGES = new Set<LanguageCode>(['ar']);

type RtlManager = typeof I18nManager & {
  swapLeftAndRightInRTL?: (value: boolean) => void;
};

let activeLanguage: LanguageCode = 'fr';

export function getActiveLanguage(): LanguageCode {
  return activeLanguage;
}

export function getLanguageLocale(language: LanguageCode): string {
  return languageLocales[language] ?? languageLocales.en;
}

export function isRtlLanguage(lang: string | null | undefined): boolean {
  return isSupportedLanguage(lang) && RTL_LANGUAGES.has(lang);
}

function applyRtl(language: LanguageCode): void {
  const shouldUseRtl = isRtlLanguage(language);
  I18nManager.allowRTL(true);
  (I18nManager as RtlManager).swapLeftAndRightInRTL?.(true);
  if (I18nManager.isRTL !== shouldUseRtl) {
    I18nManager.forceRTL(shouldUseRtl);
  }
}

export async function setLanguage(lang: LanguageCode): Promise<void> {
  if (!isSupportedLanguage(lang)) {
    return;
  }

  activeLanguage = lang;
  applyRtl(lang);
  await AsyncStorage.multiSet([
    [LANGUAGE_KEY, lang],
    [LEGACY_LANGUAGE_KEY, lang],
  ]);
}

export async function loadSavedLanguage(): Promise<LanguageCode | null> {
  const [saved, legacySaved] = await Promise.all([
    AsyncStorage.getItem(LANGUAGE_KEY),
    AsyncStorage.getItem(LEGACY_LANGUAGE_KEY),
  ]);
  const language = isSupportedLanguage(saved)
    ? saved
    : isSupportedLanguage(legacySaved)
      ? legacySaved
      : null;

  if (language) {
    await setLanguage(language);
  }

  return language;
}

export function t(key: string, options?: TranslationOptions): string {
  return translate(key, options?.lng ?? activeLanguage, options);
}

const i18n = {
  get language() {
    return activeLanguage;
  },
  t,
  changeLanguage: setLanguage,
};

export default i18n;
export { translate };
export type { LanguageCode, TranslationOptions };
