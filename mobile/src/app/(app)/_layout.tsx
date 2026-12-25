import { router, Stack } from 'expo-router';
import { useNavigationState } from 'expo-router/react-navigation';
import { useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { HeaderButton, modalOptions, stackHeaderOptions } from '@/components/Header';
import { RaisedScreen } from '@/components/Surface';
import { AppBackground } from '@/features/notificacoes/AppBackground';
import { useMe } from '@/lib/auth';
import { goBack } from '@/lib/navigation';
import { identityOf } from '@/lib/session';

export const unstable_settings = { anchor: '(abas)' };

const isSheet = (route: string) => route.includes('(folha)');
const isFullScreen = (route: string) => route.includes('(cheia)');
const isModal = (route: string) => isSheet(route) || isFullScreen(route);

/**
 * Pilha de dentro do app: as abas embaixo e, por cima, os detalhes, com o gesto de voltar do iPhone. As telas da pasta
 * `(folha)` de cada área abrem em folha (formulários e escolhas longas) e as da pasta `(cheia)`, na tela inteira.
 *
 * Trocou o escritório, a pilha recomeça na Agenda: os detalhes, os filtros e o que estava digitado eram do anterior.
 */
export default function AppLayout() {
  const identity = identityOf(useMe());
  const opened = useRef(identity);
  useEffect(() => {
    if (opened.current === identity) return;
    opened.current = identity;
    router.dismissTo('/agenda');
  }, [identity]);
  return (
    <>
      <Stack
        key={identity}
        screenOptions={({ route }) => ({
          ...stackHeaderOptions,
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
            <>
              {!isModal(route.name) && <CloseAboveModal route={route.key} />}
              {children}
            </>
          )
        }
      >
        <Stack.Screen name="(abas)" options={{ headerShown: false, title: 'Voltar' }} />
      </Stack>
      <AppBackground />
    </>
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

const styles = StyleSheet.create({ fill: { flex: 1 } });
