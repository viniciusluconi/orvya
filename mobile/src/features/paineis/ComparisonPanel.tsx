import { useState } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { useToday } from '@/components/Calendar';
import { Card, Divider, SectionTitle } from '@/components/Card';
import { Skeleton } from '@/components/Loading';
import { EmptyState } from '@/components/States';
import { Block } from '@/components/Surface';
import { Text } from '@/components/Text';
import { date, plural } from '@/lib/format';
import { space } from '@/theme';
import { CLEARED, ComparisonFilterBar, datesOf, isTeam } from './ComparisonFilters';
import { Panel } from './Panel';
import { useDashboard } from './queries';
import { number, variationOf, variationText } from './rules';
import type { Comparison, MetricKey } from './types';

/** Indicadores das linhas por responsável, como na tabela do web. */
const PERSON_METRICS: MetricKey[] = ['activitiesDone', 'deadlinesDone', 'mattersCreated', 'movements'];

/** Comparativo: um período ao lado do anterior de mesma duração. */
export function ComparisonPanel() {
  const today = useToday();
  const [filters, setFilters] = useState(CLEARED);
  const query = useDashboard<Comparison>('compare', {
    ...datesOf(filters, today),
    userIds: filters.people.filter((item) => !isTeam(item)).map(({ id }) => id),
    teamIds: filters.people.filter(isTeam).map(({ id }) => id),
  });
  return (
    <Panel query={query} filters={<ComparisonFilterBar filters={filters} onChange={setFilters} />}>
      {(data) =>
        data ? (
          <>
            <Text tone="muted" style={styles.intro}>
              {`${date(data.period.from)} a ${date(data.period.to)} (${plural(data.period.days, 'dia', 'dias')}), comparado a ${date(data.previous.from)} a ${date(data.previous.to)}.`}
            </Text>
            <Metrics metrics={data.metrics} />
            <SectionTitle title="Comparativo por responsável" style={[styles.intro, styles.people]} />
            {data.rows.length ? (
              data.rows.map((row) => <Person key={row.key} row={row} metrics={data.metrics} />)
            ) : (
              <EmptyState
                compact
                illustration="inbox"
                title="Nada no período"
                description="Escolha outro período ou outros responsáveis."
              />
            )}
          </>
        ) : (
          <ComparisonSkeleton />
        )
      }
    </Panel>
  );
}

/** Bloco de número: dois por linha no iPhone, quatro no iPad e um com a letra grande. */
function useMetricCard() {
  const { fontScale } = useWindowDimensions();
  return [styles.metric, { flexBasis: 136 * Math.min(1.4, Math.max(1, fontScale)) }];
}

function Metrics({ metrics }: { metrics: Comparison['metrics'] }) {
  const card = useMetricCard();
  return (
    <View style={styles.grid}>
      {metrics.map(({ key, label, current, previous, variation }) => (
        <Block
          key={key}
          padded
          accessible
          accessibilityLabel={`${label}: ${number(current)}. ${variationText(variation)}, antes ${number(previous)}`}
          style={card}
        >
          <Text tone="muted">{label}</Text>
          <View>
            <Text variant="section">{number(current)}</Text>
            <Text variant="small" tone="muted">
              <Variation value={variation} />
              {` · antes\u00A0${number(previous)}`}
            </Text>
          </View>
        </Block>
      ))}
      {/* São sete: o espaço do oitavo mantém o último do mesmo tamanho dos outros. */}
      {metrics.length % 2 === 1 && <View style={card} />}
    </View>
  );
}

function Person({ row, metrics }: { row: Comparison['rows'][number]; metrics: Comparison['metrics'] }) {
  return (
    <Card title={row.name}>
      <View>
        {PERSON_METRICS.map((key, index) => {
          const { current, previous } = row.values[key];
          const variation = variationOf(current, previous);
          const label = metrics.find((metric) => metric.key === key)?.label ?? '';
          return (
            <View key={key}>
              {index > 0 && <Divider />}
              <View
                accessible
                accessibilityLabel={`${label}: ${number(current)}, ${variationText(variation)}`}
                style={styles.line}
              >
                <Text tone="muted" style={styles.lineLabel}>
                  {label}
                </Text>
                <Text>
                  {`${number(current)} (`}
                  <Variation value={variation} />)
                </Text>
              </View>
            </View>
          );
        })}
      </View>
    </Card>
  );
}

/** Variação em azul quando sobe e em vermelho quando cai, como no web. */
const Variation = ({ value }: { value: number | null }) => (
  <Text variant="small" tone={!value ? 'muted' : value > 0 ? 'primary' : 'danger'}>
    {variationText(value)}
  </Text>
);

function ComparisonSkeleton() {
  const card = useMetricCard();
  return (
    <View accessible accessibilityLabel="Carregando" accessibilityState={{ busy: true }} style={styles.grid}>
      {Array.from({ length: 6 }, (_, index) => (
        <Block key={index} padded style={card}>
          <Skeleton width="80%" height={14} />
          <Skeleton width={48} height={28} />
          <Skeleton width="60%" height={12} />
        </Block>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  // Alinhado com o texto dos blocos.
  intro: { paddingHorizontal: space.lg },
  // Sem botão ao lado, fica junto dos blocos que ele abre.
  people: { minHeight: 0, paddingTop: space.sm, marginBottom: -space.xs },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
  // O número fica embaixo: rótulos de uma e de duas linhas na mesma fileira terminam alinhados.
  metric: { flexGrow: 1, justifyContent: 'space-between', gap: space.xs },
  line: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: 10 },
  lineLabel: { flex: 1 },
});
