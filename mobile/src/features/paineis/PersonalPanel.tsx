import { ChartCard, TypeFigures } from './ChartCard';
import { ColumnChart } from './ColumnChart';
import { Panel } from './Panel';
import { useDashboard } from './queries';
import { number, TYPES, typesText } from './rules';
import type { Personal } from './types';

/** Estatísticas pessoais: o que a própria pessoa concluiu em cada mês. */
export function PersonalPanel() {
  const query = useDashboard<Personal>('personal');
  return (
    <Panel query={query}>
      {(data) => (
        <ChartCard
          title="Atividades concluídas de sua responsabilidade"
          description="Últimos 12 meses."
          loading={!data}
          empty={data?.totals.total === 0 && 'Você ainda não concluiu atividades nos últimos 12 meses'}
          figures={data && <TypeFigures totals={data.totals} />}
          data={data?.months.map((month) => ({
            key: month.key,
            label: month.label,
            value: number(month.total),
            detail: typesText(month),
          }))}
        >
          {() => (
            <ColumnChart
              title="atividades concluídas por mês"
              columns={(data?.months ?? []).map(({ key, label, DEADLINE, HEARING, EVENT, TASK }) => ({
                key,
                label,
                values: { DEADLINE, HEARING, EVENT, TASK },
              }))}
              series={TYPES.map(({ key, many, color }) => ({ key, label: many, color }))}
            />
          )}
        </ChartCard>
      )}
    </Panel>
  );
}
