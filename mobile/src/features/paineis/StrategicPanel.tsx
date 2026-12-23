import { useState } from 'react';
import { plural } from '@/lib/format';
import { chartColors } from '@/theme';
import { ChartCard } from './ChartCard';
import { ColumnChart } from './ColumnChart';
import { TeamFilterBar, type TeamFilters } from './filters';
import { Panel } from './Panel';
import { ActivitiesByPerson, CountByPerson } from './PeopleCards';
import { useDashboard } from './queries';
import { number } from './rules';
import type { Strategic } from './types';

const CLEARED: TeamFilters = { period: 'month', people: [] };

/** Gestão estratégica: o trabalho de cada responsável no período. */
export function StrategicPanel() {
  const [filters, setFilters] = useState(CLEARED);
  const query = useDashboard<Strategic>('strategic', {
    period: filters.period,
    responsibleIds: filters.people,
  });
  return (
    <Panel
      query={query}
      filters={<TeamFilterBar filters={filters} cleared={CLEARED} onChange={setFilters} />}
    >
      {(data) => {
        const period = data && `${data.period.label}.`;
        const movement = data?.movementByResponsible;
        const active = data?.activeMattersByResponsible;
        const months = data?.mattersCreatedClosed;
        return (
          <>
            <CountByPerson
              title="Movimentação por responsável"
              description={period}
              empty={
                movement?.insufficient
                  ? 'São necessários ao menos 3 responsáveis com processos ativos.'
                  : movement?.items.length === 0 && 'Nenhuma movimentação no período'
              }
              dataDescription={`Andamentos. ${period ?? ''}`}
              people={movement?.items}
            />
            <ActivitiesByPerson
              title="Atividades a concluir por responsável"
              description={period}
              empty="Nenhuma atividade a concluir no período"
              totals={data?.toDoByResponsible.totals}
              people={data?.toDoByResponsible.items}
            />
            <CountByPerson
              title="Distribuição de processos ativos por responsável"
              description={
                active &&
                `${number(active.total)} ${active.total === 1 ? 'processo ativo' : 'processos ativos'}, independentemente do período.`
              }
              empty={active?.total === 0 && 'Nenhum processo ativo'}
              dataDescription="Processos ativos e o percentual de cada um no total."
              people={active?.items}
            />
            <ActivitiesByPerson
              title="Atividades concluídas por responsável"
              description={period}
              empty="Nenhuma atividade concluída no período"
              totals={data?.doneByResponsible.totals}
              people={data?.doneByResponsible.items}
            />
            <ChartCard
              title="Processos cadastrados e encerrados"
              description="Últimos 6 meses."
              loading={!months}
              empty={
                months?.every(({ created, closed }) => !created && !closed) &&
                'Ainda não há dados para exibir'
              }
              data={months?.map(({ key, label, created, closed }) => ({
                key,
                label,
                value: `${plural(created, 'cadastrado', 'cadastrados')} · ${plural(closed, 'encerrado', 'encerrados')}`,
              }))}
            >
              {() => (
                <ColumnChart
                  title="processos cadastrados e encerrados por mês"
                  grouped
                  columns={(months ?? []).map(({ key, label, created, closed }) => ({
                    key,
                    label,
                    values: { created, closed },
                  }))}
                  series={[
                    { key: 'created', label: 'Cadastrados', color: chartColors[1] },
                    { key: 'closed', label: 'Encerrados', color: chartColors[4] },
                  ]}
                />
              )}
            </ChartCard>
          </>
        );
      }}
    </Panel>
  );
}
