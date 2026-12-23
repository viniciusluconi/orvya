import type { UseQueryResult } from '@tanstack/react-query';
import { Stack } from 'expo-router';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { HeaderButton } from '@/components/Header';
import { SkeletonCards } from '@/components/Loading';
import { EmptyState, ErrorState } from '@/components/States';
import { usePerms } from '@/lib/auth';
import { goBack } from '@/lib/navigation';
import { colors, space } from '@/theme';

interface Denial {
  title: string;
  description: string;
}

const NO_ACCESS: Denial = {
  title: 'Acesso restrito',
  description: 'Você não tem permissão para fazer lançamentos. Solicite ao administrador do escritório.',
};
const READ_ONLY: Denial = {
  title: 'Escritório em modo somente leitura',
  description: 'No momento, só é possível consultar.',
};

/**
 * Abre o formulário só quando as listas dele (contas, categorias, o próprio lançamento) já chegaram, para os campos nascerem
 * preenchidos. Até lá, a folha tem o título e por onde sair.
 */
export function FormGate({
  title,
  queries,
  denied,
  children,
}: {
  title: string;
  queries: Pick<UseQueryResult, 'data' | 'error' | 'isError' | 'refetch'>[];
  /** Por que este registro não pode ser editado, para quem poderia editar os outros. */
  denied?: Denial;
  children: () => ReactNode;
}) {
  const perms = usePerms();
  const denial = !perms.can('financial.access') ? NO_ACCESS : perms.readOnly ? READ_ONLY : denied;
  const missing = queries.filter((query) => query.data === undefined);
  if (!denial && !missing.length) return children();
  const failed = missing.find((query) => query.isError);
  return (
    <View style={styles.screen}>
      <Stack.Screen
        options={{ title, headerLeft: () => <HeaderButton title="Cancelar" onPress={goBack} /> }}
      />
      {denial ? (
        <EmptyState illustration="lock" {...denial} />
      ) : failed ? (
        <ErrorState error={failed.error} onRetry={() => missing.forEach((query) => void query.refetch())} />
      ) : (
        <View style={styles.loading}>
          <SkeletonCards cards={3} />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  loading: { padding: space.lg },
});
