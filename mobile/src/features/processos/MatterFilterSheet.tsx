import {
  INSTANCE_LABEL,
  INSTANCES,
  LAST_MOVEMENT_KIND_LABEL,
  LAST_MOVEMENT_KINDS,
  MATTER_TYPE_LABEL,
  MONITOR_STATUSES,
} from '@orvya/shared';
import { Pressable, StyleSheet, View } from 'react-native';
import { useToday } from '@/components/Calendar';
import { DateRangeField } from '@/components/DateFields';
import { Checkbox, Field, RadioGroup } from '@/components/Field';
import { SelectField } from '@/components/Select';
import { Text } from '@/components/Text';
import { FilterSheet } from '@/components/Toolbar';
import { MemberField, RecordField } from '@/features/comum/fields';
import { useTeams } from '@/features/comum/lookups';
import { TagsFilterField } from '@/features/etiquetas/Tags';
import { haptics } from '@/lib/haptics';
import { colors, radius, space } from '@/theme';
import { MONITOR_LABEL, NO_FILTERS, periodOf, PERIODS, settlePeriod, type MatterFilters } from './filters';
import { useContactName } from './useContactName';

const TYPES = [
  { value: 'ALL', label: 'Todos' },
  { value: 'LAWSUIT', label: MATTER_TYPE_LABEL.LAWSUIT },
  { value: 'CASE', label: MATTER_TYPE_LABEL.CASE },
] as const;

/** Filtros dos processos. A situação, a pesquisa e a ordem ficam fora da folha e não mudam com "Limpar". */
export function MatterFilterSheet({
  open,
  onClose,
  filters,
  onApply,
}: {
  open: boolean;
  onClose: () => void;
  filters: MatterFilters;
  onApply: (filters: MatterFilters) => void;
}) {
  return (
    <FilterSheet
      open={open}
      onClose={onClose}
      initial={filters}
      cleared={{ ...NO_FILTERS, status: filters.status, q: filters.q }}
      onApply={(next) => onApply(settlePeriod(next))}
    >
      {(draft, change) => (
        <>
          <Field label="Tipo">
            <RadioGroup
              inline
              value={draft.type}
              options={[...TYPES]}
              onChange={(type) => change({ type })}
            />
          </Field>
          <Checkbox
            label="Importantes"
            checked={!!draft.important}
            onChange={(checked) => change({ important: checked || null })}
          />
          <SelectField
            label="Grau"
            value={draft.instances[0] ?? null}
            clearLabel="Todos"
            options={INSTANCES.filter((instance) => instance !== 'OTHER').map((instance) => ({
              value: instance,
              label: INSTANCE_LABEL[instance],
            }))}
            onChange={(instance) => change({ instances: instance ? [instance] : [] })}
          />
          <PeriodFields
            value={draft.lastMovement ?? null}
            onChange={(lastMovement) => change({ lastMovement })}
          />
          <MemberField
            label="Responsável"
            value={draft.responsibleIds[0] ?? null}
            clearLabel="Todos"
            onChange={(id) =>
              // Com uma pessoa escolhida, "Sem responsável" não traria nenhum processo.
              change({ responsibleIds: id ? [id] : [], unassigned: id ? null : draft.unassigned })
            }
          />
          <ClientField
            value={draft.clientIds[0] ?? null}
            onChange={(id) => change({ clientIds: id ? [id] : [] })}
          />
          <TeamField value={draft.teamId ?? null} onChange={(teamId) => change({ teamId })} />
          <Field label="Vínculo com o tribunal">
            <View style={styles.options}>
              {MONITOR_STATUSES.map((status) => (
                <Checkbox
                  key={status}
                  label={MONITOR_LABEL[status]}
                  checked={draft.monitorStatus.includes(status)}
                  onChange={(checked) =>
                    change({
                      monitorStatus: checked
                        ? [...draft.monitorStatus, status]
                        : draft.monitorStatus.filter((other) => other !== status),
                    })
                  }
                />
              ))}
            </View>
          </Field>
          <TagsFilterField value={draft.tagIds} onChange={(tagIds) => change({ tagIds })} />
        </>
      )}
    </FilterSheet>
  );
}

type Period = NonNullable<MatterFilters['lastMovement']>;

/** O que contar e entre quais dias, com os atalhos do web. */
function PeriodFields({
  value,
  onChange,
}: {
  value: Period | null;
  onChange: (value: Period | null) => void;
}) {
  const today = useToday();
  const period: Period = value ?? { kind: 'LAST_MOVEMENT', from: null, to: null };
  const set = (patch: Partial<Period>) => onChange({ ...period, ...patch });
  return (
    <View style={styles.period}>
      <SelectField
        label="Período"
        value={period.kind}
        options={LAST_MOVEMENT_KINDS.map((kind) => ({ value: kind, label: LAST_MOVEMENT_KIND_LABEL[kind] }))}
        onChange={(kind) => kind && set({ kind })}
      />
      <View style={styles.presets} accessibilityLabel="Defina o período">
        {PERIODS.map(({ label, days }) => {
          const range = periodOf(days, today);
          const selected = period.from === range.from && period.to === range.to;
          return (
            <Pressable
              key={label}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              hitSlop={{ top: 6, bottom: 6 }}
              onPress={() => {
                haptics.selection();
                set(range);
              }}
              style={[styles.preset, selected && styles.presetSelected]}
            >
              <Text tone={selected ? 'inverse' : 'default'} maxFontSizeMultiplier={1.2}>
                {label}
              </Text>
            </Pressable>
          );
        })}
      </View>
      <DateRangeField
        label="Entre os dias"
        from={period.from ?? null}
        to={period.to ?? null}
        onChange={set}
      />
    </View>
  );
}

function ClientField({ value, onChange }: { value: string | null; onChange: (id: string | null) => void }) {
  const { nameOf, remember } = useContactName(value);
  return (
    <RecordField
      type="contact"
      label="Cliente"
      placeholder="Digite o nome do cliente"
      clearable
      value={value ? { id: value, label: nameOf(value) || 'Cliente' } : null}
      onChange={(item) => {
        if (item) remember(item);
        onChange(item?.id ?? null);
      }}
    />
  );
}

/** Equipe que tem acesso ao processo. Escritório sem equipes não tem o que filtrar. */
function TeamField({ value, onChange }: { value: string | null; onChange: (id: string | null) => void }) {
  const teams = useTeams();
  if (!teams.all.length) return null;
  return (
    <SelectField
      label="Equipe"
      value={value}
      clearLabel="Todas"
      options={teams.all.map((team) => ({ value: team.id, label: team.name }))}
      onChange={onChange}
    />
  );
}

const styles = StyleSheet.create({
  options: { gap: space.lg, paddingTop: space.xs },
  period: { gap: space.md },
  presets: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  preset: {
    minHeight: 32,
    justifyContent: 'center',
    paddingHorizontal: space.md,
    borderRadius: radius.pill,
    backgroundColor: colors.neutral,
  },
  presetSelected: { backgroundColor: colors.primary },
});
