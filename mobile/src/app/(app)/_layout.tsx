import { Stack } from 'expo-router';
import { HeaderButton, modalOptions, stackHeaderOptions } from '@/components/Header';
import { AppBackground } from '@/features/notificacoes/AppBackground';
import { goBack } from '@/lib/navigation';

export const unstable_settings = { anchor: '(abas)' };

const SHEET = /\(folha\)/;
const FULL_SCREEN = /\(cheia\)/;

interface StackRoute {
  key?: string;
  name: string;
}

function presentationOf(route: StackRoute, opened: StackRoute[]) {
  if (SHEET.test(route.name)) return modalOptions;
  if (FULL_SCREEN.test(route.name)) return { presentation: 'fullScreenModal' as const };
  // Aberta de dentro de uma folha, uma tela comum também vira folha no iPhone, e ali não existe o botão de voltar.
  const below = opened.slice(
    0,
    opened.findIndex((other) => other.key === route.key),
  );
  if (!below.some((other) => SHEET.test(other.name) || FULL_SCREEN.test(other.name))) return null;
  return { headerLeft: () => <HeaderButton title="Fechar" onPress={goBack} /> };
}

/**
 * Pilha de dentro do app: as abas embaixo e, por cima, os detalhes, com o gesto de voltar do iPhone. As telas da pasta
 * `(folha)` de cada área abrem em folha (formulários e escolhas longas) e as da pasta `(cheia)`, na tela inteira.
 */
export default function AppLayout() {
  return (
    <>
      <Stack
        screenOptions={({ route, navigation }) => ({
          ...stackHeaderOptions,
          ...presentationOf(route, navigation.getState()?.routes ?? []),
        })}
      >
        <Stack.Screen name="(abas)" options={{ headerShown: false, title: 'Voltar' }} />
      </Stack>
      <AppBackground />
    </>
  );
}
