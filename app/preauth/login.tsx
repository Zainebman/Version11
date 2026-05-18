import { AccessibleActionButton } from '@/components/preauth/AccessibleActionButton';
import { PreAuthScaffold } from '@/components/preauth/PreAuthScaffold';
import { getPreAuthModeTheme } from '@/components/preauth/modeTheme';
import { useLanguage } from '@/i18n/LanguageContext';
import { hapticFeedback } from '@/services/accessibility';
import { api } from '@/services/apiClient';
import { getNextPreRegistrationRoute } from '@/services/preRegistrationPreferences';
import { useAuthStore } from '@/stores/authStore';
import { useSettingsStore } from '@/stores/settingsStore';
import type { UserProfileResponse } from '@/types/auth';
import { finalizeAuthenticatedProfile, resetClientSession } from '@/utils/authSession';
import {
  preparePostLoginRoute,
} from '@/utils/postLoginFlow';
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

export default function PreAuthLoginScreen() {
  const { t, speak } = useLanguage();
  const login = useAuthStore((state) => state.login);
  const settings = useSettingsStore((state) => state.settings);
  const registrationDraft = useSettingsStore((state) => state.registrationDraft);
  const setPreferredAuthScreen = useSettingsStore((state) => state.setPreferredAuthScreen);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const themeMode = registrationDraft.mode ?? settings.mode;
  const activeLanguage = registrationDraft.language ?? settings.language;
  const theme = useMemo(() => getPreAuthModeTheme(themeMode), [themeMode]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void speak('preauth.auth.loginVoiceIntro', { lang: activeLanguage });
    }, 250);

    return () => clearTimeout(timer);
  }, [activeLanguage, speak]);

  const submit = async () => {
    if (!email.trim() || !password) {
      const title = String(t('preauth.auth.alerts.missingTitle'));
      const message = String(t('preauth.auth.alerts.missingLogin'));
      Alert.alert(title, message);
      await speak(message, { lang: activeLanguage });
      return;
    }

    setLoading(true);
    try {
      await login(email.trim().toLowerCase(), password);
      await speak('Verifying profile... loading your interface.', { lang: activeLanguage });
      const user = await api.get<UserProfileResponse>('/users/me');
      const { accountMode, profileLanguage } = await finalizeAuthenticatedProfile(
        user,
        themeMode
      );
      await hapticFeedback('success');
      await speak('preauth.auth.welcome', {
        lang: profileLanguage,
        name: user.full_name,
      });

      const nextRoute = await preparePostLoginRoute(user, accountMode);
      router.replace(nextRoute as any);
    } catch (error: any) {
      resetClientSession();
      const message = error?.message || String(t('preauth.auth.alerts.unableSignIn'));
      await hapticFeedback('error');
      await speak(message, { lang: activeLanguage });
      Alert.alert(String(t('preauth.auth.alerts.loginFailed')), message);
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
        title={String(t('auth.signIn'))}
        subtitle={String(
          t('preauth.auth.loginSubtitle', {
            language: activeLanguage.toUpperCase(),
          })
        )}
        theme={theme}
        titleAccessibilityHint={String(t('preauth.common.titleHint'))}
        subtitleAccessibilityHint={String(t('preauth.common.subtitleHint'))}
      >
        <View style={styles.form}>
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
            accessibilityHint={String(t('preauth.auth.hints.loginPasswordInput'))}
          />

          <AccessibleActionButton
            label={String(
              loading ? t('preauth.auth.actions.signingIn') : t('preauth.auth.actions.signIn')
            )}
            hint={String(t('preauth.auth.actionHints.signIn'))}
            icon="sign-in-alt"
            theme={theme}
            disabled={loading}
            onPress={() => void submit()}
          />

          <TouchableOpacity
            style={styles.secondary}
            onPress={() => {
              setPreferredAuthScreen('register');
              router.push(getNextPreRegistrationRoute(registrationDraft) as any);
            }}
            accessibilityRole="button"
            accessibilityLabel={String(t('preauth.auth.actions.goToRegister'))}
            accessibilityHint={String(t('preauth.auth.actionHints.goToRegister'))}
          >
            <Text
              style={[styles.secondaryText, { color: theme.accent }]}
              accessibilityRole="text"
              accessibilityLabel={String(t('preauth.auth.actions.goToRegister'))}
              accessibilityHint={String(t('preauth.auth.actionHints.goToRegister'))}
            >
              {String(t('preauth.auth.actions.goToRegister'))}
            </Text>
          </TouchableOpacity>

        </View>
      </PreAuthScaffold>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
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
