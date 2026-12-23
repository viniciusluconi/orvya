import { StyleSheet, View } from 'react-native';
import { Badge } from '@/components/Badge';
import { Button } from '@/components/Button';
import { Card } from '@/components/Card';
import { Skeleton } from '@/components/Loading';
import { EmptyState, QueryView } from '@/components/States';
import { Text } from '@/components/Text';
import { api } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { useCursorList, type CursorPage } from '@/lib/lists';
import { space } from '@/theme';
import { CardRow } from './cards';
import { openConsultation } from './links';

interface MatterConsultation {
  id: string;
  subject: string;
  status: 'ACTIVE' | 'CLOSED';
  lastNoteAt: string | null;
}

/** Atendimentos do processo, inclusive os encerrados: a API só os traz quando pedidos. */
export function ConsultationsCard({ matterId }: { matterId: string }) {
  const { query, items, loadMore } = useCursorList<MatterConsultation>({
    queryKey: ['consultations', 'matter', matterId],
    fetchPage: (cursor, signal) =>
      api.get<CursorPage<MatterConsultation>>(
        '/consultations',
        { matterId, status: 'ALL', limit: 10, cursor },
        { signal },
      ),
  });
  return (
    <Card title="Atendimentos" flush>
      <QueryView
        query={query}
        compact
        loading={
          <View style={styles.loading}>
            <Skeleton width="70%" height={14} />
            <Skeleton width="50%" height={12} />
          </View>
        }
        isEmpty={() => items.length === 0}
        empty={<EmptyState compact illustration="consultations" title="Nenhum atendimento vinculado" />}
      >
        {() => (
          <>
            {items.map((item, index) => {
              const last = item.lastNoteAt
                ? `Último registro em ${dateTime(item.lastNoteAt)}`
                : 'Sem registros';
              const closed = item.status === 'CLOSED';
              return (
                <CardRow
                  key={item.id}
                  last={index === items.length - 1}
                  onPress={() => openConsultation(item.id)}
                  accessibilityLabel={[item.subject, last, closed && 'Encerrado'].filter(Boolean).join(', ')}
                  trailing={closed && <Badge>Encerrado</Badge>}
                >
                  <Text tone="primary">{item.subject}</Text>
                  <Text variant="small" tone="muted">
                    {last}
                  </Text>
                </CardRow>
              );
            })}
            {query.hasNextPage && (
              <Button
                title="Mostrar mais atendimentos"
                variant="link"
                size="sm"
                loading={query.isFetchingNextPage}
                onPress={query.isFetchNextPageError ? () => void query.fetchNextPage() : loadMore}
                style={styles.more}
              />
            )}
          </>
        )}
      </QueryView>
    </Card>
  );
}

const styles = StyleSheet.create({
  loading: { gap: space.md, paddingHorizontal: space.xl },
  more: { alignSelf: 'flex-start', marginLeft: space.md },
});
