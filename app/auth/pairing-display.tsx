import { PairingCodeDisplay } from '@/components/PairingCodeDisplay';
import { hapticFeedback } from '@/services/accessibility';
import { useSettingsStore } from '@/stores/settingsStore';
import { getRouteAfterPairing } from '@/utils/postLoginFlow';
import { router } from 'expo-router';
import { StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

export default function PairingDisplayScreen() {
  const settings = useSettingsStore((state) => state.settings);
  const permissionsOnboardingComplete = useSettingsStore(
    (state) => state.permissionsOnboardingComplete
  );
  const setPairingOnboardingComplete = useSettingsStore(
    (state) => state.setPairingOnboardingComplete
  );

  const continueAfterCode = async () => {
    setPairingOnboardingComplete(true);
    await hapticFeedback('success');
    router.replace(getRouteAfterPairing(settings.mode, permissionsOnboardingComplete) as any);
  };

  return (
    <SafeAreaView style={styles.container}>
      <PairingCodeDisplay
        mode={settings.mode}
        language={settings.language}
        onContinue={continueAfterCode}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#06111B',
  },
});
