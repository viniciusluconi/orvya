import type { UseQueryResult } from '@tanstack/react-query';
import { StyleSheet, View } from 'react-native';
import { FormScreen } from '@/components/FormScreen';
import { Skeleton } from '@/components/Loading';
import { EmptyState, ErrorState } from '@/components/States';
import { space } from '@/theme';

/**
 * Formulário que depende de um registro, enquanto ele não chega: a mesma barra e o mesmo botão, com o esqueleto ou a falha
 * no lugar dos campos. `denied` diz por que a pessoa não pode editar o registro que chegou.
 */
export function PendingForm({
  title,
  submitLabel,
  query,
  denied,
}: {
  title: string;
  submitLabel?: string;
  query: Pick<UseQueryResult<unknown>, 'error' | 'isFetching' | 'refetch'>;
  denied?: string;
}) {
  return (
    <FormScreen title={title} submitLabel={submitLabel} disabled onSubmit={() => undefined}>
      {denied ? (
        <EmptyState illustration="lock" title="Sem acesso" description={denied} />
      ) : query.error && !query.isFetching ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      ) : (
        <FormSkeleton />
      )}
    </FormScreen>
  );
}

function FormSkeleton() {
  return (
    <View
      accessible
      accessibilityLabel="Carregando"
      accessibilityState={{ busy: true }}
      style={styles.fields}
    >
      {[96, 132, 72, 116, 88].map((width) => (
        <View key={width} style={styles.field}>
          <Skeleton width={width} height={14} />
          <Skeleton height={44} />
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  fields: { gap: space.lg },
  field: { gap: space.sm },
});
