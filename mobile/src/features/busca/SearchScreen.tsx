import { Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Button, IconButton } from '@/components/Button';
import { SearchField } from '@/components/Field';
import { Icon, type IconName } from '@/components/Icon';
import { Row } from '@/components/Row';
import { GroupedList } from '@/components/Screen';
import { EmptyState } from '@/components/States';
import { Tabs } from '@/components/Tabs';
import { Text } from '@/components/Text';
import { spoken } from '@/features/contatos/labels';
import { plural } from '@/lib/format';
import { openAppLink } from '@/lib/links';
import { colors, hairline, size, space } from '@/theme';
import { useRecentSearches, useSearch } from './queries';
import { canSearch, groupResults, highlight, subtitleOf, type ResultGroup } from './rules';
import { TYPES, type SearchResult, type SearchType } from './types';

const TABS = [{ value: 'all' as const, label: 'Todos', icon: 'search' as const }, ...TYPES];
const ICON = Object.fromEntries(TYPES.map(({ value, icon }) => [value, icon])) as Record<
  SearchType,
  IconName
>;

/** Pesquisa em todo o escritório: processos, contatos, atendimentos e atividades. */
export function SearchScreen() {
  const { q } = useLocalSearchParams<{ q?: string }>();
  const [term, setTerm] = useState(q?.trim() ?? '');
  const [type, setType] = useState<SearchType | 'all'>('all');
  const recent = useRecentSearches();
  const query = useSearch(term, type);
  const ready = canSearch(term);
  // Ao trocar de aba, o que já se sabe do tipo aparece enquanto a lista completa dele não chega.
  const results = ready ? (query.data ?? []).filter((result) => type === 'all' || result.type === type) : [];
  const waiting = query.isPlaceholderData;

  const open = (result: SearchResult) => {
    recent.add(term);
    openAppLink(result.link);
  };
  const sections: ResultGroup[] =
    type === 'all'
      ? groupResults(results)
      : results.length
        ? [{ key: type, title: '', data: results, more: false }]
        : [];

  return (
    <View style={styles.screen}>
      <Stack.Screen options={{ title: 'Pesquisar no escritório' }} />
      <View style={styles.field}>
        <SearchField value={term} onSearch={setTerm} autoFocus={!q} />
      </View>
      {ready && <Tabs items={TABS} value={type} onChange={setType} />}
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
          renderItem={(result) => <ResultRow result={result} term={term} onPress={() => open(result)} />}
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
        <RecentSearches recent={recent} onChoose={setTerm} />
      )}
    </View>
  );
}

/** Título do grupo, com "Ver todos" quando há mais do que cabe nele. Na aba de um tipo só, o título é a própria aba. */
function GroupHeader({ title, onMore }: { title: string; onMore?: () => void }) {
  if (!title) return <></>;
  return (
    <View style={styles.group}>
      <Text variant="strong" accessibilityRole="header" style={styles.fill}>
        {title}
      </Text>
      {onMore && (
        <Button
          title="Ver todos"
          accessibilityLabel={`Ver todos: ${title}`}
          variant="link"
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
      leading={<Icon name={ICON[result.type]} size={20} color={colors.muted} />}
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

function RecentSearches({
  recent,
  onChoose,
}: {
  recent: ReturnType<typeof useRecentSearches>;
  onChoose: (term: string) => void;
}) {
  if (!recent.terms.length)
    return (
      <EmptyState
        compact
        illustration="search"
        title="O que você procura?"
        description="Busque por processo, contato, atendimento, tarefa ou prazo."
      />
    );
  return (
    <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
      <View style={styles.group}>
        <Text variant="strong" accessibilityRole="header" style={styles.fill}>
          Pesquisas recentes
        </Text>
        <Button title="Limpar" variant="link" size="sm" onPress={recent.clear} style={styles.more} />
      </View>
      {recent.terms.map((term) => (
        <View key={term} style={styles.recent}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Pesquisar ${term} de novo`}
            onPress={() => onChoose(term)}
            style={({ pressed }) => [styles.recentTerm, pressed && { backgroundColor: colors.pressed }]}
          >
            <Icon name="history" size={20} color={colors.muted} />
            <Text numberOfLines={1} style={styles.fill}>
              {term}
            </Text>
          </Pressable>
          <IconButton
            icon="times"
            label={`Remover ${term} das pesquisas recentes`}
            color={colors.muted}
            iconSize={16}
            onPress={() => recent.remove(term)}
          />
        </View>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  fill: { flex: 1 },
  field: { paddingHorizontal: space.lg, paddingVertical: space.md },
  waiting: { opacity: 0.6 },
  count: { paddingHorizontal: space.lg, paddingTop: space.md, paddingBottom: space.xs },
  group: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 40,
    paddingLeft: space.lg,
    paddingRight: space.sm,
    paddingTop: space.md,
    paddingBottom: space.xs,
    borderBottomWidth: hairline,
    borderBottomColor: colors.border,
    backgroundColor: colors.background,
  },
  more: { minHeight: 28, paddingVertical: 0 },
  recent: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingRight: space.sm,
    borderBottomWidth: hairline,
    borderBottomColor: colors.border,
  },
  recentTerm: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: size.touch + 4,
    paddingLeft: space.lg,
  },
});
