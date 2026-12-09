// Utilidades de tempo previdenciário (RGPS Utilidades): soma de tempo, intervalos entre datas, conversor de tempo
// especial e prescrição de parcelas sucessivas. Regras conferidas com as calculadoras da Fábrica de Cálculos do TRF3
// (24/11/2026): ano financeiro (1 ano = 360 dias, 1 mês = 30 dias), intervalos da soma de tempo pelo DIAS360 do Excel,
// fator do conversor com duas casas e dias convertidos truncados. Código próprio do Orvya, escrito a partir das regras.
import {
  daysBetween,
  daysInMonthYM,
  isValidLocalDate,
  plusDays,
  plusMonthsClamped,
  ymd,
  type LocalDate,
} from '../engine/local-date';

export type Days360Method = 'US' | 'EXCEL' | 'EUROPEAN' | 'ACTUAL';

export const DAYS360_METHODS: { value: Days360Method; label: string }[] = [
  { value: 'US', label: '360 US/NASD' },
  { value: 'EXCEL', label: '360 Excel' },
  { value: 'EUROPEAN', label: '360 Europeu' },
  { value: 'ACTUAL', label: 'Dias corridos' },
];

const isLastOfFebruary = (y: number, m: number, d: number) => m === 2 && d === daysInMonthYM(y, 2);
const isLastOfMonth = (y: number, m: number, d: number) => d === daysInMonthYM(y, m);

/**
 * Dias entre duas datas (fim exclusivo, como o DIAS360 das planilhas):
 * - US/NASD: fim de fevereiro vira 30 nas duas pontas; o dia 31 do fim só vira 30 com o início em 30 ou 31;
 * - Excel (DIAS360 com método americano): início no último dia do mês vira 30; fim em 31 vira o dia 1 do mês seguinte
 *   quando o início é antes do dia 30, e 30 nos demais casos;
 * - Europeu (30E/360): todo dia 31 vira 30;
 * - Dias corridos: diferença real de dias.
 */
export function days360(start: LocalDate, end: LocalDate, method: Days360Method = 'EXCEL'): number {
  if (method === 'ACTUAL') return daysBetween(start, end);
  const a = ymd(start);
  const b = ymd(end);
  let { y: y1, m: m1, d: d1 } = a;
  let { y: y2, m: m2, d: d2 } = b;
  if (method === 'US') {
    if (isLastOfFebruary(y1, m1, d1) && isLastOfFebruary(y2, m2, d2)) d2 = 30;
    if (isLastOfFebruary(y1, m1, d1)) d1 = 30;
    if (d2 === 31 && d1 >= 30) d2 = 30;
    if (d1 === 31) d1 = 30;
  } else if (method === 'EXCEL') {
    if (isLastOfMonth(y1, m1, d1)) d1 = 30;
    if (d2 === 31) {
      if (d1 < 30) {
        d2 = 1;
        m2 += 1;
        if (m2 > 12) {
          m2 = 1;
          y2 += 1;
        }
      } else {
        d2 = 30;
      }
    }
  } else {
    if (d1 === 31) d1 = 30;
    if (d2 === 31) d2 = 30;
  }
  return (y2 - y1) * 360 + (m2 - m1) * 30 + (d2 - d1);
}

export interface Duration {
  negative: boolean;
  years: number;
  months: number;
  days: number;
}

/** Decompõe dias em anos, meses e dias pelo ano financeiro (360/30). */
export function splitDays(total: number): Duration {
  const negative = total < 0;
  let rest = Math.abs(Math.trunc(total));
  const years = Math.floor(rest / 360);
  rest -= years * 360;
  const months = Math.floor(rest / 30);
  return { negative, years, months, days: rest - months * 30 };
}

/**
 * "1a 2m 15d". Compacto (soma de tempo): sem as unidades à esquerda que são zero ("11m 29d", "27d"); completo
 * (intervalo e conversor): sempre "0a 11m 28d".
 */
export function formatDuration(total: number, mode: 'compact' | 'full' = 'compact'): string {
  const d = splitDays(total);
  const sign = d.negative ? '-' : '';
  if (mode === 'full') return `${sign}${d.years}a ${d.months}m ${d.days}d`;
  if (d.years) return `${sign}${d.years}a ${d.months}m ${d.days}d`;
  if (d.months) return `${sign}${d.months}m ${d.days}d`;
  return `${sign}${d.days}d`;
}

export const formatDayCount = (total: number): string =>
  `${total.toLocaleString('pt-BR')} ${Math.abs(total) === 1 ? 'dia' : 'dias'}`;

// ------------------------------------------------------------------ soma de tempo

export interface TimeTerm {
  sign: 1 | -1;
  /** Texto normalizado do termo: "1m 15d" para "45d"; o intervalo como foi digitado. */
  text: string;
  days: number;
  interval?: { start: LocalDate; end: LocalDate };
}

export type TimeExpression = { ok: true; days: number; terms: TimeTerm[] } | { ok: false; error: string };

const DATE_BR = /^(\d{2})\/(\d{2})\/(\d{4})$/;

/** "dd/mm/aaaa" → "aaaa-mm-dd", ou null quando a data não existe. */
export function parseDateBR(text: string): LocalDate | null {
  const m = DATE_BR.exec(text.trim());
  if (!m) return null;
  const iso = `${m[3]}-${m[2]}-${m[1]}`;
  return isValidLocalDate(iso) ? iso : null;
}

export const formatDateBR = (d: LocalDate): string => d.split('-').reverse().join('/');

/**
 * Expressão da soma de tempo: termos com unidades (`3a 5m 3d`, `5m`, `12d`) ou intervalos entre datas
 * (`01/03/1990 a 01/04/1990`, pelo DIAS360 do Excel), somados e subtraídos com `+` e `-`.
 */
export function parseTimeExpression(input: string): TimeExpression {
  const text = input.replace(/[−–]/g, '-').trim();
  if (!text)
    return {
      ok: false,
      error: 'Digite um tempo, como 3a 5m 3d, ou um intervalo, como 01/03/1990 a 01/04/1990.',
    };
  const terms: TimeTerm[] = [];
  // As datas usam "/", então "+" e "-" são sempre operadores (com ou sem espaço em volta).
  const parts = text.split(/\s*([+-])\s*/);
  let sign: 1 | -1 = 1;
  let expectTerm = true;
  for (const raw of parts) {
    const part = raw.trim();
    if (part === '') continue;
    if (part === '+' || part === '-') {
      sign = part === '-' ? (sign === -1 && expectTerm ? 1 : -1) : sign;
      expectTerm = true;
      continue;
    }
    const interval = /^(\d{2}\/\d{2}\/\d{4})\s+a\s+(\d{2}\/\d{2}\/\d{4})$/i.exec(part);
    if (interval) {
      const start = parseDateBR(interval[1]);
      const end = parseDateBR(interval[2]);
      if (!start || !end) return { ok: false, error: `Data inválida em "${part}".` };
      terms.push({
        sign,
        text: `${interval[1]} a ${interval[2]}`,
        days: days360(start, end, 'EXCEL'),
        interval: { start, end },
      });
    } else {
      const units = part.split(/\s+/);
      let total = 0;
      for (const unit of units) {
        const u = /^(\d{1,6})([amd])$/i.exec(unit);
        if (!u)
          return {
            ok: false,
            error: `Não entendi "${unit}". Use a para anos, m para meses e d para dias, ou duas datas separadas por a.`,
          };
        const n = Number(u[1]);
        total += u[2].toLowerCase() === 'a' ? n * 360 : u[2].toLowerCase() === 'm' ? n * 30 : n;
      }
      terms.push({ sign, text: formatDuration(total), days: total });
    }
    sign = 1;
    expectTerm = false;
  }
  if (!terms.length || expectTerm) return { ok: false, error: 'A expressão termina com um operador.' };
  return { ok: true, days: terms.reduce((s, t) => s + t.sign * t.days, 0), terms };
}

// ------------------------------------------------------------------ conversor especial

export type CountKind = 'COMUM' | 'ESPECIAL_15' | 'ESPECIAL_20' | 'ESPECIAL_25';
export type Sex = 'M' | 'F';

export const COUNT_KINDS: { value: CountKind; label: string }[] = [
  { value: 'COMUM', label: 'Comum' },
  { value: 'ESPECIAL_15', label: 'Especial 15' },
  { value: 'ESPECIAL_20', label: 'Especial 20' },
  { value: 'ESPECIAL_25', label: 'Especial 25' },
];

const yearsOf = (kind: CountKind, sex: Sex) =>
  kind === 'COMUM' ? (sex === 'M' ? 35 : 30) : Number(kind.slice(9));

/** Fator de conversão com duas casas: tempo exigido no destino ÷ tempo exigido na origem (Comum: 35 anos H, 30 M). */
export function specialFactor(from: CountKind, to: CountKind, sex: Sex): number {
  return Math.round((yearsOf(to, sex) / yearsOf(from, sex)) * 100) / 100;
}

/** Dias convertidos, truncados: conta inteira sobre o fator em centésimos (sem erro de ponto flutuante). */
export function convertDays(days: number, factor: number): number {
  const cents = Math.round(factor * 100);
  return Math.floor((Math.trunc(days) * cents) / 100);
}

// ------------------------------------------------------------------ intervalo

export interface IntervalResult {
  days: number;
  text: string;
}

export function interval(start: LocalDate, end: LocalDate, method: Days360Method): IntervalResult {
  const days = days360(start, end, method);
  return { days, text: formatDuration(days, 'full') };
}

// ------------------------------------------------------------------ prescrição de parcelas sucessivas

export interface PrescriptionInput {
  /** Prazo em meses (60: Decreto 20.910/1932, art. 1º, e Lei 8.213/1991, art. 103, parágrafo único). */
  months: number;
  firstDue: LocalDate;
  lastDue: LocalDate;
  /** Ajuizamento ou data prevista. */
  filing: LocalDate;
  interruption?: { date: LocalDate; effect: 'FULL' | 'HALF' } | null;
  /** Fim em branco: suspensão até o ajuizamento. */
  suspension?: { start: LocalDate; end?: LocalDate | null } | null;
}

export type PrescriptionStatus = 'NONE' | 'PARTIAL' | 'TOTAL';

export const PRESCRIPTION_LABELS: Record<PrescriptionStatus, string> = {
  NONE: 'Sem parcelas prescritas',
  PARTIAL: 'Prescrição parcial',
  TOTAL: 'Prescrição total',
};

export type PrescriptionResult =
  | {
      ok: true;
      status: PrescriptionStatus;
      /** Parcelas com vencimento antes desta data estão prescritas. */
      cutoff: LocalDate;
      prescribed: { start: LocalDate; end: LocalDate } | null;
      notPrescribed: { start: LocalDate; end: LocalDate } | null;
      memory: string[];
    }
  | { ok: false; error: string };

/**
 * Corte na dívida: o ajuizamento menos os dias de suspensão e, depois, menos o prazo em meses. Com marco interruptivo
 * anterior, as parcelas não prescritas na data dele ficam preservadas enquanto o prazo reiniciado (integral ou pela
 * metade, com arredondamento para baixo, sem reduzir o prazo original) não terminar antes do ajuizamento. Não calcula
 * valores, decadência nem prescrição do fundo de direito.
 */
export function prescription(input: PrescriptionInput): PrescriptionResult {
  const { months, firstDue, lastDue, filing } = input;
  if (!Number.isInteger(months) || months < 1 || months > 600)
    return { ok: false, error: 'Informe o prazo em meses (de 1 a 600).' };
  for (const [d, label] of [
    [firstDue, 'o vencimento da primeira parcela'],
    [lastDue, 'o vencimento da última parcela'],
    [filing, 'a data do ajuizamento'],
  ] as const) {
    if (!d || !isValidLocalDate(d)) return { ok: false, error: `Informe ${label}.` };
  }
  if (lastDue < firstDue) return { ok: false, error: 'A última parcela não pode vencer antes da primeira.' };
  if (lastDue > filing)
    return { ok: false, error: 'A última parcela não pode ser posterior ao ajuizamento.' };
  const memory = [`Prazo prescricional: ${months} meses. Ajuizamento: ${formatDateBR(filing)}.`];

  // Suspensão: dias em que o prazo não corre, dentro da janela que chega ao ajuizamento.
  let suspended = 0;
  let suspensionNote: string | null = null;
  const s = input.suspension;
  if (s?.start) {
    if (!isValidLocalDate(s.start)) return { ok: false, error: 'Data inicial da suspensão inválida.' };
    if (s.end && (!isValidLocalDate(s.end) || s.end < s.start))
      return { ok: false, error: 'O fim da suspensão não pode ser anterior ao início.' };
    if (s.start >= filing) return { ok: false, error: 'A suspensão precisa começar antes do ajuizamento.' };
    const last = s.end && s.end < filing ? s.end : plusDays(filing, -1);
    // A janela recua com a própria suspensão: repete até estabilizar (no máximo duas voltas, um só intervalo).
    for (let i = 0; i < 4; i++) {
      const windowStart = plusMonthsClamped(plusDays(filing, -suspended), -months);
      const from = s.start > windowStart ? s.start : windowStart;
      const next = from > last ? 0 : daysBetween(from, last) + 1;
      if (next === suspended) break;
      suspended = next;
    }
    const until = s.end && s.end < filing ? formatDateBR(s.end) : `o ajuizamento (${formatDateBR(filing)})`;
    suspensionNote = `Suspensão: ${formatDateBR(s.start)} até ${until}, ${formatDayCount(suspended)}, ${suspended > 0 ? 'com efeito sobre a dívida' : 'sem efeito sobre a dívida'}.`;
  }
  let cutoff = plusMonthsClamped(plusDays(filing, -suspended), -months);

  let interruptionNote: string | null = null;
  const it = input.interruption;
  if (it?.date) {
    if (!isValidLocalDate(it.date)) return { ok: false, error: 'Data do marco interruptivo inválida.' };
    if (it.date >= filing)
      return { ok: false, error: 'O marco interruptivo precisa ser anterior ao ajuizamento.' };
    const restart = it.effect === 'HALF' ? Math.floor(months / 2) : months;
    interruptionNote = `Marco interruptivo anterior: ${formatDateBR(it.date)} — reinício ${it.effect === 'HALF' ? 'pela metade' : 'integral'} por ${restart} meses.`;
    const preserved = plusMonthsClamped(it.date, -months);
    // O prazo reiniciado não pode terminar antes do ajuizamento (descontada a suspensão posterior ao marco).
    const restartEnds = plusMonthsClamped(it.date, restart);
    if (plusDays(filing, -suspended) <= restartEnds && preserved < cutoff) cutoff = preserved;
  }

  let status: PrescriptionStatus;
  let prescribed: { start: LocalDate; end: LocalDate } | null = null;
  let notPrescribed: { start: LocalDate; end: LocalDate } | null = null;
  if (firstDue >= cutoff) {
    status = 'NONE';
    notPrescribed = { start: firstDue, end: lastDue };
    memory.push(`Período não prescrito: ${formatDateBR(firstDue)} a ${formatDateBR(lastDue)}.`);
  } else if (lastDue < cutoff) {
    status = 'TOTAL';
    prescribed = { start: firstDue, end: lastDue };
    memory.push(`Período prescrito: ${formatDateBR(firstDue)} a ${formatDateBR(lastDue)}.`);
    memory.push(`Data de corte na dívida: ${formatDateBR(cutoff)}.`);
  } else {
    status = 'PARTIAL';
    prescribed = { start: firstDue, end: plusDays(cutoff, -1) };
    notPrescribed = { start: cutoff, end: lastDue };
    memory.push(`Período prescrito: ${formatDateBR(prescribed.start)} a ${formatDateBR(prescribed.end)}.`);
    memory.push(`Período não prescrito: ${formatDateBR(cutoff)} a ${formatDateBR(lastDue)}.`);
    memory.push(`Data de corte na dívida: ${formatDateBR(cutoff)}.`);
  }
  if (interruptionNote) memory.push(interruptionNote);
  if (suspensionNote) memory.push(suspensionNote);
  return { ok: true, status, cutoff, prescribed, notPrescribed, memory };
}
