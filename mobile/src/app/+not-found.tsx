import { router, Stack } from 'expo-router';
import { EmptyState } from '@/components/States';
import { useAuthState, viewOf } from '@/lib/auth';

/** Primeira tela de cada situação do acesso. */
const HOME = {
  app: '/agenda',
  signedOut: '/entrar',
  restricted: '/acesso-restrito',
  opening: '/',
} as const;

/** Endereço que o app não conhece, vindo de um atalho antigo ou de fora. */
export default function NotFoundScreen() {
  const view = viewOf(useAuthState());
  return (
    <>
      <Stack.Screen options={{ title: '', headerShown: true }} />
      <EmptyState
        illustration="not-found"
        title="Página não encontrada"
        description="Este endereço não existe no app."
        action={{ label: 'Voltar ao começo', onPress: () => router.replace(HOME[view]) }}
      />
    </>
  );
}
