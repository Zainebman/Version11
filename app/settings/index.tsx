import { PairingCodeProfileSection } from '@/components/PairingCodeProfileSection';
import { useLanguage } from '@/i18n/LanguageContext';
import { hapticFeedback } from '@/services/accessibility';
import { api } from '@/services/apiClient';
import { useSettingsStore } from '@/stores/settingsStore';
import { resetClientSession } from '@/utils/authSession';
import { FontAwesome5 } from '@expo/vector-icons';
import { router } from 'expo-router';
import React from 'react';
import { Alert, ScrollView, StyleSheet, Switch, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

export default function SettingsScreen() {
  const { setLanguage, t } = useLanguage();
  const settings = useSettingsStore((s) => s.settings);
  const updateSettings = useSettingsStore((s) => s.updateSettings);
  const { bottom } = useSafeAreaInsets();
  const language = settings.language;
  const shouldShowPairingCode = settings.mode === 'blind' || settings.mode === 'low_vision';
  const accountTypeLabel = String(t(`preauth.auth.modeNames.${settings.mode}`));
  const accountTypeDescription = String(
    t('settings.accountTypeFixed', {
      defaultValue: 'Selected during onboarding and locked after account creation.',
    })
  );

  const handleLanguageChange = async (lang: 'fr' | 'en' | 'ar') => {
    await hapticFeedback('medium');
    await setLanguage(lang);
    try {
      await api.patch('/users/me/settings', { language: lang });
    } catch {
      // offline – local update still applies
    }
  };

  const toggleSetting = async (key: string, value: boolean) => {
    updateSettings({ [key]: value } as any);
    try {
      await api.patch('/users/me/settings', { [key]: value });
    } catch {
      // offline
    }
  };

  const handleLogout = async () => {
    Alert.alert(t('auth.logout'), t('auth.logoutConfirm'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('auth.logout'),
        style: 'destructive',
        onPress: () => {
          resetClientSession();
          router.replace('/preauth/login' as any);
        },
      },
    ]);
  };

  const handleDeleteAccount = async () => {
    Alert.alert(t('auth.deleteAccount'), t('auth.deleteConfirm'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('auth.deleteAccount'),
        style: 'destructive',
        onPress: async () => {
          try {
            await api.delete('/users/me');
            resetClientSession();
            router.replace('/preauth/login' as any);
          } catch (err: any) {
            Alert.alert(t('common.error'), err.message);
          }
        },
      },
    ]);
  };

  return (
    <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => router.back()}
          accessibilityRole="button"
          accessibilityLabel={t('common.back')}
        >
          <FontAwesome5 name="arrow-left" size={20} color="#FFF" />
        </TouchableOpacity>
        <Text style={styles.title}>{t('settings.title')}</Text>
        <View style={{ width: 20 }} />
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: bottom + 24 },
        ]}
        showsVerticalScrollIndicator={false}
      >
        {/* Language */}
        <Text style={styles.sectionTitle}>{t('settings.language')}</Text>
        <View style={styles.langRow}>
          {(['fr', 'en', 'ar'] as const).map((lang) => (
            <TouchableOpacity
              key={lang}
              style={[styles.langChip, language === lang && styles.langChipActive]}
              onPress={() => handleLanguageChange(lang)}
              accessibilityRole="button"
              accessibilityLabel={t(`languageNames.${lang}`)}
              accessibilityHint={t('accessibility.doubleTapSelect')}
            >
              <Text style={[styles.langChipText, language === lang && styles.langChipTextActive]}>
                {t(`languageNames.${lang}`)}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        {/* Account Type */}
        <Text style={styles.sectionTitle}>{t('settings.accountType', { defaultValue: 'Account Type' })}</Text>
        <View
          style={styles.accountTypeBadge}
          accessible
          accessibilityRole="text"
          accessibilityLabel={`Your account type is permanently set to ${accountTypeLabel}.`}
        >
          <FontAwesome5 name="id-card" size={16} color="#4D9FFF" />
          <Text style={styles.accountTypeText}>
            {t('settings.accountType', { defaultValue: 'Account Type' })}: {accountTypeLabel}
          </Text>
        </View>
        <Text style={styles.accountTypeDescription}>{accountTypeDescription}</Text>

        {shouldShowPairingCode ? (
          <PairingCodeProfileSection language={language} />
        ) : null}

        {/* Toggles */}
        <Text style={styles.sectionTitle}>{t('settings.privacy')}</Text>
        <SettingRow
          label={t('settings.privateMode')}
          value={settings.private_mode}
          onToggle={(v) => toggleSetting('private_mode', v)}
        />
        <SettingRow
          label={t('settings.tts')}
          value={settings.tts_enabled}
          onToggle={(v) => toggleSetting('tts_enabled', v)}
        />
        <SettingRow
          label={t('settings.haptics')}
          value={settings.haptics_enabled}
          onToggle={(v) => toggleSetting('haptics_enabled', v)}
        />
        <SettingRow
          label={t('settings.highContrast')}
          value={settings.high_contrast}
          onToggle={(v) => toggleSetting('high_contrast', v)}
        />

        {/* Permissions */}
        <TouchableOpacity
          style={styles.menuRow}
          onPress={() => router.push('/settings/permissions')}
        >
          <FontAwesome5 name="shield-alt" size={16} color="#888" />
          <Text style={styles.menuText}>{t('settings.permissions')}</Text>
          <FontAwesome5 name="chevron-right" size={12} color="#888" />
        </TouchableOpacity>

        {/* Privacy */}
        <TouchableOpacity
          style={styles.menuRow}
          onPress={() => router.push('/settings/privacy')}
        >
          <FontAwesome5 name="lock" size={16} color="#888" />
          <Text style={styles.menuText}>{t('settings.privacy')}</Text>
          <FontAwesome5 name="chevron-right" size={12} color="#888" />
        </TouchableOpacity>

        {/* Contacts */}
        <TouchableOpacity
          style={styles.menuRow}
          onPress={() => router.push('/pairing')}
        >
          <FontAwesome5 name="link" size={16} color="#888" />
          <Text style={styles.menuText}>
            {shouldShowPairingCode
              ? t('pairing.title')
              : t('pairing.connectTitle', { defaultValue: 'Connect to User' })}
          </Text>
          <FontAwesome5 name="chevron-right" size={12} color="#888" />
        </TouchableOpacity>

        {/* Logout */}
        <TouchableOpacity
          style={styles.logoutButton}
          onPress={handleLogout}
        >
          <FontAwesome5 name="sign-out-alt" size={16} color="#E50914" />
          <Text style={styles.logoutText}>{t('auth.logout')}</Text>
        </TouchableOpacity>

        {/* Delete Account */}
        <TouchableOpacity
          style={styles.deleteButton}
          onPress={handleDeleteAccount}
        >
          <FontAwesome5 name="trash" size={14} color="#E50914" />
          <Text style={styles.deleteText}>{t('auth.deleteAccount')}</Text>
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}

function SettingRow({
  label,
  value,
  onToggle,
}: {
  label: string;
  value: boolean;
  onToggle: (v: boolean) => void;
}) {
  return (
    <View style={settingStyles.row}>
      <Text style={settingStyles.label}>{label}</Text>
      <Switch
        value={value}
        onValueChange={onToggle}
        trackColor={{ false: '#333', true: '#0066FF' }}
        thumbColor="#FFF"
      />
    </View>
  );
}

const settingStyles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#1A1A2E',
    borderRadius: 12,
    padding: 16,
    marginBottom: 8,
  },
  label: { color: '#CCC', fontSize: 15 },
});

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0A0A1A' },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 16 },
  title: { fontSize: 20, fontWeight: 'bold', color: '#FFF' },
  scroll: { flex: 1 },
  scrollContent: { paddingHorizontal: 16, paddingBottom: 24 },
  sectionTitle: { fontSize: 14, fontWeight: '600', color: '#888', marginTop: 16, marginBottom: 10, textTransform: 'uppercase' },
  langRow: { flexDirection: 'row', gap: 8, marginBottom: 8 },
  langChip: {
    flex: 1, backgroundColor: '#1A1A2E', borderRadius: 10,
    paddingVertical: 12, alignItems: 'center', borderWidth: 1, borderColor: '#333',
  },
  langChipActive: { borderColor: '#0066FF', backgroundColor: '#0A1A3A' },
  langChipText: { color: '#888', fontSize: 14 },
  langChipTextActive: { color: '#0066FF', fontWeight: 'bold' },
  accountTypeBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#0A1A3A',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#0066FF',
    paddingHorizontal: 14,
    paddingVertical: 13,
    marginBottom: 8,
  },
  accountTypeText: { color: '#EAF2FF', fontSize: 15, fontWeight: '700' },
  accountTypeDescription: {
    color: '#93A4AE',
    fontSize: 13,
    lineHeight: 18,
    marginBottom: 8,
  },
  menuRow: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    backgroundColor: '#1A1A2E', borderRadius: 12, padding: 16, marginBottom: 8,
  },
  menuText: { flex: 1, color: '#CCC', fontSize: 15 },
  logoutButton: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    borderRadius: 12, padding: 16, marginTop: 20,
    borderWidth: 1, borderColor: '#E50914',
    justifyContent: 'center',
  },
  logoutText: { color: '#E50914', fontSize: 16, fontWeight: 'bold' },
  deleteButton: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    justifyContent: 'center', padding: 12, marginTop: 8,
  },
  deleteText: { color: '#E50914', fontSize: 13 },
});
