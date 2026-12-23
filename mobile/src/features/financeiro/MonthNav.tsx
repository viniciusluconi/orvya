import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { MonthPicker, PeriodNav, useToday } from '@/components/Calendar';
import { Sheet } from '@/components/Sheet';
import { addMonths, monthLabel, monthOf } from '@/lib/calendar';
import { colors, hairline, space } from '@/theme';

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
            <Button title="Mês atual" variant="link" size="sm" onPress={() => choose(current)} />
          )
        }
      >
        <MonthPicker value={month} onSelect={choose} style={styles.picker} />
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    alignItems: 'center',
    paddingVertical: space.sm,
    borderBottomWidth: hairline,
    borderBottomColor: colors.border,
    backgroundColor: colors.background,
  },
  picker: { paddingHorizontal: space.lg },
});
