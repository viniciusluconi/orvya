import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { MonthPicker, PeriodNav, useToday } from '@/components/Calendar';
import { Fade } from '@/components/Screen';
import { Sheet } from '@/components/Sheet';
import { addMonths, monthLabel, monthOf } from '@/lib/calendar';
import { space } from '@/theme';

/** Mês da lista, fixo acima dela: setas para o anterior e o próximo e, no nome do mês, a escolha de qualquer outro. */
export function MonthNav({ month, onChange }: { month: string; onChange: (month: string) => void }) {
  const [choosing, setChoosing] = useState(false);
  const current = monthOf(useToday());
  const choose = (next: string) => {
    setChoosing(false);
    onChange(next);
  };
  return (
    <View style={styles.bar}>
      <Fade edge="bottom" height={space.md} />
      <PeriodNav
        label={monthLabel(month)}
        previousLabel="Mês anterior"
        nextLabel="Próximo mês"
        onPrevious={() => onChange(addMonths(month, -1))}
        onNext={() => onChange(addMonths(month, 1))}
        onPress={() => setChoosing(true)}
      />
      <Sheet
        open={choosing}
        onClose={() => setChoosing(false)}
        title="Escolher mês"
        action={
          month !== current && (
            <Button title="Mês atual" variant="neutral" size="sm" onPress={() => choose(current)} />
          )
        }
      >
        <MonthPicker value={month} onSelect={choose} style={styles.picker} />
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { zIndex: 1, alignItems: 'center', paddingTop: space.xs, paddingBottom: space.sm },
  picker: { paddingHorizontal: space.lg },
});
