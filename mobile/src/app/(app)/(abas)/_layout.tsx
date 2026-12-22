import { Tabs } from 'expo-router';
import { Icon, type IconName } from '@/components/Icon';
import { usePerms } from '@/lib/auth';
import { haptics } from '@/lib/haptics';
import { colors, fonts, hairline } from '@/theme';

const icon = (name: IconName) =>
  function TabIcon({ focused }: { focused: boolean }) {
    return <Icon name={name} size={28} color={focused ? colors.primary : colors.muted} />;
  };

/** Abas inferiores, com os ícones do menu do web. Publicações depende do plano e do perfil da pessoa. */
export default function TabsLayout() {
  const perms = usePerms();
  const publications = perms.feature('publications') && perms.can('publications.access');
  return (
    <Tabs
      backBehavior="firstRoute"
      screenListeners={{ tabPress: () => haptics.selection() }}
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.muted,
        tabBarLabelStyle: { fontFamily: fonts.medium, fontSize: 10 },
        tabBarStyle: {
          backgroundColor: colors.background,
          borderTopWidth: hairline,
          borderTopColor: colors.border,
        },
        tabBarHideOnKeyboard: true,
        sceneStyle: { backgroundColor: colors.background },
      }}
    >
      <Tabs.Screen name="inicio" options={{ title: 'Início', tabBarIcon: icon('home') }} />
      <Tabs.Screen name="agenda" options={{ title: 'Agenda', tabBarIcon: icon('calendar-alt') }} />
      <Tabs.Screen name="processos" options={{ title: 'Processos', tabBarIcon: icon('folder') }} />
      <Tabs.Screen
        name="publicacoes"
        options={{
          title: 'Publicações',
          tabBarIcon: icon('bullhorn'),
          href: publications ? undefined : null,
        }}
      />
      <Tabs.Screen name="mais" options={{ title: 'Mais', tabBarIcon: icon('bars') }} />
    </Tabs>
  );
}
