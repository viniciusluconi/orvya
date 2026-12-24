import { router, type ErrorBoundaryProps } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { colors, space } from '@/theme';
import { Button } from './Button';
import { EmptyState } from './States';

/** No lugar de uma tela que falhou ao ser desenhada: o resto do app continua, com a barra e as abas. */
export function ScreenError({ retry }: ErrorBoundaryProps) {
  return (
    <View style={styles.screen}>
      <EmptyState
        illustration="error"
        title="Algo deu errado nesta tela"
        description="Tente de novo. Se continuar, volte à Agenda ou feche e abra o app."
        action={{ label: 'Tentar novamente', onPress: () => void retry() }}
      />
      <Button title="Ir para a Agenda" variant="neutral" hug onPress={() => router.dismissTo('/agenda')} />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, paddingBottom: space.xxl, backgroundColor: colors.background },
});
