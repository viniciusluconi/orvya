import { Tabs, usePathname } from 'expo-router';
import { useEffect } from 'react';
import { SideDrawer, useSideDrawer } from '@/components/SideDrawer';
import { TabBar, TabBarSpace } from '@/components/TabBar';
import { SideMenu } from '@/features/menu/SideMenu';
import { useTabs } from '@/features/menu/useTabs';
import { haptics } from '@/lib/haptics';
import { colors } from '@/theme';

/** O app abre no Início; sem isto, o roteador escolheria a primeira aba pela própria ordem. */
export const unstable_settings = { anchor: 'inicio' };

const SCREENS = {
  inicio: 'Início',
  agenda: 'Agenda',
  processos: 'Processos',
  publicacoes: 'Publicações',
  assistente: 'Assistente',
};

/** Abas numa barra de vidro, com os ícones do web, e o menu lateral, com elas e as outras áreas. */
export default function TabsLayout() {
  const tabs = useTabs();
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
          {Object.entries(SCREENS).map(([name, title]) => (
            <Tabs.Screen
              key={name}
              name={name}
              options={{ title, href: tabs.some((tab) => tab.name === name) ? undefined : null }}
            />
          ))}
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
