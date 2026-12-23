import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { MonthCalendar, useToday } from '@/components/Calendar';
import { monthOf } from '@/lib/calendar';
import { space } from '@/theme';
import { useMonthCounts } from './queries';

/** Mês com os compromissos em aberto de cada dia. Carregando ou com falha, o calendário segue sem as quantidades. */
export function HomeCalendar() {
  const today = useToday();
  const [shown, setShown] = useState({ month: monthOf(today), today });
  // Na virada do mês, quem estava no mês atual continua nele.
  if (shown.today !== today)
    setShown({ month: shown.month === monthOf(shown.today) ? monthOf(today) : shown.month, today });
  const counts = useMonthCounts(shown.month);
  return (
    <View style={styles.box}>
      <MonthCalendar
        header="left"
        month={shown.month}
        onMonthChange={(month) => setShown({ month, today })}
        counts={counts.data?.days}
        onSelect={(day) => router.navigate({ pathname: '/agenda', params: { visao: 'semana', dia: day } })}
      />
      <Button
        title="Mostrar agenda completa"
        variant="link"
        style={styles.link}
        // Pede a semana: sem pedir nada, a agenda voltaria no último atalho aberto (só as atrasadas, por exemplo).
        onPress={() => router.navigate({ pathname: '/agenda', params: { visao: 'semana' } })}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { width: '100%', maxWidth: 400, alignSelf: 'center', padding: space.lg, paddingTop: space.xxl },
  link: { alignSelf: 'flex-end' },
});
