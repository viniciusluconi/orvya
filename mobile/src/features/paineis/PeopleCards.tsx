import { colors } from '@/theme';
import { BarList } from './BarList';
import { ChartCard, TypeFigures } from './ChartCard';
import { number, TYPES, typesText } from './rules';
import type { PersonCount, PersonTotals, TypeTotals } from './types';

/** Atividades por responsável: a quantidade de cada tipo e uma barra por pessoa, nas cores dos tipos. */
export function ActivitiesByPerson({
  title,
  description,
  empty,
  totals,
  people,
}: {
  title: string;
  description?: string;
  /** Texto sem nenhuma atividade. */
  empty: string;
  totals?: TypeTotals;
  people?: PersonTotals[];
}) {
  return (
    <ChartCard
      title={title}
      description={description}
      loading={!totals}
      empty={totals?.total === 0 && empty}
      figures={totals && <TypeFigures totals={totals} />}
      data={people?.map((person) => ({
        key: person.userId,
        label: person.name,
        value: number(person.total),
        detail: typesText(person),
      }))}
    >
      {(showData) => (
        <BarList
          onShowAll={showData}
          bars={(people ?? []).map((person) => ({
            key: person.userId,
            name: person.name,
            value: person.total,
            text: number(person.total),
            parts: TYPES.map(({ key, color }) => ({ color, value: person[key] })),
            detail: typesText(person),
          }))}
        />
      )}
    </ChartCard>
  );
}

/** Uma quantidade por responsável; com `pct`, cada barra é a parte dele no total. */
export function CountByPerson({
  title,
  description,
  empty,
  dataDescription,
  people,
}: {
  title: string;
  description?: string;
  empty?: string | false;
  /** O que os números contam, na lista de dados. */
  dataDescription: string;
  people?: (PersonCount & { pct?: number })[];
}) {
  const share = people?.some((person) => person.pct !== undefined);
  const textOf = ({ count, pct }: PersonCount & { pct?: number }) =>
    pct === undefined ? number(count) : `${number(count)} (${number(pct)}%)`;
  return (
    <ChartCard
      title={title}
      description={description}
      loading={!people}
      empty={empty}
      data={people?.map((person) => ({ key: person.userId, label: person.name, value: textOf(person) }))}
      dataDescription={dataDescription}
    >
      {(showData) => (
        <BarList
          onShowAll={showData}
          max={share ? 100 : undefined}
          track={share}
          bars={(people ?? []).map((person) => ({
            key: person.userId,
            name: person.name,
            value: person.pct ?? person.count,
            text: textOf(person),
            parts: [{ color: colors.strong, value: 1 }],
          }))}
        />
      )}
    </ChartCard>
  );
}
