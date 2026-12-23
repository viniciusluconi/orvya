import { ACTIVITY_TYPE_LABEL, ACTIVITY_TYPES } from '@orvya/shared';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { DateField, TimeField } from '@/components/DateFields';
import { Checkbox, TextField } from '@/components/Field';
import { Icon } from '@/components/Icon';
import { SelectField } from '@/components/Select';
import { Text } from '@/components/Text';
import { MemberField } from '@/features/comum/fields';
import { useMembers } from '@/features/comum/lookups';
import { usePerms } from '@/lib/auth';
import { date } from '@/lib/format';
import { colors, radius, space } from '@/theme';
import { ActivityTypeBadge } from './ActivityTypeBadge';
import { dateLabel, isTimed, type ActivityDraft } from './assign';

/** "Vence em 12/02/2027", "13/01/2027 às 14:30" ou "Sem data": como a atividade vai aparecer na agenda. */
function draftWhen({ type, date: day, time }: ActivityDraft): string {
  if (!day) return 'Sem data';
  if (isTimed(type)) return `${date(day)} às ${time}`;
  return `${type === 'DEADLINE' ? 'Vence em' : 'Até'} ${date(day)}`;
}

/**
 * Atividade a criar: fechada, o que será criado e se vai ser; aberta, os campos. Abre sozinha quando foi escrita à mão ou
 * tem algo a corrigir.
 */
export function ActivityDraftCard({
  draft,
  position,
  errorOf,
  onChange,
  onRemove,
}: {
  draft: ActivityDraft;
  /** Ordem na tela, a partir de 1. */
  position: number;
  errorOf: (field: 'title' | 'date' | 'responsible') => string | undefined;
  onChange: (patch: Partial<ActivityDraft>) => void;
  onRemove: () => void;
}) {
  const perms = usePerms();
  const { nameOf } = useMembers();
  const [editing, setEditing] = useState(draft.added);
  const { type, title, checked } = draft;
  const timed = isTimed(type);
  const invalid = (['title', 'date', 'responsible'] as const).some(errorOf);
  const open = checked && (editing || invalid);
  const summary = `${ACTIVITY_TYPE_LABEL[type]} · ${draftWhen(draft)}`;
  const name = title.trim() || `Atividade ${position}`;

  return (
    <View style={[styles.card, invalid && styles.invalid]}>
      <View style={styles.head}>
        <Checkbox
          checked={checked}
          onChange={(value) => onChange({ checked: value })}
          accessibilityLabel={`Criar ${name}`}
          disabled={!perms.canCreateActivity(type)}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${name}, ${summary}, responsável: ${nameOf(draft.responsibleId)}`}
          accessibilityHint={open ? 'Fecha os campos' : 'Abre os campos para editar'}
          accessibilityState={{ expanded: open, disabled: !checked }}
          disabled={!checked || invalid}
          onPress={() => setEditing(!open)}
          style={({ pressed }) => [styles.summary, !checked && styles.off, pressed && styles.pressed]}
        >
          <ActivityTypeBadge type={type} />
          <View style={styles.text}>
            <Text variant="medium">{name}</Text>
            <Text variant="small" tone={type === 'DEADLINE' ? 'danger' : 'muted'}>
              {summary}
            </Text>
            {!open && (
              <Text variant="small" tone="muted">
                {nameOf(draft.responsibleId)}
              </Text>
            )}
          </View>
          {checked && !invalid && (
            <Icon name={open ? 'angle-up' : 'edit'} size={18} color={open ? colors.muted : colors.primary} />
          )}
        </Pressable>
      </View>
      {open && (
        <View style={styles.fields}>
          <SelectField
            label="Tipo"
            value={type}
            onChange={(value) => value && onChange({ type: value })}
            options={ACTIVITY_TYPES.map((value) => ({
              value,
              label: ACTIVITY_TYPE_LABEL[value],
              disabled: !perms.canCreateActivity(value),
            }))}
          />
          <TextField
            label="Título"
            required
            value={title}
            onChangeText={(value) => onChange({ title: value })}
            maxLength={500}
            error={errorOf('title')}
          />
          <View style={styles.when}>
            <DateField
              label={dateLabel(type)}
              required={type !== 'TASK'}
              value={draft.date}
              onChange={(value) => onChange({ date: value })}
              shortcuts={timed ? 'none' : 'due'}
              clearable={type === 'TASK'}
              error={errorOf('date')}
              style={styles.date}
            />
            {timed && (
              <TimeField
                label="Hora"
                required
                value={draft.time}
                onChange={(value) => value && onChange({ time: value })}
                minuteInterval={5}
                style={styles.time}
              />
            )}
          </View>
          <MemberField
            label="Responsável"
            required
            value={draft.responsibleId}
            onChange={(value) => onChange({ responsibleId: value })}
            error={errorOf('responsible')}
          />
        </View>
      )}
      {!!draft.reason && (
        <Text variant="small" tone="muted">
          {draft.reason}
        </Text>
      )}
      {draft.added && (
        <Button title="Retirar atividade" variant="link" size="sm" onPress={onRemove} style={styles.remove} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: space.md,
    padding: space.lg,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.card,
    borderCurve: 'continuous',
  },
  invalid: { borderColor: colors.danger },
  head: { flexDirection: 'row', gap: space.md },
  summary: { flex: 1, flexDirection: 'row', gap: space.md },
  off: { opacity: 0.5 },
  pressed: { opacity: 0.6 },
  text: { flex: 1, gap: 2 },
  fields: { gap: space.lg },
  when: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
  date: { flexGrow: 3, flexBasis: 150 },
  time: { flexGrow: 1, flexBasis: 96 },
  remove: { alignSelf: 'flex-start', marginLeft: -space.sm },
});
