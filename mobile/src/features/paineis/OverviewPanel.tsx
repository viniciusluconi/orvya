import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { SelectField, type LookupItem } from '@/components/Select';
import { Segmented } from '@/components/Tabs';
import { Text } from '@/components/Text';
import { plural } from '@/lib/format';
import { colors, space } from '@/theme';
import { ChartCard, Figure, Figures } from './ChartCard';
import { ColumnChart } from './ColumnChart';
import { ClientFilterBar } from './filters';
import { Panel } from './Panel';
import { ActivitiesByPerson } from './PeopleCards';
import { useDashboard } from './queries';
import { number, variationText } from './rules';
import type { Overview } from './types';

const DAYS = [
  { value: '30', label: 'Últimos 30 dias' },
  { value: '60', label: 'Últimos 60 dias' },
  { value: '90', label: 'Últimos 90 dias' },
] as const;
type Days = (typeof DAYS)[number]['value'];

const GROUPINGS = [
  { value: 'weekly', label: 'Por semana' },
  { value: 'monthly', label: 'Por mês' },
] as const;
type Grouping = (typeof GROUPINGS)[number]['value'];

/** Visão geral: atividades atrasadas, movimentação e processos ativos do escritório. */
export function OverviewPanel() {
  const [client, setClient] = useState<LookupItem | null>(null);
  const [days, setDays] = useState<Days>('30');
  const query = useDashboard<Overview>('overview', { clientId: client?.id, period: days });
  return (
    <Panel query={query} filters={<ClientFilterBar client={client} onChange={setClient} />}>
      {(data) => (
        <>
          <ActivitiesByPerson
            title="Atividades atrasadas do escritório"
            empty="Nenhuma atividade atrasada."
            totals={data?.overdue.totals}
            people={data?.overdue.byResponsible}
          />
          <MovementCard movement={data?.movement} days={days} onDays={setDays} />
          <MattersCard matters={data?.matters} />
        </>
      )}
    </Panel>
  );
}

function MovementCard({
  movement,
  days,
  onDays,
}: {
  movement?: Overview['movement'];
  days: Days;
  onDays: (days: Days) => void;
}) {
  const [grouping, setGrouping] = useState<Grouping>('weekly');
  const weekly = grouping === 'weekly';
  const periods = movement?.[grouping];
  return (
    <ChartCard
      title="Movimentação de processos do escritório"
      loading={!movement}
      empty={movement?.active === 0 && 'Nenhum processo ativo'}
      figures={
        movement && (
          <View style={styles.block}>
            {/* O período só muda estes dois números: as colunas cobrem sempre as últimas 12 semanas ou os 12 meses. */}
            <SelectField<Days>
              label="Período"
              value={days}
              options={[...DAYS]}
              onChange={(next) => next && onDays(next)}
            />
            <Figures>
              <Figure label="Com movimentação" value={movement.withMovement} />
              <Figure label="Sem movimentação" value={movement.withoutMovement} />
            </Figures>
          </View>
        )
      }
      data={periods?.map(({ key, label, count }) => ({
        key,
        label: weekly ? `Semana de ${label}` : label,
        value: number(count),
      }))}
      dataDescription={weekly ? 'Andamentos por semana.' : 'Andamentos por mês.'}
    >
      {() => (
        <View style={styles.block}>
          <Segmented
            items={[...GROUPINGS]}
            value={grouping}
            onChange={setGrouping}
            accessibilityLabel="Agrupamento"
          />
          <ColumnChart
            // Outro agrupamento, outras colunas: a escolhida não vale mais.
            key={grouping}
            title={weekly ? 'andamentos por semana' : 'andamentos por mês'}
            columns={(periods ?? []).map(({ key, label, count }) => ({ key, label, values: { count } }))}
            series={[{ key: 'count', label: 'Andamentos', color: colors.strong }]}
          />
        </View>
      )}
    </ChartCard>
  );
}

function MattersCard({ matters }: { matters?: Overview['matters'] }) {
  return (
    <ChartCard title="Processos do escritório" description="Ativos ao fim de cada mês." loading={!matters}>
      {() =>
        matters && (
          <View style={styles.block}>
            <Figures>
              {matters.months.map(({ key, label, count, variation }) => (
                <Figure key={key} label={label} value={count}>
                  <Text
                    tone={variation > 0 ? 'primary' : variation < 0 ? 'danger' : 'muted'}
                    accessibilityLabel={`${variationText(variation)} comparado ao mês anterior`}
                  >
                    {variationText(variation)}
                  </Text>
                </Figure>
              ))}
            </Figures>
            <Text tone="muted">
              {`Hoje: ${plural(matters.lawsuits, 'processo judicial ativo', 'processos judiciais ativos')} e ${plural(matters.cases, 'extrajudicial', 'extrajudiciais')}.`}
            </Text>
          </View>
        )
      }
    </ChartCard>
  );
}

const styles = StyleSheet.create({ block: { gap: space.md } });
