import { router, type Href } from 'expo-router';
import { useState } from 'react';
import { ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Chip } from '@/components/Badge';
import { IconButton } from '@/components/Button';
import { MonthCalendar, PeriodNav } from '@/components/Calendar';
import { HeaderButton } from '@/components/Header';
import { ScrollScreen, TabHeader } from '@/components/Screen';
import { Sheet } from '@/components/Sheet';
import { Banner, EmptyState } from '@/components/States';
import { Page } from '@/components/Surface';
import { Segmented } from '@/components/Tabs';
import { FilterButton } from '@/components/Toolbar';
import { addActions, type AddKind } from '@/features/comum/addActions';
import { PlatformNotice } from '@/features/notificacoes/PlatformNotice';
import { usePerms } from '@/lib/auth';
import { monthOf } from '@/lib/calendar';
import { isOffline } from '@/lib/errors';
import { space } from '@/theme';
import type { Activity } from '../types';
import { useActivityActions } from '../useActivityActions';
import { AgendaFilterSheet, filterCount, useAppliedFilters } from './AgendaFilters';
import { ListView } from './ListView';
import { MonthView } from './MonthView';
import { periodLabel, stepped, VIEWS } from './rules';
import { useAgenda } from './useAgenda';
import { WeekView } from './WeekView';

/** O que o "+" da tela inicial cria: as atividades, no dia à vista, e os cadastros do dia a dia. */
const ACTIVITIES: AddKind[] = ['TASK', 'EVENT', 'DEADLINE', 'HEARING'];
const RECORDS: AddKind[] = ['MATTER', 'CONSULTATION', 'CONTACT'];

/**
 * Tela inicial do app: as atividades do escritório em lista, semana ou mês, com os filtros do web. É aqui que a pessoa vê
 * também o aviso da plataforma e o do escritório em modo de consulta.
 */
export function AgendaScreen() {
  const perms = usePerms();
  const agenda = useAgenda();
  const { state, go, leave, chooseView, applyFilters, today, query, items, unused } = agenda;
  const { view, day, range, overdue, filters } = state;
  const applied = useAppliedFilters(agenda);
  const actions = useActivityActions();
  const [filtering, setFiltering] = useState(false);
  const [jumping, setJumping] = useState(false);
  const activities = addActions(perms, ACTIVITIES, {}, { data: day });
  const adding = { actions: [...activities, ...addActions(perms, RECORDS)] };
  const away = day !== today || !!range || overdue;
  const count = filterCount(filters);
  // Na tela estreita ou com letra grande, o texto do filtro cortaria os nomes das visões; os filtros seguem nas etiquetas.
  const { width, fontScale } = useWindowDimensions();
  const narrow = width / Math.min(fontScale, 1.4) < 360;

  const header = (
    <TabHeader
      title="Agenda"
      actions={
        <>
          {away && !unused && <HeaderButton title="Hoje" onPress={() => leave({ day: today })} />}
          {adding.actions.length > 0 && <IconButton icon="plus" label="Adicionar" menu={adding} />}
        </>
      }
    />
  );
  const alerts = (
    <>
      <PlatformNotice />
      {perms.readOnly && (
        <View style={styles.readOnly}>
          <Banner tone="gray" title="Escritório em modo somente leitura">
            No momento só é possível consultar as informações.
          </Banner>
        </View>
      )}
    </>
  );

  if (unused)
    return (
      <Page tab>
        {header}
        {alerts}
        <ScrollScreen testID="agenda-vazia" onRefresh={() => query.refetch()}>
          <EmptyState
            illustration="calendar"
            title="Gerencie todas as atividades do seu escritório"
            action={
              activities.length > 0
                ? { label: 'Adicionar atividade', menu: { actions: activities } }
                : undefined
            }
          />
        </ScrollScreen>
      </Page>
    );

  // Na lista, as etiquetas dos filtros rolam junto, para sobrar tela para as atividades.
  const chips = applied.length > 0 && (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={styles.chipBar}
      contentContainerStyle={styles.chips}
    >
      {applied.map((filter) => (
        <Chip key={filter.key} onRemove={filter.onRemove}>
          {filter.label}
        </Chip>
      ))}
    </ScrollView>
  );
  const open = (activity: Activity) => router.push(`/atividades/${activity.id}` as Href);
  const truncated = query.data?.truncated === true;
  const offline = !!query.data && isOffline(query.error);
  const notice =
    truncated || offline ? (
      <View style={styles.notice}>
        {offline && <Banner tone="gray">Sem conexão. Mostrando os últimos dados.</Banner>}
        {truncated && (
          <Banner tone="warning">
            {`Exibindo ${items.length.toLocaleString('pt-BR')} de ${query.data!.total.toLocaleString('pt-BR')} atividades. Reduza o período ou aplique filtros para consultar as demais.`}
          </Banner>
        )}
      </View>
    ) : null;

  return (
    <Page tab>
      {header}
      {alerts}
      <View style={styles.controls}>
        <View style={styles.row}>
          <Segmented
            accessibilityLabel="Visualização da agenda"
            items={VIEWS}
            value={view}
            onChange={chooseView}
            style={styles.fill}
          />
          {narrow ? (
            <IconButton
              icon="filter"
              label={count ? `Filtrar (${count})` : 'Filtrar'}
              onPress={() => setFiltering(true)}
            />
          ) : (
            <FilterButton count={count} onPress={() => setFiltering(true)} />
          )}
        </View>
        <PeriodNav
          label={periodLabel(state, today)}
          onPrevious={() => go(stepped(state, -1, today))}
          onNext={() => go(stepped(state, 1, today))}
          onPress={() => setJumping(true)}
          disabled={overdue}
          style={styles.period}
        />
        {view !== 'lista' && chips}
      </View>
      {view === 'semana' ? (
        <>
          {notice}
          <WeekView agenda={agenda} onOpen={open} menuOf={actions.menuOf} />
        </>
      ) : view === 'mes' ? (
        <MonthView agenda={agenda} notice={notice} />
      ) : (
        <ListView agenda={agenda} chips={chips} notice={notice} />
      )}
      <AgendaFilterSheet
        open={filtering}
        onClose={() => setFiltering(false)}
        filters={filters}
        onApply={(next) => {
          // Mudar os tipos ou a situação sai das atrasadas; mudar só as pessoas continua nelas.
          const same = next.status === filters.status && next.types.join() === filters.types.join();
          applyFilters(next, { overdue: overdue && same });
        }}
      />
      <JumpSheet
        open={jumping}
        day={day}
        onClose={() => setJumping(false)}
        onSelect={(next) => leave({ day: next })}
      />
      {actions.sheets}
    </Page>
  );
}

/** Ida direta a uma data distante, pelo nome do período. */
function JumpSheet({
  open,
  day,
  onClose,
  onSelect,
}: {
  open: boolean;
  day: string;
  onClose: () => void;
  onSelect: (day: string) => void;
}) {
  const [month, setMonth] = useState(monthOf(day));
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setMonth(monthOf(day));
  }
  return (
    <Sheet open={open} onClose={onClose} title="Ir para a data">
      <View style={styles.jump}>
        <MonthCalendar
          value={day}
          month={month}
          onMonthChange={setMonth}
          onSelect={(next) => {
            onSelect(next);
            onClose();
          }}
        />
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  readOnly: { paddingHorizontal: space.lg, paddingTop: space.sm },
  // No iPad, a mesma largura das listas.
  controls: {
    gap: space.sm + 2,
    width: '100%',
    maxWidth: 900,
    alignSelf: 'center',
    paddingHorizontal: space.lg,
    paddingTop: space.md,
    paddingBottom: space.sm,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  period: { justifyContent: 'space-between' },
  chipBar: { flexGrow: 0, marginHorizontal: -space.lg, overflow: 'visible' },
  chips: { gap: space.sm, paddingHorizontal: space.lg },
  notice: { gap: space.sm, paddingHorizontal: space.lg, paddingBottom: space.sm },
  jump: { width: '100%', maxWidth: 480, alignSelf: 'center', paddingHorizontal: space.lg },
});
