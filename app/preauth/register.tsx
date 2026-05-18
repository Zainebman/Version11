import { AccessibleActionButton } from '@/components/preauth/AccessibleActionButton';
import { PreAuthScaffold } from '@/components/preauth/PreAuthScaffold';
import { getPreAuthModeTheme } from '@/components/preauth/modeTheme';
import { useLanguage } from '@/i18n/LanguageContext';
import { hapticFeedback } from '@/services/accessibility';
import { api } from '@/services/apiClient';
import {
  getNextPreRegistrationRoute,
} from '@/services/preRegistrationPreferences';
import { useAuthStore } from '@/stores/authStore';
import { useSettingsStore } from '@/stores/settingsStore';
import type { UserProfileResponse } from '@/types/auth';
import { finalizeAuthenticatedProfile, resetClientSession } from '@/utils/authSession';
import { preparePostRegistrationRoute } from '@/utils/postLoginFlow';
import { router } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';

export default function PreAuthRegisterScreen() {
  const { t, speak } = useLanguage();
  const register = useAuthStore((state) => state.register);
  const settings = useSettingsStore((state) => state.settings);
  const registrationDraft = useSettingsStore((state) => state.registrationDraft);
  const setPreferredAuthScreen = useSettingsStore((state) => state.setPreferredAuthScreen);

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const selectedLanguage = registrationDraft.language ?? settings.language;
  const selectedMode = registrationDraft.mode ?? settings.mode;
  const theme = useMemo(() => getPreAuthModeTheme(selectedMode), [selectedMode]);
  const selectedModeName = String(t(`preauth.auth.modeNames.${selectedMode}`));
  const selectedLanguageName = String(t(`languageNames.${selectedLanguage}`));

  useEffect(() => {
    const timer = setTimeout(() => {
      void speak('preauth.auth.registerVoiceIntro', { lang: selectedLanguage });
    }, 250);

    return () => clearTimeout(timer);
  }, [selectedLanguage, speak]);

  useEffect(() => {
    if (!registrationDraft.language || !registrationDraft.mode) {
      router.replace(getNextPreRegistrationRoute(registrationDraft) as any);
    }
  }, [registrationDraft]);

  const submit = async () => {
    if (!registrationDraft.language || !registrationDraft.mode) {
      router.replace(getNextPreRegistrationRoute(registrationDraft) as any);
      return;
    }

    if (!fullName.trim() || !email.trim() || !password || !confirmPassword) {
      const title = String(t('preauth.auth.alerts.missingTitle'));
      const message = String(t('preauth.auth.alerts.missingRegister'));
      Alert.alert(title, message);
      await speak(message, { lang: selectedLanguage });
      return;
    }

    if (password !== confirmPassword) {
      const title = String(t('preauth.auth.alerts.passwordMismatchTitle'));
      const message = String(t('preauth.auth.alerts.passwordMismatch'));
      Alert.alert(title, message);
      await speak(message, { lang: selectedLanguage });
      return;
    }

    setLoading(true);
    try {
      await register(
        email.trim().toLowerCase(),
        password,
        fullName.trim(),
        registrationDraft.language,
        registrationDraft.mode
      );

      await speak('Verifying profile... loading your interface.', { lang: selectedLanguage });
      const user = await api.get<UserProfileResponse>('/users/me');
      const { accountMode, profileLanguage } = await finalizeAuthenticatedProfile(
        user,
        registrationDraft.mode
      );
      await hapticFeedback('success');
      await speak('preauth.auth.welcome', {
        lang: profileLanguage,
        name: user.full_name,
      });

      const nextRoute = await preparePostRegistrationRoute(user, accountMode);
      router.replace(nextRoute as any);
    } catch (error: any) {
      resetClientSession();
      const message = error?.message || String(t('preauth.auth.alerts.unableCreate'));
      await hapticFeedback('error');
      await speak(message, { lang: selectedLanguage });
      Alert.alert(String(t('preauth.auth.alerts.signUpFailed')), message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={{ flex: 1 }}
    >
      <PreAuthScaffold
        title={String(t('preauth.auth.registerTitle', { mode: selectedModeName }))}
        subtitle={String(
          t('preauth.auth.registerSubtitle', {
            language: selectedLanguage.toUpperCase(),
            mode: selectedModeName,
          })
        )}
        theme={theme}
        progress={{
          currentStep: 3,
          totalSteps: 3,
          label: String(t('preauth.common.stepLabel', { step: 3, total: 3 })),
          hint: String(t('preauth.common.stepHint')),
        }}
        titleAccessibilityHint={String(t('preauth.common.titleHint'))}
        subtitleAccessibilityHint={String(t('preauth.common.subtitleHint'))}
        onBack={() => router.replace('/preauth/mode' as any)}
        backAccessibilityLabel={String(t('common.back'))}
        backAccessibilityHint={String(t('accessibility.doubleTapGoBack'))}
      >
        <View
          style={[
            styles.selectionSummary,
            {
              backgroundColor: theme.panel,
              borderColor: theme.border,
            },
          ]}
          accessible
          accessibilityRole="text"
          accessibilityLabel={String(
            t('preauth.auth.registerSelectionSummary', {
              language: selectedLanguageName,
              mode: selectedModeName,
            })
          )}
        >
          <Text style={[styles.selectionLabel, { color: theme.mutedText }]}>
            {String(t('preauth.auth.selectedLanguage'))}
          </Text>
          <Text style={[styles.selectionValue, { color: theme.text }]}>
            {selectedLanguageName}
          </Text>
          <Text style={[styles.selectionLabel, { color: theme.mutedText }]}>
            {String(t('preauth.auth.selectedMode'))}
          </Text>
          <Text style={[styles.selectionValue, { color: theme.text }]}>
            {selectedModeName}
          </Text>
        </View>

        <View style={styles.form}>
          <Text
            style={[styles.label, { color: theme.mutedText, fontSize: theme.labelTextSize }]}
            accessibilityRole="text"
            accessibilityLabel={String(t('preauth.auth.labels.fullName'))}
            accessibilityHint={String(t('preauth.auth.hints.fullNameLabel'))}
          >
            {String(t('preauth.auth.labels.fullName'))}
          </Text>
          <TextInput
            style={[
              styles.input,
              {
                backgroundColor: theme.inputBackground,
                borderColor: theme.border,
                color: theme.text,
                fontSize: theme.inputTextSize,
              },
            ]}
            value={fullName}
            onChangeText={setFullName}
            placeholder={String(t('preauth.auth.placeholders.fullName'))}
            placeholderTextColor={theme.mutedText}
            accessibilityRole="text"
            accessibilityLabel={String(t('preauth.auth.labels.fullName'))}
            accessibilityHint={String(t('preauth.auth.hints.fullNameInput'))}
          />

          <Text
            style={[styles.label, { color: theme.mutedText, fontSize: theme.labelTextSize }]}
            accessibilityRole="text"
            accessibilityLabel={String(t('preauth.auth.labels.email'))}
            accessibilityHint={String(t('preauth.auth.hints.emailLabel'))}
          >
            {String(t('preauth.auth.labels.email'))}
          </Text>
          <TextInput
            style={[
              styles.input,
              {
                backgroundColor: theme.inputBackground,
                borderColor: theme.border,
                color: theme.text,
                fontSize: theme.inputTextSize,
              },
            ]}
            value={email}
            onChangeText={setEmail}
            placeholder={String(t('preauth.auth.placeholders.email'))}
            placeholderTextColor={theme.mutedText}
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            accessibilityRole="text"
            accessibilityLabel={String(t('preauth.auth.labels.email'))}
            accessibilityHint={String(t('preauth.auth.hints.emailInput'))}
          />

          <Text
            style={[styles.label, { color: theme.mutedText, fontSize: theme.labelTextSize }]}
            accessibilityRole="text"
            accessibilityLabel={String(t('preauth.auth.labels.password'))}
            accessibilityHint={String(t('preauth.auth.hints.passwordLabel'))}
          >
            {String(t('preauth.auth.labels.password'))}
          </Text>
          <TextInput
            style={[
              styles.input,
              {
                backgroundColor: theme.inputBackground,
                borderColor: theme.border,
                color: theme.text,
                fontSize: theme.inputTextSize,
              },
            ]}
            value={password}
            onChangeText={setPassword}
            placeholder={String(t('preauth.auth.placeholders.password'))}
            placeholderTextColor={theme.mutedText}
            secureTextEntry
            accessibilityRole="text"
            accessibilityLabel={String(t('preauth.auth.labels.password'))}
            accessibilityHint={String(t('preauth.auth.hints.passwordInput'))}
          />

          <Text
            style={[styles.label, { color: theme.mutedText, fontSize: theme.labelTextSize }]}
            accessibilityRole="text"
            accessibilityLabel={String(t('preauth.auth.labels.confirmPassword'))}
            accessibilityHint={String(t('preauth.auth.hints.confirmPasswordLabel'))}
          >
            {String(t('preauth.auth.labels.confirmPassword'))}
          </Text>
          <TextInput
            style={[
              styles.input,
              {
                backgroundColor: theme.inputBackground,
                borderColor: theme.border,
                color: theme.text,
                fontSize: theme.inputTextSize,
              },
            ]}
            value={confirmPassword}
            onChangeText={setConfirmPassword}
            placeholder={String(t('preauth.auth.placeholders.confirmPassword'))}
            placeholderTextColor={theme.mutedText}
            secureTextEntry
            accessibilityRole="text"
            accessibilityLabel={String(t('preauth.auth.labels.confirmPassword'))}
            accessibilityHint={String(t('preauth.auth.hints.confirmPasswordInput'))}
          />

          <AccessibleActionButton
            label={String(
              loading
                ? t('preauth.auth.actions.creatingAccount')
                : t('preauth.auth.actions.createAccount')
            )}
            hint={String(t('preauth.auth.actionHints.createAccount'))}
            icon="user-plus"
            theme={theme}
            disabled={loading}
            onPress={() => void submit()}
          />

          <TouchableOpacity
            style={styles.secondary}
            onPress={() => {
              setPreferredAuthScreen('login');
              router.push('/preauth/login' as any);
            }}
            accessibilityRole="button"
            accessibilityLabel={String(t('preauth.auth.actions.goToLogin'))}
            accessibilityHint={String(t('preauth.auth.actionHints.goToLogin'))}
          >
            <Text
              style={[styles.secondaryText, { color: theme.accent }]}
              accessibilityRole="text"
              accessibilityLabel={String(t('preauth.auth.actions.goToLogin'))}
              accessibilityHint={String(t('preauth.auth.actionHints.goToLogin'))}
            >
              {String(t('preauth.auth.actions.goToLogin'))}
            </Text>
          </TouchableOpacity>
        </View>
      </PreAuthScaffold>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  selectionSummary: {
    borderRadius: 18,
    borderWidth: 1.5,
    paddingHorizontal: 16,
    paddingVertical: 14,
    marginBottom: 16,
    gap: 4,
  },
  selectionLabel: {
    fontSize: 13,
    fontWeight: '700',
    textTransform: 'uppercase',
  },
  selectionValue: {
    fontSize: 18,
    fontWeight: '800',
    marginBottom: 6,
  },
  form: {
    gap: 8,
  },
  label: {
    fontWeight: '800',
    marginTop: 10,
  },
  input: {
    minHeight: 62,
    borderRadius: 16,
    borderWidth: 1.5,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  secondary: {
    minHeight: 50,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 12,
  },
  secondaryText: {
    fontSize: 16,
    fontWeight: '800',
    textAlign: 'center',
  },
});
