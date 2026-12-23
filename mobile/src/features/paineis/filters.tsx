import { useState } from 'react';
import { SelectField, type LookupItem } from '@/components/Select';
import { FilterSheet, SearchToolbar, type AppliedFilter } from '@/components/Toolbar';
import { MembersField, RecordField } from '@/features/comum/fields';
import { useMembers } from '@/features/comum/lookups';
import { PERIODS, type Period } from './rules';

/** Filtros da Gestão estratégica e da Análise de atividades: o período padrão da tela não conta como filtro. */
export interface TeamFilters {
  period: Period;
  people: string[];
}

export function TeamFilterBar({
  filters,
  cleared,
  onChange,
}: {
  filters: TeamFilters;
  cleared: TeamFilters;
  onChange: (filters: TeamFilters) => void;
}) {
  const [open, setOpen] = useState(false);
  const { nameOf } = useMembers();
  const applied: AppliedFilter[] = filters.people.map((id) => ({
    key: id,
    label: `Responsável: ${nameOf(id)}`,
    onRemove: () => onChange({ ...filters, people: filters.people.filter((other) => other !== id) }),
  }));
  if (filters.period !== cleared.period)
    applied.unshift({
      key: 'period',
      label: `Período: ${PERIODS.find(({ value }) => value === filters.period)?.label}`,
      onRemove: () => onChange({ ...filters, period: cleared.period }),
    });
  return (
    <>
      <SearchToolbar
        filterCount={Number(filters.period !== cleared.period) + Number(filters.people.length > 0)}
        onFilter={() => setOpen(true)}
        applied={applied}
      />
      <FilterSheet
        open={open}
        onClose={() => setOpen(false)}
        initial={filters}
        cleared={cleared}
        onApply={onChange}
      >
        {(draft, change) => (
          <>
            <SelectField
              label="Período"
              value={draft.period}
              options={[...PERIODS]}
              onChange={(period) => change({ period: period ?? cleared.period })}
            />
            <MembersField
              label="Responsáveis"
              placeholder="Todos os responsáveis"
              value={draft.people}
              onChange={(people) => change({ people })}
            />
          </>
        )}
      </FilterSheet>
    </>
  );
}

/** Filtro da Visão geral. */
export function ClientFilterBar({
  client,
  onChange,
}: {
  client: LookupItem | null;
  onChange: (client: LookupItem | null) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <SearchToolbar
        filterCount={client ? 1 : 0}
        onFilter={() => setOpen(true)}
        applied={
          client
            ? [{ key: client.id, label: `Cliente: ${client.label}`, onRemove: () => onChange(null) }]
            : []
        }
      />
      <FilterSheet<{ client: LookupItem | null }>
        open={open}
        onClose={() => setOpen(false)}
        initial={{ client }}
        cleared={{ client: null }}
        onApply={(filters) => onChange(filters.client)}
      >
        {(draft, change) => (
          <RecordField
            type="client"
            label="Cliente"
            placeholder="Todos os clientes"
            value={draft.client}
            onChange={(next) => change({ client: next })}
          />
        )}
      </FilterSheet>
    </>
  );
}
