import { useState } from 'react';
import { Row, RowText, RowTitle } from '@/components/Row';
import { ListHeader, PagedList } from '@/components/Screen';
import { EmptyState } from '@/components/States';
import { Text } from '@/components/Text';
import { SearchToolbar } from '@/components/Toolbar';
import { suggest, type Suggestion } from '@/features/comum/lookups';
import { useCursorList } from '@/lib/lists';
import { openMatter } from './links';

/** Máximo de itens que a busca do servidor devolve. */
const LIMIT = 50;

/**
 * Processos de um escritório só para consulta. A lista com filtros é recusada pelo servidor nesse modo, e a busca por
 * título, número ou ficha continua disponível: dela se chega ao detalhe.
 */
export function ReadOnlyMatters() {
  const [term, setTerm] = useState('');
  const source = suggest('matter', { limit: String(LIMIT) });
  const list = useCursorList<Suggestion>({
    queryKey: ['matters', 'search', term],
    fetchPage: async (_cursor, signal) => ({ items: await source.load(term, signal), nextCursor: null }),
  });
  return (
    <PagedList
      list={list}
      header={
        <ListHeader>
          <SearchToolbar term={term} onSearch={setTerm} placeholder="Pesquisar processos" />
          {list.items.length >= LIMIT && (
            <Text tone="muted">
              {`Mostrando os ${LIMIT} processos atualizados por último. Pesquise pelo título, número ou ficha para encontrar os outros.`}
            </Text>
          )}
        </ListHeader>
      }
      renderItem={({ id, label, sublabel }) => (
        <Row onPress={() => openMatter(id)} accessibilityLabel={[label, sublabel].filter(Boolean).join(', ')}>
          <RowTitle lines={2}>{label}</RowTitle>
          {!!sublabel && <RowText muted>{sublabel}</RowText>}
        </Row>
      )}
      empty={
        <EmptyState
          illustration="matters"
          title="Nenhum processo encontrado"
          description={term ? 'Verifique o que foi digitado.' : undefined}
        />
      }
    />
  );
}
