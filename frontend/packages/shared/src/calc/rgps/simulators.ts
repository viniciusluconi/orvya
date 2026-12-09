// Simuladores rápidos de RGPS Utilidades: contagem de tempo e carência (Simulador TC) e evolução de um benefício pelos
// reajustes (Simulador RMA). São aproximativos, como os da Fábrica de Cálculos: não analisam salários, recolhimentos
// abaixo do mínimo, prazos de recolhimento nem o direito ao benefício, e não substituem as calculadoras completas.
import Decimal from 'decimal.js';
import { comp, compToYm, isValidLocalDate, plusDays, type LocalDate } from '../engine/local-date';
import { days360, specialFactor, convertDays, type CountKind, type Sex } from './time';

/** Conversão de especial em comum vedada para tempo posterior à EC 103/2019 (art. 25, § 2º). */
export const SPECIAL_TO_COMMON_UNTIL: LocalDate = '2019-11-13';
/** Conversão de comum em especial vedada desde a Lei 9.032/1995 (28/04/1995). */
export const COMMON_TO_SPECIAL_UNTIL: LocalDate = '1995-04-28';

export interface TcPeriod {
  start: LocalDate;
  end: LocalDate;
  description: string;
  kind: CountKind;
  countsForGrace: boolean;
  priority?: boolean;
}

export interface TcInput {
  sex: Sex;
  birth: LocalDate;
  target: CountKind;
  until?: LocalDate | null;
  periods: TcPeriod[];
}

export interface TcPeriodRow {
  index: number;
  description: string;
  start: LocalDate;
  end: LocalDate;
  /** Dias do período sozinho (sem descontar a concomitância). */
  simple: number;
  /** Dias que ficaram com este período depois da concomitância, já convertidos para a contagem escolhida. */
  converted: number;
  concurrent: boolean;
  outside: boolean;
}

export type TcResult =
  | {
      ok: true;
      simple: number;
      converted: number;
      grace: number;
      age: { years: number; months: number; days: number };
      rows: TcPeriodRow[];
      notes: string[];
      until: LocalDate;
    }
  | { ok: false; error: string };

const factorAt = (kind: CountKind, target: CountKind, sex: Sex, segmentEnd: LocalDate): number => {
  if (kind === target) return 1;
  if (target === 'COMUM') return segmentEnd <= SPECIAL_TO_COMMON_UNTIL ? specialFactor(kind, target, sex) : 1;
  if (kind === 'COMUM') return segmentEnd <= COMMON_TO_SPECIAL_UNTIL ? specialFactor(kind, target, sex) : 0;
  return specialFactor(kind, target, sex);
};

/** Idade civil (anos, meses e dias completos). */
export function ageAt(birth: LocalDate, at: LocalDate): { years: number; months: number; days: number } {
  const [by, bm, bd] = birth.split('-').map(Number);
  const [ay, am, ad] = at.split('-').map(Number);
  let years = ay - by;
  let months = am - bm;
  let days = ad - bd;
  if (days < 0) {
    months -= 1;
    days += new Date(Date.UTC(ay, am - 1, 0)).getUTCDate();
  }
  if (months < 0) {
    years -= 1;
    months += 12;
  }
  return { years, months, days };
}

/**
 * Contagem rápida: períodos cortados na data-limite; na concomitância vale o período prioritário e, depois, o de maior
 * fator para a contagem escolhida; cada trecho é medido pelo DIAS360 do Excel (fim inclusivo); carência = meses com
 * ao menos um dia de período que conta carência.
 */
export function simulateTc(input: TcInput, today: LocalDate): TcResult {
  if (!isValidLocalDate(input.birth)) return { ok: false, error: 'Informe a data de nascimento.' };
  const until = input.until && isValidLocalDate(input.until) ? input.until : today;
  if (!input.periods.length) return { ok: false, error: 'Informe ao menos um período.' };
  for (const [i, p] of input.periods.entries()) {
    if (!isValidLocalDate(p.start) || !isValidLocalDate(p.end))
      return { ok: false, error: `Período ${i + 1}: informe o início e o término.` };
    if (p.end < p.start) return { ok: false, error: `Período ${i + 1}: o término é anterior ao início.` };
  }
  const clipped = input.periods.map((p, index) => ({
    ...p,
    index,
    end: p.end > until ? until : p.end,
    outside: p.start > until,
  }));
  const live = clipped.filter((p) => !p.outside);
  // Fronteiras: início, dia seguinte ao término e as datas das vedações de conversão.
  const marks = new Set<string>([plusDays(SPECIAL_TO_COMMON_UNTIL, 1), plusDays(COMMON_TO_SPECIAL_UNTIL, 1)]);
  for (const p of live) {
    marks.add(p.start);
    marks.add(plusDays(p.end, 1));
  }
  const bounds = [...marks].sort();
  const convertedBy = new Map<number, number>();
  const concurrent = new Set<number>();
  let simple = 0;
  let converted = 0;
  for (let i = 0; i < bounds.length - 1; i++) {
    const a = bounds[i];
    const b = bounds[i + 1];
    const covering = live.filter((p) => p.start <= a && plusDays(p.end, 1) >= b);
    if (!covering.length) continue;
    if (covering.length > 1) covering.forEach((p) => concurrent.add(p.index));
    const segmentEnd = plusDays(b, -1);
    const winner = [...covering].sort(
      (x, y) =>
        Number(!!y.priority) - Number(!!x.priority) ||
        factorAt(y.kind, input.target, input.sex, segmentEnd) -
          factorAt(x.kind, input.target, input.sex, segmentEnd) ||
        x.index - y.index,
    )[0];
    const length = days360(a, b, 'EXCEL');
    const value = convertDays(length, factorAt(winner.kind, input.target, input.sex, segmentEnd));
    simple += length;
    converted += value;
    convertedBy.set(winner.index, (convertedBy.get(winner.index) ?? 0) + value);
  }
  const months = new Set<number>();
  for (const p of live.filter((x) => x.countsForGrace)) {
    for (let c = comp(p.start); c <= comp(p.end); c++) months.add(c);
  }
  const rows: TcPeriodRow[] = clipped.map((p) => ({
    index: p.index,
    description: p.description,
    start: p.start,
    end: p.end,
    simple: p.outside ? 0 : days360(p.start, plusDays(p.end, 1), 'EXCEL'),
    converted: convertedBy.get(p.index) ?? 0,
    concurrent: concurrent.has(p.index),
    outside: p.outside,
  }));
  const notes = [
    'Simulação aproximada: não analisa salários, recolhimentos abaixo do mínimo, prazos de recolhimento nem o direito ao benefício.',
  ];
  if (input.target === 'COMUM' && live.some((p) => p.kind !== 'COMUM' && p.end > SPECIAL_TO_COMMON_UNTIL))
    notes.push('Tempo especial depois de 13/11/2019 entra como comum (EC 103/2019, art. 25, § 2º).');
  if (input.target !== 'COMUM' && live.some((p) => p.kind === 'COMUM' && p.end > COMMON_TO_SPECIAL_UNTIL))
    notes.push('Tempo comum depois de 28/04/1995 não entra na contagem especial (Lei 9.032/1995).');
  if (concurrent.size)
    notes.push('Períodos concomitantes contados uma vez só, com o prioritário ou o de maior fator.');
  return {
    ok: true,
    simple,
    converted,
    grace: months.size,
    age: ageAt(input.birth, until),
    rows,
    notes,
    until,
  };
}

// ------------------------------------------------------------------ Simulador RMA

/** Linha da tabela de reajustes da Fábrica (`GET /indices/api/v1/reajuste`): índice integral nos meses de reajuste e o
 * proporcional aplicado no primeiro reajuste aos benefícios com DIB naquele mês. */
export interface ReadjustmentRow {
  competencia: string;
  dataBase: string | null;
  integral: number | null;
  proporcional: number | null;
  fonte?: string | null;
}

/** Linha de piso e teto (`GET /indices/api/v1/limites`). */
export interface LimitRow {
  competencia: string;
  salarioMinimo: number;
  tetoContribuicao: number;
  maiorTetoBeneficio: number;
}

export interface RmaInput {
  dib: LocalDate;
  rmi: string;
  until: string;
  /** Benefício que substitui o salário: não fica abaixo do mínimo. */
  floor: boolean;
  ceiling: boolean;
}

export interface RmaRow {
  competencia: string;
  rate: string;
  proportional: boolean;
  before: string;
  after: string;
  note: string | null;
  source: string | null;
}

export type RmaResult =
  { ok: true; rows: RmaRow[]; rma: string; until: string } | { ok: false; error: string };

const money = (v: Decimal) => v.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

/**
 * Evolução da renda pelos reajustes anuais: no primeiro reajuste depois da DIB, o índice proporcional do mês da DIB;
 * nos seguintes, o integral; com piso (salário mínimo) e teto (maior teto de benefício) de cada competência. Só para
 * DIB a partir de 07/1994 (Plano Real), sem a reposição do teto (IRT) nem as revisões.
 */
export function projectRma(input: RmaInput, readjustments: ReadjustmentRow[], limits: LimitRow[]): RmaResult {
  if (!isValidLocalDate(input.dib)) return { ok: false, error: 'Informe a DIB.' };
  if (input.dib < '1994-07-01')
    return {
      ok: false,
      error:
        'O simulador vale para DIB a partir de 01/07/1994 (Plano Real). Use RGPS Atrasados para benefícios anteriores.',
    };
  let value: Decimal;
  try {
    value = new Decimal(input.rmi);
  } catch {
    return { ok: false, error: 'Informe a renda mensal inicial.' };
  }
  if (!value.isFinite() || value.lte(0)) return { ok: false, error: 'Informe a renda mensal inicial.' };
  const dibYm = input.dib.slice(0, 7);
  const until = /^\d{4}-\d{2}$/.test(input.until) ? input.until : compToYm(comp(input.dib) + 600);
  if (until < dibYm) return { ok: false, error: 'O limite da projeção é anterior à DIB.' };
  const byYm = new Map(readjustments.map((r) => [r.competencia, r]));
  const limitByYm = [...limits].sort((a, b) => a.competencia.localeCompare(b.competencia));
  const limitAt = (ym: string) => [...limitByYm].reverse().find((l) => l.competencia <= ym) ?? null;
  const rows: RmaRow[] = [];
  let first = true;
  for (const r of [...readjustments]
    .filter((x) => x.integral !== null && x.competencia > dibYm && x.competencia <= until)
    .sort((a, b) => a.competencia.localeCompare(b.competencia))) {
    const proportional = first ? (byYm.get(dibYm)?.proporcional ?? null) : null;
    const rate = new Decimal(proportional ?? r.integral ?? 0);
    const before = value;
    let after = money(before.times(rate.plus(1)));
    let note: string | null =
      first && proportional !== null ? `Proporcional à DIB em ${dibYm.split('-').reverse().join('/')}` : null;
    const limit = limitAt(r.competencia);
    if (limit && input.floor && after.lt(limit.salarioMinimo)) {
      after = money(new Decimal(limit.salarioMinimo));
      note = [note, 'elevada ao salário mínimo'].filter(Boolean).join('; ');
    }
    if (limit && input.ceiling && after.gt(limit.maiorTetoBeneficio)) {
      after = money(new Decimal(limit.maiorTetoBeneficio));
      note = [note, 'limitada ao teto'].filter(Boolean).join('; ');
    }
    rows.push({
      competencia: r.competencia,
      rate: rate.times(100).toDecimalPlaces(4).toString(),
      proportional: proportional !== null,
      before: before.toFixed(2),
      after: after.toFixed(2),
      note,
      source: r.fonte ?? null,
    });
    value = after;
    first = false;
  }
  return { ok: true, rows, rma: value.toFixed(2), until };
}
