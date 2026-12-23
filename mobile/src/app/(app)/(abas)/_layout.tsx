import { Tabs } from 'expo-router';
import { Icon, type IconName } from '@/components/Icon';
import { useReceivedBadge } from '@/features/publicacoes/queries';
import { usePerms } from '@/lib/auth';
import { haptics } from '@/lib/haptics';
import { colors, fonts, hairline } from '@/theme';

const icon = (name: IconName) =>
  function TabIcon({ focused }: { focused: boolean }) {
    return <Icon name={name} size={26} color={focused ? colors.primary : colors.muted} />;
  };

/** O app abre no Início; sem isto, o roteador escolheria a primeira aba pela própria ordem. */
export const unstable_settings = { anchor: 'inicio' };

/** Abas inferiores, com os ícones do menu do web. Publicações depende do plano e do perfil da pessoa. */
export default function TabsLayout() {
  const perms = usePerms();
  const publications = perms.feature('publications') && perms.can('publications.access');
  const received = useReceivedBadge(publications);
  const names = ['Início', 'Agenda', 'Processos', ...(publications ? ['Publicações'] : []), 'Mais'];
  // Sem isto, o VoiceOver leria a posição da aba em inglês.
  const named = (title: string, detail?: string) => ({
    title,
    tabBarAccessibilityLabel: [title, detail, `aba ${names.indexOf(title) + 1} de ${names.length}`]
      .filter(Boolean)
      .join(', '),
  });
  return (
    <Tabs
      backBehavior="initialRoute"
      screenListeners={{ tabPress: () => haptics.selection() }}
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.muted,
        // Sem a área segura do fim (iPhone SE), a barra tem 49 de altura, e o nome da aba precisa de 13.
        tabBarIconStyle: { height: 25 },
        // A folga dos lados cortaria "Publicações" numa tela de 320 de largura.
        tabBarLabelStyle: { fontFamily: fonts.medium, fontSize: 10, lineHeight: 13, marginHorizontal: -5 },
        // Também no iPad: ao lado do ícone, o nome ficaria embaixo da etiqueta.
        tabBarLabelPosition: 'below-icon',
        // A etiqueta fica mais para fora, para não cobrir o ícone.
        tabBarBadgeStyle: {
          backgroundColor: colors.danger,
          fontFamily: fonts.regular,
          fontSize: 11,
          marginEnd: -10,
        },
        tabBarStyle: {
          backgroundColor: colors.background,
          borderTopWidth: hairline,
          borderTopColor: colors.border,
        },
        tabBarHideOnKeyboard: true,
        sceneStyle: { backgroundColor: colors.background },
      }}
    >
      <Tabs.Screen name="inicio" options={{ ...named('Início'), tabBarIcon: icon('home') }} />
      <Tabs.Screen name="agenda" options={{ ...named('Agenda'), tabBarIcon: icon('calendar-alt') }} />
      <Tabs.Screen name="processos" options={{ ...named('Processos'), tabBarIcon: icon('folder') }} />
      <Tabs.Screen
        name="publicacoes"
        options={{
          ...named('Publicações', received && `${received} a tratar`),
          tabBarIcon: icon('bullhorn'),
          tabBarBadge: received,
          href: publications ? undefined : null,
        }}
      />
      <Tabs.Screen name="mais" options={{ ...named('Mais'), tabBarIcon: icon('bars') }} />
    </Tabs>
  );
}
