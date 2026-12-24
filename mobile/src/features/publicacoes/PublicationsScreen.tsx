import { useQueryClient } from '@tanstack/react-query';
import { router, useFocusEffect, type Href } from 'expo-router';
import { useCallback, useState } from 'react';
import { StyleSheet } from 'react-native';
import { HeaderButton, HeaderIcons } from '@/components/Header';
import { ScrollScreen, TabHeader } from '@/components/Screen';
import { EmptyState } from '@/components/States';
import { Page } from '@/components/Surface';
import { Tabs } from '@/components/Tabs';
import { PublicationsGate } from './access';
import { PublicationsList } from './PublicationsList';
import { useCounts } from './queries';
import { KINDS, type ListContext } from './rules';

const INITIAL: ListContext = { status: 'RECEIVED', kind: 'ALL', q: '', period: 'all' };
/** Leituras do Assistente que aparecem nos cartões. */
const ANALYSES = ['captain', 'publications'];
const openNames = () => router.push('/publicacoes/nomes' as Href);

/** Aba Publicações: o que chegou dos diários oficiais, para tratar uma a uma ou várias de uma vez. */
export function PublicationsScreen() {
  return (
    <Page grouped tab>
      <PublicationsGate header={<TabHeader title="Publicações" />}>
        <Inbox />
      </PublicationsGate>
    </Page>
  );
}

function Inbox() {
  const client = useQueryClient();
  const [filters, setFilters] = useState(INITIAL);
  /** Publicações marcadas; `null` fora do modo de seleção. */
  const [selected, setSelected] = useState<string[] | null>(null);
  const counts = {
    ALL: useCounts('ALL'),
    INTIMATION: useCounts('INTIMATION'),
    PUBLICATION: useCounts('PUBLICATION'),
  };
  const refreshAll = () =>
    Promise.all(
      [['publications'], ANALYSES].map((queryKey) => client.refetchQueries({ queryKey, type: 'active' })),
    );
  // A aba continua montada: ao voltar para ela, busca o que mudou.
  useFocusEffect(
    useCallback(() => {
      void client.refetchQueries({ queryKey: ['publications'], type: 'active', stale: true });
      // Mesmo recentes: a leitura pedida na tela de uma publicação já aparece no cartão dela.
      void client.refetchQueries({ queryKey: ANALYSES, type: 'active' }, { cancelRefetch: false });
    }, [client]),
  );
  const change = (patch: Partial<ListContext>) => {
    setFilters((current) => ({ ...current, ...patch }));
    setSelected(null);
  };
  const all = counts.ALL.data;
  const nothing = !!all && all.RECEIVED + all.ASSIGNED + all.REJECTED === 0;

  return (
    <>
      <TabHeader
        title={selected ? selectionTitle(selected.length) : 'Publicações'}
        actions={
          selected ? (
            <HeaderButton title="Cancelar" onPress={() => setSelected(null)} />
          ) : (
            <HeaderIcons items={[{ icon: 'cog', label: 'Configurar publicações', onPress: openNames }]} />
          )
        }
      />
      {nothing ? (
        <ScrollScreen onRefresh={refreshAll}>
          <EmptyState
            illustration="publications"
            title="Receba e trate as publicações do seu escritório"
            description="Cadastre os nomes a acompanhar nos diários oficiais."
            action={{ label: 'Configurar publicações', onPress: openNames }}
          />
        </ScrollScreen>
      ) : (
        <>
          <Tabs
            fixed
            items={KINDS.map((kind) => ({ ...kind, count: counts[kind.value].data?.RECEIVED }))}
            value={filters.kind}
            onChange={(kind) => change({ kind })}
            style={styles.tabs}
          />
          <PublicationsList
            // Outra aba ou situação é outra lista: começa do topo, sem mostrar por um instante os itens da anterior.
            key={`${filters.kind} ${filters.status}`}
            filters={filters}
            onFilters={change}
            counts={counts[filters.kind].data}
            onRefresh={refreshAll}
            selected={selected}
            onSelected={setSelected}
          />
        </>
      )}
    </>
  );
}

const selectionTitle = (count: number) => {
  if (!count) return 'Selecionar';
  return count === 1 ? '1 selecionada' : `${count} selecionadas`;
};

const styles = StyleSheet.create({
  // Sem fundo: ele cortaria a sombra dos botões do cabeçalho, logo acima.
  tabs: { backgroundColor: 'transparent' },
});
