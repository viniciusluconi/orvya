import { Tabs, usePathname } from 'expo-router';
import { useEffect, useRef } from 'react';
import { SideDrawer, useSideDrawer } from '@/components/SideDrawer';
import { TabBar, TabBarSpace } from '@/components/TabBar';
import { SideMenu } from '@/features/menu/SideMenu';
import { useTabs } from '@/features/menu/useTabs';
import { haptics } from '@/lib/haptics';
import { colors, useLayout } from '@/theme';

/** O app abre na Agenda; sem isto, o roteador escolheria a primeira aba pela própria ordem. */
export const unstable_settings = { anchor: 'agenda' };

const SCREENS = {
  agenda: 'Agenda',
  processos: 'Processos',
  publicacoes: 'Publicações',
  assistente: 'Assistente',
  perfil: 'Meu perfil',
};

/**
 * Abas numa barra de vidro, com os ícones do web, e o menu lateral, com as outras áreas. No iPad deitado, o menu está fixo ao
 * lado da tela, com as abas dentro dele, e a barra não aparece.
 */
export default function TabsLayout() {
  const { docked } = useLayout();
  const tabs = useTabs();
  const items = tabs.map((tab, index) => ({
    ...tab,
    // Sem isto, o VoiceOver leria a posição da aba em inglês.
    spoken: [tab.label, tab.badge && `${tab.badge} a tratar`, `aba ${index + 1} de ${tabs.length}`]
      .filter(Boolean)
      .join(', '),
  }));
  return (
    <SideDrawer menu={<SideMenu />} docked={docked}>
      <CloseOnLeave />
      <TabBarSpace hidden={docked}>
        <Tabs
          backBehavior="initialRoute"
          screenListeners={{ tabPress: () => haptics.selection() }}
          screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: colors.background } }}
          tabBar={(props) => (docked ? null : <TabBar {...props} items={items} />)}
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

/**
 * Um aviso tocado ou um link pode trocar de tela com o menu aberto: ele se recolhe junto. Só a pesquisa o deixa aberto,
 * porque cresce de dentro dele e, na volta, encolhe para lá.
 */
function CloseOnLeave() {
  const drawer = useSideDrawer();
  const pathname = usePathname();
  /** Tela de baixo do menu, a que a pesquisa devolve. */
  const under = useRef(pathname);
  const close = drawer?.close;
  useEffect(() => {
    if (pathname === SEARCH || pathname === under.current) return;
    under.current = pathname;
    close?.();
  }, [pathname, close]);
  return null;
}

const SEARCH = '/busca';
