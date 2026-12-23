import { useState } from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import { RECURRENCE_LABEL, RECURRENCE_RULES } from '@orvya/shared';
import { Button } from '@/components/Button';
import { useToday } from '@/components/Calendar';
import { DateField } from '@/components/DateFields';
import { Field, RadioGroup } from '@/components/Field';
import { MenuGroup, MenuRow, SwitchRow } from '@/components/Row';
import { Sheet } from '@/components/Sheet';
import { date } from '@/lib/format';
import { space } from '@/theme';
import type { RecurrenceRule } from './types';

/** "Dia inteiro" e a repetição do evento. Só o primeiro evento da série define a repetição. */
export function EventOptions({
  allDay,
  rule,
  until,
  series,
  onAllDay,
  onRecurrence,
}: {
  allDay: boolean;
  rule: RecurrenceRule | null;
  until: string | null;
  /** `start`, o primeiro evento de uma série que já existe; `follower`, uma das datas seguintes. */
  series: 'start' | 'follower' | null;
  onAllDay: (allDay: boolean) => void;
  onRecurrence: (rule: RecurrenceRule | null, until: string | null) => void;
}) {
  const [opening, setOpening] = useState(0);
  const [open, setOpen] = useState(false);
  const follower = series === 'follower';
  const text = rule ? `${RECURRENCE_LABEL[rule]}${until ? ` até ${date(until)}` : ''}` : 'Não se repete';
  return (
    <>
      <MenuGroup>
        <SwitchRow label="Dia inteiro" value={allDay} onChange={onAllDay} />
        <MenuRow
          icon="repeat"
          label="Repetição"
          description={follower ? `${text}. Definida no primeiro evento da série.` : text}
          disabled={follower}
          hideArrow={follower}
          last
          onPress={() => {
            setOpening((current) => current + 1);
            setOpen(true);
          }}
        />
      </MenuGroup>
      <RecurrenceSheet
        key={opening}
        open={open}
        rule={rule}
        until={until}
        started={series === 'start'}
        onClose={() => setOpen(false)}
        onApply={onRecurrence}
      />
    </>
  );
}

function RecurrenceSheet({
  open,
  rule,
  until,
  started,
  onClose,
  onApply,
}: {
  open: boolean;
  rule: RecurrenceRule | null;
  until: string | null;
  /** A série já tem datas criadas. */
  started: boolean;
  onClose: () => void;
  onApply: (rule: RecurrenceRule | null, until: string | null) => void;
}) {
  const today = useToday();
  const [chosen, setChosen] = useState<RecurrenceRule>(rule ?? 'WEEKLY');
  const [end, setEnd] = useState(until);
  const finish = (next: RecurrenceRule | null) => {
    onApply(next, next && end);
    onClose();
  };
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Repetição do evento"
      description={
        started
          ? 'As datas que já estão na agenda não mudam.'
          : 'As próximas datas aparecem na agenda até 90 dias à frente.'
      }
      footer={
        <>
          {rule && (
            <Button
              title="Não repetir"
              variant="dangerSoft"
              size="lg"
              style={styles.fill}
              onPress={() => finish(null)}
            />
          )}
          <Button title="Aplicar" size="lg" style={styles.fill} onPress={() => finish(chosen)} />
        </>
      }
    >
      <ScrollView contentContainerStyle={styles.sheet}>
        <Field label="Repete">
          <RadioGroup
            value={chosen}
            onChange={setChosen}
            options={RECURRENCE_RULES.map((value) => ({ value, label: RECURRENCE_LABEL[value] }))}
          />
        </Field>
        <DateField
          label="Termina"
          value={end}
          onChange={setEnd}
          min={today}
          clearable
          placeholder="Sem data para terminar"
          hint="Sem data, a repetição não tem fim."
        />
      </ScrollView>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  sheet: { gap: space.xl, paddingHorizontal: space.lg, paddingBottom: space.sm },
});
