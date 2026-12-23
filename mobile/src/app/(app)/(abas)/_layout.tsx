import { Tabs, usePathname } from 'expo-router';
import { useEffect } from 'react';
import { SideDrawer, useSideDrawer } from '@/components/SideDrawer';
import { TabBar, TabBarSpace, type TabBarItem } from '@/components/TabBar';
import { SideMenu } from '@/features/menu/SideMenu';
import { useReceivedBadge } from '@/features/publicacoes/queries';
import { usePerms } from '@/lib/auth';
import { haptics } from '@/lib/haptics';
import { colors } from '@/theme';

/** O app abre no Início; sem isto, o roteador escolheria a primeira aba pela própria ordem. */
export const unstable_settings = { anchor: 'inicio' };

/**
 * Abas numa barra de vidro, com os ícones do menu do web, e o menu lateral, com as outras áreas. Publicações depende do plano
 * e do perfil da pessoa.
 */
export default function TabsLayout() {
  const perms = usePerms();
  const publications = perms.feature('publications') && perms.can('publications.access');
  const received = useReceivedBadge(publications);
  const tabs: Omit<TabBarItem, 'spoken'>[] = [
    { name: 'inicio', label: 'Início', icon: 'home' },
    { name: 'agenda', label: 'Agenda', icon: 'calendar-alt' },
    { name: 'processos', label: 'Processos', icon: 'folder' },
  ];
  if (publications)
    tabs.push({ name: 'publicacoes', label: 'Publicações', icon: 'bullhorn', badge: received });
  const items = tabs.map((tab, index) => ({
    ...tab,
    // Sem isto, o VoiceOver leria a posição da aba em inglês.
    spoken: [tab.label, tab.badge && `${tab.badge} a tratar`, `aba ${index + 1} de ${tabs.length}`]
      .filter(Boolean)
      .join(', '),
  }));
  return (
    <SideDrawer menu={<SideMenu />}>
      <CloseOnLeave />
      <TabBarSpace>
        <Tabs
          backBehavior="initialRoute"
          screenListeners={{ tabPress: () => haptics.selection() }}
          screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: colors.background } }}
          tabBar={(props) => <TabBar {...props} items={items} />}
        >
          <Tabs.Screen name="inicio" options={{ title: 'Início' }} />
          <Tabs.Screen name="agenda" options={{ title: 'Agenda' }} />
          <Tabs.Screen name="processos" options={{ title: 'Processos' }} />
          <Tabs.Screen
            name="publicacoes"
            options={{ title: 'Publicações', href: publications ? undefined : null }}
          />
        </Tabs>
      </TabBarSpace>
    </SideDrawer>
  );
}

/** Um aviso tocado ou um link pode trocar de tela com o menu aberto: ele se recolhe junto. */
function CloseOnLeave() {
  const drawer = useSideDrawer();
  const pathname = usePathname();
  const close = drawer?.close;
  useEffect(() => close?.(), [pathname, close]);
  return null;
}
