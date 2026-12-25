import { addMonths, clamp, endOfMonth, monthOf, startOfMonth } from '@/lib/calendar';
import { addDaysIso } from '@/lib/format';
import { activityColors, type Color } from '@/theme';
import type { ChartType, TypeTotals } from './types';

/** Regras e textos dos painéis, iguais aos do web. Nada aqui busca dados nem lê o relógio. */

export const number = (value: number) => value.toLocaleString('pt-BR');

/** Tipos na ordem e com as cores dos gráficos do web. */
export const TYPES: { key: ChartType; one: string; many: string; color: Color }[] = [
  { key: 'DEADLINE', one: 'prazo', many: 'Prazos', color: activityColors.DEADLINE },
  { key: 'HEARING', one: 'audiência', many: 'Audiências', color: activityColors.HEARING },
  { key: 'EVENT', one: 'evento', many: 'Eventos', color: activityColors.EVENT },
  { key: 'TASK', one: 'tarefa', many: 'Tarefas', color: activityColors.TASK },
];

/** "3 prazos, 1 audiência": só os tipos que têm alguma atividade. */
export const typesText = (totals: TypeTotals) =>
  TYPES.filter(({ key }) => totals[key] > 0)
    .map(({ key, one, many }) => `${number(totals[key])} ${totals[key] === 1 ? one : many.toLowerCase()}`)
    .join(', ');

export const PERIODS = [
  { value: 'week', label: 'Esta semana' },
  { value: 'month', label: 'Este mês' },
  { value: 'next30', label: 'Próximos 30 dias' },
  { value: 'last30', label: 'Últimos 30 dias' },
  { value: 'last90', label: 'Últimos 90 dias' },
  { value: 'year', label: 'Este ano' },
] as const;
export type Period = (typeof PERIODS)[number]['value'];

/** "+3,5%", "-100%" ou, sem valor anterior para comparar, "sem base". */
export const variationText = (value: number | null) =>
  value === null ? 'sem base' : `${value > 0 ? '+' : ''}${number(value)}%`;

/** Mesma conta do servidor, para as linhas por responsável. */
export function variationOf(current: number, previous: number): number | null {
  if (previous === 0) return current === 0 ? 0 : null;
  return Math.round(((current - previous) / previous) * 1000) / 10;
}

/** Períodos prontos do Comparativo; os outros são escolhidos pelas datas. */
export const RANGES = [
  { value: 'month', label: 'Este mês' },
  { value: 'previous', label: 'Mês passado' },
  { value: 'last30', label: 'Últimos 30 dias' },
  { value: 'year', label: 'Este ano' },
  { value: 'custom', label: 'Outro período' },
] as const;
export type RangeKey = (typeof RANGES)[number]['value'];

export function rangeOf(key: Exclude<RangeKey, 'custom'>, today: string): { from: string; to: string } {
  const month = monthOf(today);
  if (key === 'month') return { from: startOfMonth(month), to: today };
  if (key === 'last30') return { from: addDaysIso(today, -29), to: today };
  if (key === 'year') return { from: `${today.slice(0, 4)}-01-01`, to: today };
  const previous = addMonths(month, -1);
  return { from: startOfMonth(previous), to: endOfMonth(previous) };
}

/** Último dia que cabe num período: o servidor compara no máximo 366 dias. */
export const lastDayFrom = (from: string) => addDaysIso(from, 365);

/** Período com outro começo: o fim que ficou antes dele, ou longe demais, vai para o limite mais próximo. */
export const startingAt = (from: string, to: string) => ({ from, to: clamp(to, from, lastDayFrom(from)) });

/**
 * Marcas do eixo, de zero ao topo, em quatro passos de números redondos, como os gráficos do web: 8 vira 0, 2, 4, 6, 8 e
 * 57 vira 0, 15, 30, 45, 60.
 */
export function axisTicks(max: number): number[] {
  const rough = Math.max(1, max) / 4;
  const unit = rough < 10 ? 1 : 10 ** String(Math.floor(rough)).length / 20;
  const step = Math.ceil(rough / unit) * unit;
  return [0, 1, 2, 3, 4].map((index) => index * step);
}

/** De quantas em quantas colunas cabe um nome no eixo. A última coluna, a mais recente, sempre tem o dela. */
export const labelStep = (columnWidth: number, labelWidth: number) =>
  Math.max(1, Math.ceil(labelWidth / Math.max(1, columnWidth)));

/** Onde começa cada parte de uma barra empilhada. */
export const stackStarts = (values: number[]) =>
  values.map((_, index) => values.slice(0, index).reduce((sum, value) => sum + value, 0));
