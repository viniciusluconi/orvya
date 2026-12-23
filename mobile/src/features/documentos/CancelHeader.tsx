import { Stack } from 'expo-router';
import { HeaderButton } from '@/components/Header';
import { goBack } from '@/lib/navigation';

/** Barra de uma folha que ainda não tem o que salvar: escolha do tipo, carregando ou sem acesso. */
export function CancelHeader({
  title,
  label = 'Cancelar',
}: {
  title: string;
  label?: 'Cancelar' | 'Fechar';
}) {
  return (
    <Stack.Screen options={{ title, headerLeft: () => <HeaderButton title={label} onPress={goBack} /> }} />
  );
}
