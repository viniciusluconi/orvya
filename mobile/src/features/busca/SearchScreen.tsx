import { Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { SearchField } from '@/components/Field';
import { Icon, type IconName } from '@/components/Icon';
import { Row } from '@/components/Row';
import { GroupedList } from '@/components/Screen';
import { EmptyState } from '@/components/States';
import { Page, useBackdrop } from '@/components/Surface';
import { Tabs } from '@/components/Tabs';
import { Text } from '@/components/Text';
import { spoken } from '@/features/contatos/labels';
import { plural } from '@/lib/format';
import { openAppLink } from '@/lib/links';
import { column, space } from '@/theme';
import { useSearch } from './queries';
import { canSearch, groupResults, highlight, subtitleOf, type ResultGroup } from './rules';
import { TYPES, type SearchResult, type SearchType } from './types';

const TABS = [{ value: 'all' as const, label: 'Todos' }, ...TYPES];
const ICON = Object.fromEntries(TYPES.map(({ value, icon }) => [value, icon])) as Record<
  SearchType,
  IconName
>;

/** Pesquisa em todo o escritório: processos, contatos, atendimentos e atividades. */
export function SearchScreen() {
  const { q } = useLocalSearchParams<{ q?: string }>();
  const [term, setTerm] = useState(q?.trim() ?? '');
  const [type, setType] = useState<SearchType | 'all'>('all');
  const query = useSearch(term, type);
  const ready = canSearch(term);
  // Ao trocar de aba, o que já se sabe do tipo aparece enquanto a lista completa dele não chega.
  const results = ready ? (query.data ?? []).filter((result) => type === 'all' || result.type === type) : [];
  const waiting = query.isPlaceholderData;

  const sections: ResultGroup[] =
    type === 'all'
      ? groupResults(results)
      : results.length
        ? [{ key: type, title: '', data: results, more: false }]
        : [];

  return (
    <Page>
      <Stack.Screen options={{ title: 'Pesquisar no escritório' }} />
      <View style={styles.field}>
        <SearchField value={term} onSearch={setTerm} autoFocus={!q} />
      </View>
      {ready && <Tabs fixed items={TABS} value={type} onChange={setType} />}
      {ready ? (
        <GroupedList
          sections={sections}
          loading={query.isPending}
          error={query.data ? null : query.error}
          onRefresh={query.refetch}
          contentStyle={waiting && styles.waiting}
          header={
            type === 'all' || !query.data ? undefined : (
              <Text tone="muted" style={styles.count}>
                {waiting
                  ? 'Pesquisando…'
                  : `${plural(results.length, 'resultado', 'resultados')} para “${term}”`}
              </Text>
            )
          }
          renderHeader={({ key, title }) => (
            <GroupHeader
              title={title}
              onMore={
                sections.find((section) => section.key === key)?.more
                  ? () => setType(key as SearchType)
                  : undefined
              }
            />
          )}
          renderItem={(result) => (
            <ResultRow result={result} term={term} onPress={() => openAppLink(result.link)} />
          )}
          empty={
            <EmptyState
              compact
              illustration="search"
              title="Nenhum resultado encontrado"
              description={type === 'all' ? 'Tente outro termo.' : 'Tente outro termo ou outra aba.'}
            />
          }
        />
      ) : term ? (
        <EmptyState
          compact
          illustration="search"
          title="Digite ao menos 2 caracteres"
          description="Ou o número da ficha do processo."
        />
      ) : (
        <EmptyState
          compact
          illustration="search"
          title="O que você procura?"
          description="Busque por processo, contato, atendimento, tarefa ou prazo."
        />
      )}
    </Page>
  );
}

/** Título do grupo, com "Ver todos" quando há mais do que cabe nele. Na aba de um tipo só, o título é a própria aba. */
function GroupHeader({ title, onMore }: { title: string; onMore?: () => void }) {
  const backdrop = useBackdrop();
  if (!title) return <></>;
  return (
    <View style={[styles.group, { backgroundColor: backdrop }]}>
      <Text variant="strong" accessibilityRole="header" style={styles.fill}>
        {title}
      </Text>
      {onMore && (
        <Button
          title="Ver todos"
          accessibilityLabel={`Ver todos: ${title}`}
          variant="neutral"
          size="sm"
          onPress={onMore}
          style={styles.more}
        />
      )}
    </View>
  );
}

function ResultRow({ result, term, onPress }: { result: SearchResult; term: string; onPress: () => void }) {
  const subtitle = subtitleOf(result);
  return (
    <Row
      onPress={onPress}
      accessibilityLabel={spoken([result.title, subtitle].filter(Boolean).join(', '))}
      leading={<Icon name={ICON[result.type]} />}
    >
      <Highlighted text={result.title} term={term} />
      {!!subtitle && <Highlighted text={subtitle} term={term} small />}
    </Row>
  );
}

function Highlighted({ text, term, small }: { text: string; term: string; small?: boolean }) {
  return (
    <Text variant={small ? 'small' : 'body'} tone={small ? 'muted' : 'default'} numberOfLines={2}>
      {highlight(text, term).map((part, index) =>
        part.match ? (
          <Text key={index} variant={small ? 'smallStrong' : 'strong'} tone={small ? 'muted' : 'default'}>
            {part.text}
          </Text>
        ) : (
          part.text
        ),
      )}
    </Text>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  // À frente das abas, que cortariam a sombra do vidro dela.
  field: { ...column, zIndex: 2, paddingHorizontal: space.lg, paddingVertical: space.md },
  waiting: { opacity: 0.6 },
  count: { paddingHorizontal: space.lg, paddingTop: space.md, paddingBottom: space.xs },
  group: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: space.lg,
    paddingTop: space.lg,
    paddingBottom: space.sm,
  },
  // Mais alto que o título, o botão entra no respiro do grupo, que não muda de altura.
  more: { marginVertical: -6 },
});
