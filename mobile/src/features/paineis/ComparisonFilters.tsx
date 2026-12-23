import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useToday } from '@/components/Calendar';
import { DateField } from '@/components/DateFields';
import { SelectField, type LookupItem } from '@/components/Select';
import { FilterSheet, SearchToolbar, type AppliedFilter } from '@/components/Toolbar';
import { RecordsField } from '@/features/comum/fields';
import type { Suggestion } from '@/features/comum/lookups';
import { date } from '@/lib/format';
import { space } from '@/theme';
import { lastDayFrom, RANGES, rangeOf, startingAt, type RangeKey } from './rules';

export interface ComparisonFilters {
  range: RangeKey;
  /** Só valem em "Outro período"; nos prontos, as datas seguem o dia de hoje. */
  from: string;
  to: string;
  people: LookupItem[];
}

export const CLEARED: ComparisonFilters = { range: 'month', from: '', to: '', people: [] };

export const datesOf = ({ range, from, to }: ComparisonFilters, today: string) =>
  range === 'custom' ? { from, to } : rangeOf(range, today);

/** As sugestões misturam pessoas e equipes; o tipo vem em cada item. */
export const isTeam = (item: LookupItem) => (item as Suggestion).kind === 'TEAM';

/** Período e o corte por responsáveis e equipes. */
export function ComparisonFilterBar({
  filters,
  onChange,
}: {
  filters: ComparisonFilters;
  onChange: (filters: ComparisonFilters) => void;
}) {
  const [open, setOpen] = useState(false);
  const today = useToday();
  const applied: AppliedFilter[] = filters.people.map((item) => ({
    key: item.id,
    label: `${isTeam(item) ? 'Equipe' : 'Responsável'}: ${item.label}`,
    onRemove: () => onChange({ ...filters, people: filters.people.filter(({ id }) => id !== item.id) }),
  }));
  if (filters.range !== CLEARED.range)
    applied.unshift({
      key: 'range',
      label: `Período: ${
        filters.range === 'custom'
          ? `${date(filters.from)} a ${date(filters.to)}`
          : RANGES.find(({ value }) => value === filters.range)?.label
      }`,
      onRemove: () => onChange({ ...CLEARED, people: filters.people }),
    });
  return (
    <>
      <SearchToolbar
        filterCount={Number(filters.range !== CLEARED.range) + Number(filters.people.length > 0)}
        onFilter={() => setOpen(true)}
        applied={applied}
      />
      <FilterSheet
        open={open}
        onClose={() => setOpen(false)}
        initial={filters}
        cleared={CLEARED}
        onApply={onChange}
      >
        {(draft, change) => (
          <>
            <SelectField<RangeKey>
              label="Período"
              value={draft.range}
              options={[...RANGES]}
              onChange={(range) => {
                // "Outro período" começa pelas datas que estavam valendo.
                if (range === 'custom') change({ range, ...datesOf(draft, today) });
                else if (range) change({ range, from: '', to: '' });
              }}
            />
            {draft.range === 'custom' && (
              <View style={styles.dates}>
                <DateField
                  label="De"
                  value={draft.from}
                  onChange={(from) => from && change(startingAt(from, draft.to))}
                  style={styles.date}
                />
                <DateField
                  label="Até"
                  value={draft.to}
                  min={draft.from}
                  max={lastDayFrom(draft.from)}
                  onChange={(to) => to && change({ to })}
                  style={styles.date}
                />
              </View>
            )}
            <RecordsField
              type="responsible"
              label="Responsáveis e equipes"
              placeholder="Todo o escritório"
              value={draft.people}
              onChange={(people) => change({ people })}
            />
          </>
        )}
      </FilterSheet>
    </>
  );
}

const styles = StyleSheet.create({
  dates: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
  date: { flexGrow: 1, flexBasis: 140 },
});
