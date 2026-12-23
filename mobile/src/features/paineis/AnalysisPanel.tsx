import { useState } from 'react';
import { TeamFilterBar, type TeamFilters } from './filters';
import { Panel } from './Panel';
import { ActivitiesByPerson } from './PeopleCards';
import { useDashboard } from './queries';
import type { Analysis } from './types';

const CLEARED: TeamFilters = { period: 'week', people: [] };

/** Análise de atividades: a concluir no período e concluídas nos últimos três meses. */
export function AnalysisPanel() {
  const [filters, setFilters] = useState(CLEARED);
  const query = useDashboard<Analysis>('activities', {
    period: filters.period,
    responsibleIds: filters.people,
  });
  return (
    <Panel
      query={query}
      filters={<TeamFilterBar filters={filters} cleared={CLEARED} onChange={setFilters} />}
    >
      {(data) => (
        <>
          <ActivitiesByPerson
            title="Atividades a concluir"
            description={data && `${data.period.label}.`}
            empty="Nenhuma atividade a concluir no período"
            totals={data?.toDo.totals}
            people={data?.toDo.byResponsible}
          />
          <ActivitiesByPerson
            title="Atividades concluídas"
            description="Últimos 3 meses."
            empty="Nenhuma atividade concluída nos últimos 3 meses"
            totals={data?.done.totals}
            people={data?.done.byResponsible}
          />
        </>
      )}
    </Panel>
  );
}
