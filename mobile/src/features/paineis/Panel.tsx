import type { UseQueryResult } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { ScrollScreen } from '@/components/Screen';
import { ErrorState } from '@/components/States';
import { space } from '@/theme';

/** Um painel: filtros, os cartões e, sem os dados, o erro com "Tentar novamente". */
export function Panel<T>({
  query,
  filters,
  children,
}: {
  query: UseQueryResult<T>;
  filters?: ReactNode;
  /** Sem dados ainda, os cartões aparecem carregando. */
  children: (data: T | undefined) => ReactNode;
}) {
  return (
    <ScrollScreen onRefresh={() => query.refetch()}>
      {filters}
      {query.error && !query.data ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      ) : (
        <View style={[styles.cards, query.isPlaceholderData && styles.updating]}>{children(query.data)}</View>
      )}
    </ScrollScreen>
  );
}

const styles = StyleSheet.create({
  cards: { gap: space.lg },
  updating: { opacity: 0.5 },
});
