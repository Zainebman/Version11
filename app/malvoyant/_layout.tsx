import { useTranslation } from '@/i18n/LanguageContext';
import { FontAwesome5 } from '@expo/vector-icons';
import { Tabs } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

export default function MalvoyantRouteLayout() {
  const { t } = useTranslation();
  const { bottom } = useSafeAreaInsets();
  const tabBarBottomPadding = Math.max(bottom, 10);
  const tabBarHeight = 60 + tabBarBottomPadding;

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarStyle: {
          backgroundColor: '#0A0A1A',
          borderTopColor: '#1A1A2E',
          height: tabBarHeight,
          paddingBottom: tabBarBottomPadding,
        },
        tabBarActiveTintColor: '#00C853',
        tabBarInactiveTintColor: '#666',
        tabBarLabelStyle: { fontSize: 13, fontWeight: '600' },
      }}
    >
      <Tabs.Screen
        name="home"
        options={{
          title: t('home.title'),
          tabBarIcon: ({ color }) => <FontAwesome5 name="home" size={24} color={color} />,
        }}
      />
      <Tabs.Screen
        name="history"
        options={{
          title: t('home.recentActivity'),
          tabBarIcon: ({ color }) => <FontAwesome5 name="history" size={24} color={color} />,
        }}
      />
    </Tabs>
  );
}
