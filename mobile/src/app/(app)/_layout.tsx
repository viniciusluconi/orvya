import { router, Stack } from 'expo-router';
import { useNavigationState } from 'expo-router/react-navigation';
import { useEffect, useRef, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { AreaScreen, backOptions, HeaderButton, modalOptions, stackHeaderOptions } from '@/components/Header';
import { DockedMenu } from '@/components/SideDrawer';
import { RaisedScreen } from '@/components/Surface';
import { MENU_AREAS, SideMenu } from '@/features/menu/SideMenu';
import { AppBackground } from '@/features/notificacoes/AppBackground';
import { useMe } from '@/lib/auth';
import { goBack } from '@/lib/navigation';
import { identityOf } from '@/lib/session';
import { useLayout } from '@/theme';

export const unstable_settings = { anchor: '(abas)' };

const isSheet = (route: string) => route.includes('(folha)');
const isFullScreen = (route: string) => route.includes('(cheia)');
const isModal = (route: string) => isSheet(route) || isFullScreen(route);
const AREA_SCREENS = new Set<string>(MENU_AREAS.flatMap((area) => [area, `${area}/index`]));
const isArea = (route: string) => AREA_SCREENS.has(route);

/**
 * Pilha de dentro do app: as abas embaixo e, por cima, os detalhes, com o gesto de voltar do iPhone. As telas da pasta
 * `(folha)` de cada área abrem em folha (formulários e escolhas longas) e as da pasta `(cheia)`, na tela inteira.
 *
 * No iPad deitado, o menu lateral fica fixo ao lado dela.
 *
 * Trocou o escritório, a pilha recomeça na Agenda: os detalhes, os filtros e o que estava digitado eram do anterior.
 */
export default function AppLayout() {
  const identity = identityOf(useMe());
  const { docked } = useLayout();
  const opened = useRef(identity);
  useEffect(() => {
    if (opened.current === identity) return;
    opened.current = identity;
    router.dismissTo('/agenda');
  }, [identity]);
  return (
    <>
      <View style={styles.window}>
        {docked && (
          <DockedMenu key="menu">
            <SideMenu docked />
          </DockedMenu>
        )}
        <View key="telas" style={styles.fill}>
          <Stack
            key={identity}
            screenOptions={({ route }) => ({
              ...stackHeaderOptions,
              // Ao lado do menu fixo, trocar de área não é entrar numa tela: ela só aparece.
              ...(docked && isArea(route.name) && { animation: 'fade' }),
              ...(isSheet(route.name) && modalOptions),
              ...(isFullScreen(route.name) && { presentation: 'fullScreenModal' }),
            })}
            screenLayout={({ route, children }) =>
              isSheet(route.name) ? (
                // A folha não tem botão de fechar: quem usa o VoiceOver sai com o gesto dele, os dois dedos em Z.
                <View testID="folha" style={styles.fill} onAccessibilityEscape={goBack}>
                  <RaisedScreen>{children}</RaisedScreen>
                </View>
              ) : (
                <Area route={route}>
                  {!isModal(route.name) && <CloseAboveModal route={route.key} />}
                  {children}
                </Area>
              )
            }
          >
            <Stack.Screen name="(abas)" options={{ headerShown: false, title: 'Voltar' }} />
          </Stack>
        </View>
      </View>
      <AppBackground />
    </>
  );
}

/**
 * Escolhida no menu fixo, a área fica logo acima das abas e não tem botão de voltar. Aberta de dentro de um registro, ou num
 * iPad que girou para ficar em pé, ela tem.
 */
function Area({ route, children }: { route: { key: string; name: string }; children: ReactNode }) {
  const { docked } = useLayout();
  const first = useNavigationState(({ routes }) => routes[1]?.key === route.key);
  const main = docked && first && isArea(route.name);
  return (
    <AreaScreen value={main}>
      {isArea(route.name) && <Stack.Screen options={backOptions(main)} />}
      {children}
    </AreaScreen>
  );
}

/** Aberta por cima de uma folha, uma tela comum também vira folha no iPhone, e ali não existe o botão de voltar. */
function CloseAboveModal({ route }: { route: string }) {
  const above = useNavigationState(({ routes }) =>
    routes
      .slice(
        0,
        routes.findIndex(({ key }) => key === route),
      )
      .some(({ name }) => isModal(name)),
  );
  if (!above) return null;
  return <Stack.Screen options={{ headerLeft: () => <HeaderButton title="Fechar" onPress={goBack} /> }} />;
}

const styles = StyleSheet.create({
  window: { flex: 1, flexDirection: 'row' },
  fill: { flex: 1 },
});
