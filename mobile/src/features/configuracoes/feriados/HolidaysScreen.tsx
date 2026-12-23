import { useQuery } from '@tanstack/react-query';
import { router, Stack } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Badge } from '@/components/Badge';
import { IconButton } from '@/components/Button';
import { useToday } from '@/components/Calendar';
import { HeaderIcons } from '@/components/Header';
import { GroupedList, GroupTitle, ListHeader } from '@/components/Screen';
import { EmptyState } from '@/components/States';
import { Segmented } from '@/components/Tabs';
import { Text } from '@/components/Text';
import { useRefetchOnFocus } from '@/features/processos/queries';
import { api } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { confirm } from '@/lib/dialogs';
import { date } from '@/lib/format';
import { colors, space } from '@/theme';
import { ActionRow } from '../ActionRow';
import { adminOnly } from '../adminOnly';
import { useAction } from '../useAction';
import { byMonth, holidaysQuery, placeText, scopeLabel, type Holiday } from './holidays';

const TITLE = 'Feriados';

/**
 * Os feriados nacionais e os do escritório (forenses, municipais e estaduais), que a contagem dos prazos sugeridos pula.
 */
function Holidays() {
  const perms = usePerms();
  const current = Number(useToday().slice(0, 4));
  const [chosen, setChosen] = useState<number | null>(null);
  const year = chosen ?? current;
  const holidays = useQuery(holidaysQuery(year));
  useRefetchOnFocus(holidays);
  const { run } = useAction();

  const remove = async (holiday: Holiday) => {
    const confirmed = await confirm({
      title: 'Remover feriado',
      message: `${holiday.name} (${date(holiday.date)}) deixa de ser pulado nas novas contagens de prazo.`,
      confirmLabel: 'Remover',
      destructive: true,
    });
    if (!confirmed) return;
    await run(
      { loading: 'Removendo feriado…', done: 'Feriado removido.' },
      () => api.del(`/holidays/${holiday.id}`),
      ['holidays'],
    );
  };

  return (
    <>
      <Stack.Screen
        options={{
          title: TITLE,
          headerRight: () => (
            <HeaderIcons
              items={[
                {
                  icon: 'plus',
                  label: 'Adicionar feriado',
                  hidden: perms.readOnly,
                  onPress: () => router.push('/configuracoes/feriados/novo'),
                },
              ]}
            />
          ),
        }}
      />
      <GroupedList
        sections={byMonth(holidays.data ?? [])}
        loading={holidays.isPending}
        error={holidays.data ? undefined : holidays.error}
        onRefresh={holidays.refetch}
        header={
          <ListHeader>
            <Segmented
              accessibilityLabel="Ano"
              value={String(year)}
              onChange={(next) => setChosen(Number(next))}
              items={[current - 1, current, current + 1, current + 2].map((option) => ({
                value: String(option),
                label: String(option),
              }))}
            />
          </ListHeader>
        }
        empty={<EmptyState illustration="calendar" title="Nenhum feriado neste ano" />}
        renderHeader={(section) => <GroupTitle title={section.title} />}
        renderItem={(holiday) => (
          <HolidayRow
            holiday={holiday}
            onRemove={holiday.isNational || perms.readOnly ? undefined : () => void remove(holiday)}
          />
        )}
      />
    </>
  );
}

function HolidayRow({ holiday, onRemove }: { holiday: Holiday; onRemove?: () => void }) {
  const scope = scopeLabel(holiday.scope);
  const details = [date(holiday.date), placeText(holiday)].filter(Boolean).join(' · ');
  return (
    <ActionRow
      name={holiday.name}
      actions={
        onRemove
          ? [
              {
                label: 'Remover feriado',
                short: 'Remover',
                icon: 'trash-alt',
                danger: true,
                onPress: onRemove,
              },
            ]
          : []
      }
      accessibilityLabel={`${holiday.name}, ${details}, ${scope}`}
      style={styles.row}
      trailing={
        <View style={styles.trailing}>
          <Badge tone={holiday.isNational ? 'neutral' : 'info'} style={styles.scope}>
            {scope}
          </Badge>
          {onRemove && (
            <IconButton
              icon="trash-alt"
              label={`Remover ${holiday.name}`}
              color={colors.muted}
              onPress={onRemove}
              style={styles.remove}
            />
          )}
        </View>
      }
    >
      <Text variant="medium">{holiday.name}</Text>
      <Text tone="muted">{details}</Text>
    </ActionRow>
  );
}

const styles = StyleSheet.create({
  row: { alignItems: 'center' },
  trailing: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  scope: { alignSelf: 'center' },
  remove: { marginRight: -space.sm },
});

export const HolidaysScreen = adminOnly(TITLE, Holidays);
