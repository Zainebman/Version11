import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';

import {
  getLanguageLocale,
  isRtlLanguage,
  loadSavedLanguage,
  setLanguage as persistLanguageChoice,
} from '@/i18n';
import { speak as speakTranslation } from '@/services/accessibility';
import { useSettingsStore } from '@/stores/settingsStore';

import {
  isSupportedLanguage,
  translate,
  type LanguageCode,
  type TranslationOptions,
} from './translations';

type SpeakOptions = TranslationOptions & {
  lang?: LanguageCode;
};

type LanguageContextValue = {
  currentLang: LanguageCode;
  isRTL: boolean;
  locale: string;
  setLanguage: (language: LanguageCode) => Promise<void>;
  t: (key: string, options?: TranslationOptions) => string;
  speak: (textKey: string, options?: SpeakOptions) => Promise<void>;
};

const LanguageContext = createContext<LanguageContextValue | null>(null);

type LanguageProviderProps = {
  children: ReactNode;
};

export function LanguageProvider({ children }: LanguageProviderProps) {
  const storeLanguage = useSettingsStore((state) => state.settings.language);
  const settingsHydrated = useSettingsStore((state) => state.hasHydrated);
  const updateSettings = useSettingsStore((state) => state.updateSettings);
  const [currentLang, setCurrentLang] = useState<LanguageCode>(
    isSupportedLanguage(storeLanguage) ? storeLanguage : 'fr'
  );
  const didBootstrap = useRef(false);
  const savedLanguageRef = useRef<LanguageCode | null>(null);
  const didApplySavedLanguageAfterHydration = useRef(false);

  const setLanguage = useCallback(
    async (language: LanguageCode) => {
      if (!isSupportedLanguage(language)) {
        return;
      }

      setCurrentLang(language);
      updateSettings({ language });
      await persistLanguageChoice(language);
    },
    [updateSettings]
  );

  useEffect(() => {
    if (didBootstrap.current) {
      return;
    }

    didBootstrap.current = true;
    let isMounted = true;

    const bootstrapLanguage = async () => {
      const savedLanguage = await loadSavedLanguage();

      if (isMounted && savedLanguage) {
        savedLanguageRef.current = savedLanguage;
        setCurrentLang(savedLanguage);
        updateSettings({ language: savedLanguage });
      }
    };

    void bootstrapLanguage();

    return () => {
      isMounted = false;
    };
  }, [updateSettings]);

  useEffect(() => {
    if (!settingsHydrated) {
      return;
    }

    const savedLanguage = savedLanguageRef.current;
    if (savedLanguage && !didApplySavedLanguageAfterHydration.current) {
      didApplySavedLanguageAfterHydration.current = true;
      setCurrentLang(savedLanguage);
      updateSettings({ language: savedLanguage });
      void persistLanguageChoice(savedLanguage);
      return;
    }

    if (isSupportedLanguage(storeLanguage) && storeLanguage !== currentLang) {
      setCurrentLang(storeLanguage);
      void persistLanguageChoice(storeLanguage);
    }
  }, [currentLang, settingsHydrated, storeLanguage, updateSettings]);

  const t = useCallback(
    (key: string, options?: TranslationOptions) => translate(key, currentLang, options),
    [currentLang]
  );

  const speak = useCallback(
    async (textKey: string, options?: SpeakOptions) => {
      const language = options?.lang ?? currentLang;
      await speakTranslation(textKey, language, options);
    },
    [currentLang]
  );

  const value = useMemo<LanguageContextValue>(
    () => ({
      currentLang,
      isRTL: isRtlLanguage(currentLang),
      locale: getLanguageLocale(currentLang),
      setLanguage,
      t,
      speak,
    }),
    [currentLang, setLanguage, speak, t]
  );

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useLanguage(): LanguageContextValue {
  const context = useContext(LanguageContext);

  if (!context) {
    throw new Error('useLanguage must be used inside LanguageProvider');
  }

  return context;
}

export function useTranslation(): Pick<LanguageContextValue, 't'> {
  const { t } = useLanguage();
  return { t };
}
