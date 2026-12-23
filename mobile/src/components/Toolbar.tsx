import { useState, type ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { colors, radius, space } from '@/theme';
import { Chip } from './Badge';
import { Button } from './Button';
import { SearchField } from './Field';
import { Icon } from './Icon';
import { PressScale } from './PressScale';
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
    <PressScale
      accessibilityRole="button"
      accessibilityLabel={count ? `${label} (${count})` : label}
      hitSlop={3}
      onPress={onPress}
      style={styles.filter}
      pressedStyle={{ backgroundColor: colors.neutralPressed }}
    >
      <Icon name="filter" size={16} />
      <Text>{label}</Text>
      {count > 0 && (
        <View style={styles.count}>
          <Text variant="tiny" tone="inverse" maxFontSizeMultiplier={1}>
            {String(count)}
          </Text>
        </View>
      )}
    </PressScale>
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
  placeholder,
  filterCount,
  onFilter,
  applied = [],
  children,
}: {
  term?: string;
  onSearch?: (term: string) => void;
  placeholder?: string;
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
          <SearchField value={term ?? ''} onSearch={onSearch} placeholder={placeholder} style={styles.fill} />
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
      action={dirty && <Button title="Limpar" variant="link" size="sm" onPress={() => setDraft(cleared)} />}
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
  filter: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    height: 38,
    paddingLeft: space.md,
    paddingRight: space.lg,
    borderRadius: radius.pill,
    backgroundColor: colors.neutral,
  },
  count: {
    minWidth: 18,
    height: 18,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 9,
    backgroundColor: colors.primary,
  },
  chipBar: { marginHorizontal: -space.lg },
  chips: { gap: space.sm, paddingHorizontal: space.lg },
  filters: { gap: space.xl, paddingHorizontal: space.lg, paddingBottom: space.md },
});
