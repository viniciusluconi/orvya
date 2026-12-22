import { Stack } from 'expo-router';
import { modalOptions, stackHeaderOptions } from '@/components/Header';

export const unstable_settings = { anchor: '(abas)' };

/**
 * Pilha de dentro do app: as abas embaixo e, por cima, os detalhes, com o gesto de voltar do iPhone. As telas da pasta
 * `(folha)` de cada área abrem em folha (formulários e escolhas longas).
 */
export default function AppLayout() {
  return (
    <Stack
      screenOptions={({ route }) => ({
        ...stackHeaderOptions,
        ...(route.name.includes('(folha)') ? modalOptions : null),
      })}
    >
      <Stack.Screen name="(abas)" options={{ headerShown: false, title: 'Voltar' }} />
    </Stack>
  );
}
