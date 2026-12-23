import { Stack } from 'expo-router';
import { stackHeaderOptions } from '@/components/Header';

/** Pilha de quem entrou, mas não tem o que abrir no app: a tela que explica o motivo e a exclusão da conta. */
export default function RestrictedLayout() {
  return (
    <Stack screenOptions={stackHeaderOptions}>
      <Stack.Screen name="index" options={{ headerShown: false, title: 'Voltar' }} />
    </Stack>
  );
}
