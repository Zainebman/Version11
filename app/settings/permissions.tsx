import { hapticFeedback, speak } from '@/services/accessibility';
import {
  arePushNotificationsSupported,
  getNotificationPermissionState,
  isBackgroundLocationSupported,
  requestNotificationPermissionState,
} from '@/services/devicePermissions';
import { getLocationErrorMessage, requestLocationPermissions } from '@/services/locationService';
import { FontAwesome5 } from '@expo/vector-icons';
import { getRecordingPermissionsAsync, requestRecordingPermissionsAsync } from 'expo-audio';
import { Camera } from 'expo-camera';
import * as Location from 'expo-location';
import { router } from 'expo-router';
import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from '@/i18n/LanguageContext';
import { Alert, Linking, Platform, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

type PermStatus = 'undetermined' | 'granted' | 'denied';

export default function PermissionsScreen() {
  const { t } = useTranslation();
  const notificationsSupported = arePushNotificationsSupported();
  const backgroundLocationSupported = isBackgroundLocationSupported();
  const [camera, setCamera] = useState<PermStatus>('undetermined');
  const [microphone, setMicrophone] = useState<PermStatus>('undetermined');
  const [location, setLocation] = useState<PermStatus>('undetermined');
  const [backgroundLocation, setBackgroundLocation] = useState<PermStatus>('undetermined');
  const [notifications, setNotifications] = useState<PermStatus>('undetermined');

  const checkPermissions = useCallback(async () => {
    const cam = await Camera.getCameraPermissionsAsync();
    setCamera(cam.granted ? 'granted' : cam.canAskAgain ? 'undetermined' : 'denied');

    const mic = await getRecordingPermissionsAsync();
    setMicrophone(mic.granted ? 'granted' : mic.canAskAgain ? 'undetermined' : 'denied');

    const loc = await Location.getForegroundPermissionsAsync();
    setLocation(loc.granted ? 'granted' : loc.canAskAgain ? 'undetermined' : 'denied');

    if (backgroundLocationSupported) {
      const bgAvailable = await Location.isBackgroundLocationAvailableAsync();
      if (bgAvailable) {
        const bgLoc = await Location.getBackgroundPermissionsAsync();
        setBackgroundLocation(bgLoc.granted ? 'granted' : bgLoc.canAskAgain ? 'undetermined' : 'denied');
      } else {
        setBackgroundLocation('denied');
      }
    } else {
      setBackgroundLocation('denied');
    }

    setNotifications(await getNotificationPermissionState());
  }, [backgroundLocationSupported]);

  useEffect(() => {
    void checkPermissions();
  }, [checkPermissions]);

  const requestCamera = async () => {
    const res = await Camera.requestCameraPermissionsAsync();
    setCamera(res.granted ? 'granted' : 'denied');
    await hapticFeedback('light');
    speak(res.granted ? t('permissions.granted') : t('permissions.denied'));
  };

  const requestMicrophone = async () => {
    const res = await requestRecordingPermissionsAsync();
    setMicrophone(res.granted ? 'granted' : 'denied');
    await hapticFeedback('light');
    speak(res.granted ? t('permissions.granted') : t('permissions.denied'));
  };

  const requestLocation = async () => {
    const res = await Location.requestForegroundPermissionsAsync();
    setLocation(res.granted ? 'granted' : 'denied');
    await hapticFeedback('light');
    speak(res.granted ? t('permissions.granted') : t('permissions.denied'));
  };

  const requestBackgroundLocation = async () => {
    if (!backgroundLocationSupported) {
      await hapticFeedback('warning');
      Alert.alert(
        'Background location',
        'Background location requires a development build or standalone app.'
      );
      return;
    }

    try {
      await requestLocationPermissions({ background: true });
      setLocation('granted');
      setBackgroundLocation('granted');
      await hapticFeedback('light');
      speak(t('permissions.granted'));
    } catch (error) {
      const foreground = await Location.getForegroundPermissionsAsync();
      const background = await Location.getBackgroundPermissionsAsync();
      setLocation(foreground.granted ? 'granted' : foreground.canAskAgain ? 'undetermined' : 'denied');
      setBackgroundLocation(
        background.granted ? 'granted' : background.canAskAgain ? 'undetermined' : 'denied'
      );
      await hapticFeedback('error');
      Alert.alert(t('common.error'), getLocationErrorMessage(error));
    }
  };

  const requestNotifications = async () => {
    if (!notificationsSupported) {
      await hapticFeedback('warning');
      Alert.alert(
        t('permissions.notifications'),
        'Remote push notifications are not available in Expo Go. Use a development build to enable emergency push alerts.'
      );
      return;
    }

    const nextState = await requestNotificationPermissionState();
    setNotifications(nextState);
    await hapticFeedback('light');
    speak(nextState === 'granted' ? t('permissions.granted') : t('permissions.denied'));
  };

  const openSettings = () => {
    if (Platform.OS === 'ios') {
      Linking.openURL('app-settings:');
    } else {
      Linking.openSettings();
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
        <Text style={styles.title}>{t('settings.permissions')}</Text>
        <View style={{ width: 20 }} />
      </View>

      <ScrollView style={styles.scroll}>
        <Text style={styles.desc}>{t('permissions.description')}</Text>

        <PermRow
          icon="camera"
          label={t('permissions.camera')}
          status={camera}
          onRequest={requestCamera}
          onOpenSettings={openSettings}
          t={t}
        />

        <PermRow
          icon="microphone"
          label={t('permissions.microphone')}
          status={microphone}
          onRequest={requestMicrophone}
          onOpenSettings={openSettings}
          t={t}
        />

        <PermRow
          icon="map-marker-alt"
          label={t('permissions.location')}
          status={location}
          onRequest={requestLocation}
          onOpenSettings={openSettings}
          t={t}
        />

        <PermRow
          icon="location-arrow"
          label="Background location"
          status={backgroundLocation}
          onRequest={requestBackgroundLocation}
          onOpenSettings={openSettings}
          t={t}
        />

        <PermRow
          icon="bell"
          label={t('permissions.notifications')}
          status={notifications}
          onRequest={requestNotifications}
          onOpenSettings={openSettings}
          t={t}
        />

        <TouchableOpacity
          style={styles.settingsButton}
          onPress={openSettings}
          accessibilityLabel={t('permissions.openSettings')}
        >
          <FontAwesome5 name="cog" size={14} color="#0066FF" />
          <Text style={styles.settingsText}>{t('permissions.openSettings')}</Text>
        </TouchableOpacity>

        <View style={{ height: 40 }} />
      </ScrollView>
    </SafeAreaView>
  );
}

function PermRow({
  icon,
  label,
  status,
  onRequest,
  onOpenSettings,
  t,
}: {
  icon: string;
  label: string;
  status: PermStatus;
  onRequest: () => void;
  onOpenSettings: () => void;
  t: any;
}) {
  const color = status === 'granted' ? '#4CAF50' : status === 'denied' ? '#E50914' : '#FF9800';
  const statusText =
    status === 'granted'
      ? t('permissions.granted')
      : status === 'denied'
        ? t('permissions.denied')
        : t('permissions.notAsked');

  return (
    <View style={styles.card}>
      <View style={styles.cardRow}>
        <FontAwesome5 name={icon} size={20} color={color} />
        <View style={{ flex: 1, marginLeft: 14 }}>
          <Text style={styles.cardLabel}>{label}</Text>
          <Text style={[styles.cardStatus, { color }]}>{statusText}</Text>
        </View>
        {status !== 'granted' && (
          <TouchableOpacity
            style={styles.requestBtn}
            onPress={status === 'denied' ? onOpenSettings : onRequest}
            accessibilityLabel={`${t('permissions.grant')} ${label}`}
          >
            <Text style={styles.requestText}>
              {status === 'denied' ? t('permissions.openSettings') : t('permissions.grant')}
            </Text>
          </TouchableOpacity>
        )}
        {status === 'granted' && (
          <FontAwesome5 name="check-circle" size={20} color="#4CAF50" />
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0A0A1A' },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 16 },
  title: { fontSize: 20, fontWeight: 'bold', color: '#FFF' },
  scroll: { flex: 1, paddingHorizontal: 16 },
  desc: { color: '#888', fontSize: 13, lineHeight: 18, marginTop: 8, marginBottom: 16 },
  card: {
    backgroundColor: '#1A1A2E', borderRadius: 12, padding: 16, marginBottom: 10,
  },
  cardRow: { flexDirection: 'row', alignItems: 'center' },
  cardLabel: { color: '#FFF', fontSize: 15, fontWeight: '600' },
  cardStatus: { fontSize: 12, marginTop: 2 },
  requestBtn: {
    backgroundColor: '#0066FF', borderRadius: 8, paddingHorizontal: 14, paddingVertical: 8,
  },
  requestText: { color: '#FFF', fontSize: 12, fontWeight: 'bold' },
  settingsButton: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    borderWidth: 1, borderColor: '#0066FF', borderRadius: 12, padding: 14, marginTop: 20,
  },
  settingsText: { color: '#0066FF', fontSize: 14, fontWeight: '600' },
});
