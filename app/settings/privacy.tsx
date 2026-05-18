import { speak } from '@/services/accessibility';
import { api } from '@/services/apiClient';
import { useSettingsStore } from '@/stores/settingsStore';
import { resetClientSession } from '@/utils/authSession';
import { FontAwesome5 } from '@expo/vector-icons';
import { router } from 'expo-router';
import React from 'react';
import { useTranslation } from '@/i18n/LanguageContext';
import { Alert, ScrollView, StyleSheet, Switch, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

export default function PrivacyScreen() {
  const { t } = useTranslation();
  const settings = useSettingsStore((s) => s.settings);
  const updateSettings = useSettingsStore((s) => s.updateSettings);

  const toggle = async (key: string, value: boolean) => {
    updateSettings({ [key]: value } as any);
    speak(value ? t('common.enabled') : t('common.disabled'));
    try {
      await api.patch('/users/me/settings', { [key]: value });
    } catch {
      // offline – local update stands
    }
  };

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => router.back()}
          accessibilityLabel={t('common.back')}
        >
          <FontAwesome5 name="arrow-left" size={20} color="#FFF" />
        </TouchableOpacity>
        <Text style={styles.title}>{t('settings.privacy')}</Text>
        <View style={{ width: 20 }} />
      </View>

      <ScrollView style={styles.scroll}>
        {/* Private mode */}
        <View style={styles.card}>
          <FontAwesome5 name="user-secret" size={24} color="#0066FF" style={{ alignSelf: 'center' }} />
          <Text style={styles.cardTitle}>{t('settings.privateMode')}</Text>
          <Text style={styles.cardDesc}>{t('settings.privateModeDesc')}</Text>
          <View style={styles.switchRow}>
            <Text style={styles.switchLabel}>
              {settings.private_mode ? t('common.enabled') : t('common.disabled')}
            </Text>
            <Switch
              value={settings.private_mode}
              onValueChange={(v) => toggle('private_mode', v)}
              trackColor={{ false: '#333', true: '#0066FF' }}
              thumbColor="#FFF"
            />
          </View>
        </View>

        {/* Data retention info */}
        <View style={styles.card}>
          <FontAwesome5 name="clock" size={24} color="#4CAF50" style={{ alignSelf: 'center' }} />
          <Text style={styles.cardTitle}>{t('settings.dataRetention')}</Text>
          <Text style={styles.cardDesc}>{t('settings.dataRetentionDesc')}</Text>
        </View>

        {/* Media cleanup */}
        <View style={styles.card}>
          <FontAwesome5 name="trash-alt" size={24} color="#FF9800" style={{ alignSelf: 'center' }} />
          <Text style={styles.cardTitle}>{t('settings.mediaTTL')}</Text>
          <Text style={styles.cardDesc}>{t('settings.mediaTTLDesc')}</Text>
        </View>

        {/* Delete all data */}
        <TouchableOpacity
          style={styles.dangerButton}
          onPress={() => {
            Alert.alert(t('settings.deleteAllData'), t('settings.deleteAllDataConfirm'), [
              { text: t('common.cancel'), style: 'cancel' },
              {
                text: t('common.confirm'),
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
          }}
        >
          <FontAwesome5 name="exclamation-triangle" size={14} color="#E50914" />
          <Text style={styles.dangerText}>{t('settings.deleteAllData')}</Text>
        </TouchableOpacity>

        <View style={{ height: 40 }} />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0A0A1A' },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 16 },
  title: { fontSize: 20, fontWeight: 'bold', color: '#FFF' },
  scroll: { flex: 1, paddingHorizontal: 16 },
  card: {
    backgroundColor: '#1A1A2E', borderRadius: 14, padding: 20, marginTop: 16,
  },
  cardTitle: { fontSize: 17, fontWeight: 'bold', color: '#FFF', textAlign: 'center', marginTop: 12 },
  cardDesc: { fontSize: 13, color: '#888', textAlign: 'center', marginTop: 8, lineHeight: 18 },
  switchRow: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    marginTop: 16, borderTopWidth: 1, borderTopColor: '#333', paddingTop: 12,
  },
  switchLabel: { color: '#CCC', fontSize: 14 },
  dangerButton: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    borderWidth: 1, borderColor: '#E50914', borderRadius: 12, padding: 14, marginTop: 24,
  },
  dangerText: { color: '#E50914', fontSize: 14, fontWeight: 'bold' },
});
