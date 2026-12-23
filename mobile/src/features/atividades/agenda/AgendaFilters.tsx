import { StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { Checkbox, Field, RadioGroup } from '@/components/Field';
import { MultiSelectField } from '@/components/Select';
import { FilterSheet, type AppliedFilter } from '@/components/Toolbar';
import { useMemberOptions } from '@/features/comum/fields';
import { useMembers } from '@/features/comum/lookups';
import { useMe } from '@/lib/auth';
import { activityColors, radius, space } from '@/theme';
import { CLEARED, ROLES, STATUSES, TYPES, type AgendaFilters, type AgendaState } from './rules';
import type { Agenda } from './useAgenda';

/** Liga ou desliga um item, mantendo a ordem da tela. */
const toggled = <T,>(all: readonly T[], chosen: T[], item: T, on: boolean) =>
  all.filter((other) => (other === item ? on : chosen.includes(other)));

/** "Filtrar": pessoas, atribuição, tipos e situação numa folha só. No web são dois painéis, "Filtrar" e "Exibir". */
export function AgendaFilterSheet({
  open,
  onClose,
  filters,
  onApply,
}: {
  open: boolean;
  onClose: () => void;
  filters: AgendaFilters;
  onApply: (filters: AgendaFilters) => void;
}) {
  const me = useMe();
  const people = useMemberOptions();
  return (
    <FilterSheet
      open={open}
      onClose={onClose}
      title="Filtros da agenda"
      initial={filters}
      cleared={CLEARED}
      onApply={(next) =>
        onApply({
          ...next,
          // Nenhuma opção marcada vale por todas, como no web.
          roles: next.people.length && next.roles.length ? next.roles : CLEARED.roles,
          types: next.types.length ? next.types : CLEARED.types,
        })
      }
    >
      {(draft, change) => (
        <>
          <MultiSelectField
            label="Pessoas"
            placeholder="Todas as pessoas"
            value={draft.people}
            onChange={(chosen) => change({ people: chosen })}
            options={people}
            extra={
              (draft.people.length !== 1 || draft.people[0] !== me.user.id) && (
                <Button
                  title="Só eu"
                  variant="link"
                  size="sm"
                  onPress={() => change({ people: [me.user.id] })}
                />
              )
            }
          />
          {draft.people.length > 0 && (
            <Field label="Atribuição">
              <View style={styles.options}>
                {ROLES.map(({ value, label }) => (
                  <Checkbox
                    key={value}
                    label={label}
                    checked={draft.roles.includes(value)}
                    onChange={(on) => change({ roles: toggled(CLEARED.roles, draft.roles, value, on) })}
                  />
                ))}
              </View>
            </Field>
          )}
          <Field label="Tipos de atividade">
            <View style={styles.options}>
              {TYPES.map(({ value, label }) => (
                <View key={value} style={styles.type}>
                  <View style={styles.fill}>
                    <Checkbox
                      label={label}
                      checked={draft.types.includes(value)}
                      onChange={(on) => change({ types: toggled(CLEARED.types, draft.types, value, on) })}
                    />
                  </View>
                  <View style={[styles.color, { backgroundColor: activityColors[value] }]} />
                </View>
              ))}
            </View>
          </Field>
          <Field label="Status">
            <RadioGroup value={draft.status} onChange={(status) => change({ status })} options={STATUSES} />
          </Field>
        </>
      )}
    </FilterSheet>
  );
}

/** Quantos filtros diferem do padrão. */
export const filterCount = ({ people, types, status }: AgendaFilters) =>
  [people.length > 0, types.length < CLEARED.types.length, status !== CLEARED.status].filter(Boolean).length;

/** Filtros em vigor, com os textos do web e o que cada X desfaz. */
export function useAppliedFilters({ state, go, choose }: Agenda): AppliedFilter[] {
  const me = useMe();
  const { all } = useMembers();
  const { filters, overdue } = state;
  const applied: AppliedFilter[] = [];
  const names = filters.people.map((id) =>
    id === me.user.id ? 'eu' : (all.find((member) => member.userId === id)?.name ?? 'pessoa removida'),
  );
  const change = (patch: Partial<AgendaFilters>, rest: Partial<AgendaState> = {}) =>
    choose({ filters: { ...filters, ...patch }, ...rest });
  if (names.length)
    applied.push({
      key: 'people',
      label: `Pessoas: ${names.join() === 'eu' ? 'minhas atribuições' : names.join(', ')}`,
      onRemove: () => change({ people: [], roles: CLEARED.roles }),
    });
  if (filters.types.length < CLEARED.types.length)
    applied.push({
      key: 'types',
      label: `Exibir: ${TYPES.filter((type) => filters.types.includes(type.value))
        .map((type) => type.label)
        .join(', ')}`,
      onRemove: () => change({ types: CLEARED.types }),
    });
  if (overdue)
    applied.push({ key: 'overdue', label: 'Situação: Atrasadas', onRemove: () => go({ overdue: false }) });
  else if (filters.status !== 'ALL')
    applied.push({
      key: 'status',
      label: `Situação: ${STATUSES.find((status) => status.value === filters.status)!.label}`,
      onRemove: () => change({ status: 'ALL' }),
    });
  return applied;
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  options: { gap: space.lg },
  type: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  color: { width: 20, height: 8, borderRadius: radius.pill },
});
