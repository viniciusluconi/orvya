import { Stack, useLocalSearchParams } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { EmptyState } from '@/components/States';
import { colors } from '@/theme';
import { HistoryPanel, type HistoryEntity } from './HistoryPanel';

const ENTITIES: HistoryEntity[] = ['CONTACT', 'MATTER', 'CONSULTATION', 'ENTRY'];

/** "Histórico de alterações" de um registro, aberto pelo menu dele: `/historico?registro=MATTER&id=…&titulo=…`. */
export function HistoryScreen() {
  const { registro, id, titulo } = useLocalSearchParams<{
    registro?: string;
    id?: string;
    titulo?: string;
  }>();
  const entity = ENTITIES.find((name) => name === registro);
  return (
    <View style={styles.screen}>
      <Stack.Screen options={{ title: 'Histórico de alterações' }} />
      {entity && id ? (
        <HistoryPanel entity={entity} id={id} title={titulo} />
      ) : (
        <EmptyState
          illustration="not-found"
          title="Registro não encontrado"
          description="Ele pode ter sido excluído ou não estar disponível para você."
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
});
