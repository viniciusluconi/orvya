import { useState, type ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { colors, size, space } from '@/theme';
import { Chip } from './Badge';
import { Button } from './Button';
import { SearchField } from './Field';
import { GlassPressable } from './Glass';
import { Icon } from './Icon';
import { Sheet } from './Sheet';
import { Text } from './Text';

/** Botão "Filtrar" do web, com a quantidade de filtros aplicados. */
export function FilterButton({
  count = 0,
  onPress,
  label = 'Filtrar',
}: {
  count?: number;
  onPress: () => void;
  label?: string;
}) {
  return (
    <GlassPressable
      height={size.control}
      accessibilityRole="button"
      accessibilityLabel={count ? `${label} (${count})` : label}
      onPress={onPress}
      contentStyle={styles.filter}
    >
      <Icon name="filter" />
      <Text variant="medium" style={styles.label}>
        {label}
      </Text>
      {count > 0 && (
        <View style={styles.count}>
          <Text variant="tiny" tone="inverse" maxFontSizeMultiplier={1}>
            {String(count)}
          </Text>
        </View>
      )}
    </GlassPressable>
  );
}

export interface AppliedFilter {
  key: string;
  label: string;
  onRemove: () => void;
}

/** Pesquisa, "Filtrar" e, embaixo, os filtros aplicados. */
export function SearchToolbar({
  term,
  onSearch,
  searchLabel,
  filterCount,
  onFilter,
  applied = [],
  children,
}: {
  term?: string;
  onSearch?: (term: string) => void;
  /** O que se pesquisa, para o VoiceOver (ex.: "Pesquisar contatos"). */
  searchLabel?: string;
  filterCount?: number;
  onFilter?: () => void;
  applied?: AppliedFilter[];
  /** Outros botões da barra. */
  children?: ReactNode;
}) {
  return (
    <View style={styles.toolbar}>
      <View style={styles.row}>
        {onSearch && (
          <SearchField value={term ?? ''} onSearch={onSearch} label={searchLabel} style={styles.fill} />
        )}
        {onFilter && <FilterButton count={filterCount} onPress={onFilter} />}
        {children}
      </View>
      {applied.length > 0 && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chips}
          style={styles.chipBar}
        >
          {applied.map((filter) => (
            <Chip key={filter.key} onRemove={filter.onRemove}>
              {filter.label}
            </Chip>
          ))}
        </ScrollView>
      )}
    </View>
  );
}

/**
 * Filtros numa folha: a pessoa mexe num rascunho, e nada muda na lista até "Aplicar". `initial` são os filtros em vigor e
 * `cleared`, os valores sem filtro.
 */
export function FilterSheet<F extends object>({
  open,
  onClose,
  title = 'Filtrar',
  initial,
  cleared,
  onApply,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title?: string;
  initial: F;
  cleared: F;
  onApply: (filters: F) => void;
  children: (draft: F, change: (patch: Partial<F>) => void) => ReactNode;
}) {
  const [draft, setDraft] = useState(initial);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setDraft(initial);
  }
  const dirty = JSON.stringify(draft) !== JSON.stringify(cleared);
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={title}
      action={
        dirty && <Button title="Limpar" variant="neutral" size="sm" onPress={() => setDraft(cleared)} />
      }
      footer={
        <>
          <Button title="Cancelar" variant="neutral" size="lg" style={styles.fill} onPress={onClose} />
          <Button
            title="Aplicar"
            size="lg"
            style={styles.fill}
            onPress={() => {
              onApply(draft);
              onClose();
            }}
          />
        </>
      }
    >
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.filters}>
        {children(draft, (patch) => setDraft((current) => ({ ...current, ...patch })))}
      </ScrollView>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  toolbar: { gap: space.sm + 2 },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  filter: { flexDirection: 'row', gap: space.sm - 2, paddingHorizontal: space.md + 2 },
  label: { color: colors.action },
  count: {
    minWidth: 20,
    height: 20,
    paddingHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 10,
    backgroundColor: colors.primary,
  },
  // Sem cortar o que passa da faixa, a sombra do vidro aparece inteira.
  chipBar: { marginHorizontal: -space.lg, overflow: 'visible' },
  chips: { gap: space.sm, paddingHorizontal: space.lg },
  filters: { gap: space.xl, paddingHorizontal: space.lg, paddingBottom: space.md },
});
