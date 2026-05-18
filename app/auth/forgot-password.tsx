import { hapticFeedback, speak } from '@/services/accessibility';
import { api } from '@/services/apiClient';
import { useSettingsStore } from '@/stores/settingsStore';
import type { ForgotPasswordRequest, ForgotPasswordResponse } from '@/types/auth';
import { FontAwesome5 } from '@expo/vector-icons';
import { router } from 'expo-router';
import React, { useMemo, useState } from 'react';
import { Alert, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type LanguageCode = 'fr' | 'en' | 'ar';

const COPY: Record<LanguageCode, {
  title: string;
  subtitle: string;
  invalidEmail: string;
  resetSent: string;
  resetSentHint: string;
  resetGenericError: string;
  sendReset: string;
  loading: string;
}> = {
  fr: {
    title: 'Mot de passe oublié',
    subtitle: 'Entrez votre adresse email pour recevoir les instructions de réinitialisation.',
    invalidEmail: 'Entrez une adresse email valide.',
    resetSent: 'Si un compte existe, un lien de réinitialisation a été envoyé.',
    resetSentHint: 'Vérifiez votre boîte mail et suivez les instructions.',
    resetGenericError: 'Impossible de lancer la réinitialisation pour le moment.',
    sendReset: 'Envoyer le lien',
    loading: '...',
  },
  en: {
    title: 'Forgot password',
    subtitle: 'Enter your email address to receive reset instructions.',
    invalidEmail: 'Enter a valid email address.',
    resetSent: 'If an account exists, a reset link has been sent.',
    resetSentHint: 'Check your inbox and follow the instructions.',
    resetGenericError: 'Unable to start password reset right now.',
    sendReset: 'Send reset link',
    loading: '...',
  },
  ar: {
    title: 'نسيت كلمة المرور',
    subtitle: 'أدخل بريدك الإلكتروني لتلقي تعليمات إعادة التعيين.',
    invalidEmail: 'أدخل بريدا إلكترونيا صالحا.',
    resetSent: 'إذا كان الحساب موجودا، تم إرسال رابط إعادة التعيين.',
    resetSentHint: 'تحقق من بريدك واتبع التعليمات.',
    resetGenericError: 'تعذر بدء إعادة تعيين كلمة المرور الآن.',
    sendReset: 'إرسال الرابط',
    loading: '...',
  },
};

export default function ForgotPasswordScreen() {
  const language = useSettingsStore((state) => state.settings.language) as LanguageCode;
  const copy = useMemo(() => COPY[language] ?? COPY.fr, [language]);
  const [email, setEmail] = useState('');
  const [sentMessage, setSentMessage] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async () => {
    const normalizedEmail = email.trim().toLowerCase();
    if (!EMAIL_REGEX.test(normalizedEmail)) {
      await hapticFeedback('warning');
      await speak(copy.invalidEmail, language);
      Alert.alert(copy.title, copy.invalidEmail);
      return;
    }

    setLoading(true);
    try {
      const payload: ForgotPasswordRequest = { email: normalizedEmail };
      const response = await api.post<ForgotPasswordResponse>('/auth/forgot-password', payload);
      const message = response.detail || copy.resetSent;
      setSentMessage(message);
      await hapticFeedback('success');
      await speak(message, language);
    } catch (error) {
      await hapticFeedback('error');
      const message = error instanceof Error && error.message ? error.message : copy.resetGenericError;
      await speak(message, language);
      Alert.alert(copy.title, message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <SafeAreaView style={styles.container}>
      <TouchableOpacity
        onPress={() => router.back()}
        style={styles.backButton}
        accessibilityRole="button"
        accessibilityLabel="Back"
      >
        <FontAwesome5 name="arrow-left" size={20} color="#FFF" />
      </TouchableOpacity>

      <View style={styles.content}>
        <FontAwesome5 name="lock" size={40} color="#0066FF" />
        <Text style={styles.title}>{copy.title}</Text>
        <Text style={styles.subtitle}>{copy.subtitle}</Text>

        {sentMessage ? (
          <View style={styles.sentContainer}>
            <FontAwesome5 name="check-circle" size={48} color="#00C853" />
            <Text style={styles.sentText}>{sentMessage}</Text>
            <Text style={styles.sentHint}>{copy.resetSentHint}</Text>
          </View>
        ) : (
          <>
            <Text style={styles.label}>Email</Text>
            <TextInput
              style={styles.input}
              value={email}
              onChangeText={setEmail}
              placeholder="name@example.com"
              placeholderTextColor="#555"
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
              accessibilityLabel="Email"
            />
            <TouchableOpacity
              style={[styles.button, loading && styles.buttonDisabled]}
              onPress={() => void handleSubmit()}
              disabled={loading}
              accessibilityRole="button"
              accessibilityLabel={copy.sendReset}
            >
              <Text style={styles.buttonText}>{loading ? copy.loading : copy.sendReset}</Text>
            </TouchableOpacity>
          </>
        )}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0A0A1A', padding: 24 },
  backButton: { paddingVertical: 8, alignSelf: 'flex-start' },
  content: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: 14 },
  title: { fontSize: 28, fontWeight: '700', color: '#FFF', marginTop: 12, textAlign: 'center' },
  subtitle: { color: '#98A3B3', fontSize: 15, textAlign: 'center', lineHeight: 22 },
  label: { color: '#CCC', fontSize: 14, alignSelf: 'flex-start', width: '100%' },
  input: {
    backgroundColor: '#1A1A2E',
    borderWidth: 1,
    borderColor: '#333',
    borderRadius: 12,
    padding: 16,
    color: '#FFF',
    fontSize: 16,
    width: '100%',
    minHeight: 52,
  },
  button: {
    backgroundColor: '#0066FF',
    borderRadius: 12,
    padding: 18,
    alignItems: 'center',
    width: '100%',
    minHeight: 56,
  },
  buttonDisabled: { opacity: 0.65 },
  buttonText: { color: '#FFF', fontSize: 17, fontWeight: '700', textAlign: 'center' },
  sentContainer: { alignItems: 'center', gap: 10, marginTop: 20 },
  sentText: { color: '#FFF', fontSize: 16, textAlign: 'center', lineHeight: 22 },
  sentHint: { color: '#98A3B3', fontSize: 14, textAlign: 'center', lineHeight: 20 },
});
