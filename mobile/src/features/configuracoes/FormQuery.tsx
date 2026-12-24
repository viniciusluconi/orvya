import type { UseQueryResult } from '@tanstack/react-query';
import { Stack } from 'expo-router';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { HeaderButton } from '@/components/Header';
import { Skeleton } from '@/components/Loading';
import { ErrorState } from '@/components/States';
import { Page } from '@/components/Surface';
import { goBack } from '@/lib/navigation';
import { size, space } from '@/theme';

/** Formulário que abre com dados do servidor: até eles chegarem, a folha já tem o título, o "Cancelar" e o carregando. */
export function FormQuery<T>({
  title,
  query,
  children,
}: {
  title: string;
  query: Pick<UseQueryResult<T>, 'data' | 'error' | 'refetch'>;
  children: (data: T) => ReactNode;
}) {
  if (query.data !== undefined) return children(query.data);
  return (
    <Page>
      <Stack.Screen
        options={{ title, headerLeft: () => <HeaderButton title="Cancelar" onPress={goBack} /> }}
      />
      {query.error ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      ) : (
        <FieldsSkeleton />
      )}
    </Page>
  );
}

function FieldsSkeleton() {
  return (
    <View
      style={styles.fields}
      accessible
      accessibilityLabel="Carregando"
      accessibilityState={{ busy: true }}
    >
      {[28, 40, 24, 34].map((width) => (
        <View key={width} style={styles.field}>
          <Skeleton width={`${width}%`} height={14} />
          <Skeleton height={size.touch} />
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  fields: {
    gap: space.xl,
    width: '100%',
    maxWidth: size.content,
    alignSelf: 'center',
    padding: space.lg,
  },
  field: { gap: space.sm },
});
