import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

export type AppMode = 'blind' | 'low_vision' | 'assistant';
export type AppLanguage = 'fr' | 'en' | 'ar';

export interface UserSettings {
  language: AppLanguage;
  mode: AppMode;
  private_mode: boolean;
  tts_enabled: boolean;
  haptics_enabled: boolean;
  high_contrast: boolean;
  font_scale: number;
  sos_enabled: boolean;
  sos_share_location: boolean;
  sos_notify_contacts: boolean;
  sos_notify_assistant: boolean;
  emergency_message?: string | null;
}

interface SettingsState {
  hasHydrated: boolean;
  setHasHydrated: (value: boolean) => void;

  preferredAuthScreen: 'register' | 'login';
  setPreferredAuthScreen: (value: 'register' | 'login') => void;

  registrationDraft: {
    language: AppLanguage | null;
    mode: AppMode | null;
  };
  setRegistrationDraftLanguage: (language: AppLanguage | null) => void;
  setRegistrationDraftMode: (mode: AppMode | null) => void;
  clearRegistrationDraft: () => void;

  pairingOnboardingComplete: boolean;
  setPairingOnboardingComplete: (value: boolean) => void;

  permissionsOnboardingComplete: boolean;
  setPermissionsOnboardingComplete: (value: boolean) => void;

  settings: UserSettings;
  updateSettings: (partial: Partial<UserSettings>) => void;

  userId: string | null;
  fullName: string | null;
  email: string | null;
  setProfile: (id: string, name: string, email: string) => void;
  clearProfile: () => void;
}

const defaultSettings: UserSettings = {
  language: 'fr',
  mode: 'blind',
  private_mode: false,
  tts_enabled: true,
  haptics_enabled: true,
  high_contrast: false,
  font_scale: 1.0,
  sos_enabled: true,
  sos_share_location: true,
  sos_notify_contacts: true,
  sos_notify_assistant: true,
  emergency_message: null,
};

function shallowEqualObject<T extends object>(current: T, next: T): boolean {
  if (Object.is(current, next)) {
    return true;
  }

  const currentKeys = Object.keys(current) as Array<keyof T>;
  const nextKeys = Object.keys(next) as Array<keyof T>;
  if (currentKeys.length !== nextKeys.length) {
    return false;
  }

  for (const key of currentKeys) {
    if (!Object.prototype.hasOwnProperty.call(next, key) || !Object.is(current[key], next[key])) {
      return false;
    }
  }

  return true;
}

export const useSettingsStore = create<SettingsState>()(
  persist(
    (set) => ({
      hasHydrated: false,
      setHasHydrated: (value) =>
        set((state) => (state.hasHydrated === value ? state : { hasHydrated: value })),

      preferredAuthScreen: 'register',
      setPreferredAuthScreen: (value) =>
        set((state) => (state.preferredAuthScreen === value ? state : { preferredAuthScreen: value })),

      registrationDraft: {
        language: null,
        mode: null,
      },
      setRegistrationDraftLanguage: (language) =>
        set((state) =>
          state.registrationDraft.language === language
            ? state
            : {
                registrationDraft: {
                  ...state.registrationDraft,
                  language,
                },
              }
        ),
      setRegistrationDraftMode: (mode) =>
        set((state) =>
          state.registrationDraft.mode === mode
            ? state
            : {
                registrationDraft: {
                  ...state.registrationDraft,
                  mode,
                },
              }
        ),
      clearRegistrationDraft: () =>
        set((state) =>
          state.registrationDraft.language === null && state.registrationDraft.mode === null
            ? state
            : {
                registrationDraft: {
                  language: null,
                  mode: null,
                },
              }
        ),

      pairingOnboardingComplete: false,
      setPairingOnboardingComplete: (value) =>
        set((state) =>
          state.pairingOnboardingComplete === value ? state : { pairingOnboardingComplete: value }
        ),

      permissionsOnboardingComplete: false,
      setPermissionsOnboardingComplete: (value) =>
        set((state) =>
          state.permissionsOnboardingComplete === value
            ? state
            : { permissionsOnboardingComplete: value }
        ),

      settings: defaultSettings,
      updateSettings: (partial) =>
        set((state) => {
          const nextSettings = { ...state.settings, ...partial };
          return shallowEqualObject(state.settings, nextSettings)
            ? state
            : { settings: nextSettings };
        }),

      userId: null,
      fullName: null,
      email: null,
      setProfile: (id, name, email) =>
        set((state) =>
          state.userId === id && state.fullName === name && state.email === email
            ? state
            : { userId: id, fullName: name, email }
        ),
      clearProfile: () =>
        set((state) =>
          state.userId === null && state.fullName === null && state.email === null
            ? state
            : { userId: null, fullName: null, email: null }
        ),
    }),
    {
      name: 'visioguard-settings',
      storage: createJSONStorage(() => AsyncStorage),
      partialize: (state) => ({
        preferredAuthScreen: state.preferredAuthScreen,
        registrationDraft: state.registrationDraft,
        pairingOnboardingComplete: state.pairingOnboardingComplete,
        permissionsOnboardingComplete: state.permissionsOnboardingComplete,
        settings: state.settings,
        userId: state.userId,
        fullName: state.fullName,
        email: state.email,
      }),
      onRehydrateStorage: () => (state) => {
        state?.setHasHydrated(true);
      },
    }
  )
);
