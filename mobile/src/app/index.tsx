import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button } from '@/components/Button';
import { Loading } from '@/components/Loading';
import { ErrorState } from '@/components/States';
import { useAuth, useAuthState } from '@/lib/auth';
import { confirm } from '@/lib/dialogs';
import { colors, space } from '@/theme';

/** Abertura: conferindo a sessão ou, sem resposta do servidor, a opção de tentar de novo sem perder o acesso. */
export default function OpeningScreen() {
  const state = useAuthState();
  const { retry, forget } = useAuth();
  const insets = useSafeAreaInsets();
  if (state.status !== 'unavailable') return <Loading />;
  const leave = async () => {
    const leaving = await confirm({
      title: 'Sair do Orvya?',
      message: 'Você precisará entrar de novo neste aparelho.',
      confirmLabel: 'Sair',
      destructive: true,
    });
    if (leaving) await forget();
  };
  return (
    <View style={[styles.screen, { paddingBottom: insets.bottom + space.lg }]}>
      <ErrorState error={state.error} title="Não foi possível verificar sua sessão." onRetry={retry} />
      <Button title="Sair" variant="link" onPress={() => void leave()} />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
});
