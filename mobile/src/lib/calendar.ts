import { addBusinessDays, isValidISODate, nationalHolidays, parseISODate, toISODate } from '@orvya/shared';
import { addDaysIso, date as formatDate } from '@/lib/format';

/**
 * Contas de calendário sobre datas civis em texto: dia 'AAAA-MM-DD' e mês 'AAAA-MM'. Nada aqui lê o relógio nem o fuso do
 * aparelho; "hoje" vem de `todayIso()`, no fuso do escritório. Textos nesses formatos comparam-se como texto.
 */

export const WEEKDAYS_SHORT = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'] as const;
const WEEKDAYS = [
  'domingo',
  'segunda-feira',
  'terça-feira',
  'quarta-feira',
  'quinta-feira',
  'sexta-feira',
  'sábado',
] as const;
export const MONTHS = [
  'janeiro',
  'fevereiro',
  'março',
  'abril',
  'maio',
  'junho',
  'julho',
  'agosto',
  'setembro',
  'outubro',
  'novembro',
  'dezembro',
] as const;

/** Limites da navegação: cobrem qualquer data de um escritório e ficam longe dos anos que o `Date` trata à parte. */
export const FIRST_MONTH = '1900-01';
export const LAST_MONTH = '2199-12';

const pad = (value: number, length = 2) => String(value).padStart(length, '0');
const split = (value: string) => value.split('-').map(Number);

export const capitalize = (text: string) => text.charAt(0).toLocaleUpperCase('pt-BR') + text.slice(1);

export const isCivilMonth = (value: string) => isValidISODate(`${value}-01`);
/** Mês ('AAAA-MM') de um dia. */
export const monthOf = (iso: string) => iso.slice(0, 7);
/** 0 é domingo. */
export const weekdayOf = (iso: string) => parseISODate(iso).getUTCDay();

export const compareDates = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
/** O valor está dentro dos limites, que são inclusive. Serve para dias e para meses. */
export const isWithin = (value: string, min?: string | null, max?: string | null) =>
  !(min && value < min) && !(max && value > max);
/** O valor, ou o limite mais próximo quando ele está fora. */
export const clamp = (value: string, min?: string | null, max?: string | null) =>
  min && value < min ? min : max && value > max ? max : value;

/** Soma meses a um mês: `addMonths('2026-12', 1)` → '2027-01'. */
export function addMonths(month: string, count: number): string {
  const [year, number] = split(month);
  const total = year * 12 + number - 1 + count;
  return `${pad(Math.floor(total / 12), 4)}-${pad((((total % 12) + 12) % 12) + 1)}`;
}

export const startOfMonth = (month: string) => `${month}-01`;
export const endOfMonth = (month: string) => addDaysIso(startOfMonth(addMonths(month, 1)), -1);

/** Mesmo dia, meses depois; sem esse dia no mês, o último: 31/01 mais um mês é 28/02 ou 29/02. */
export const addMonthsIso = (iso: string, count: number) => {
  const month = addMonths(monthOf(iso), count);
  return clamp(`${month}-${iso.slice(8)}`, null, endOfMonth(month));
};

/** Domingo da semana. */
export const startOfWeek = (iso: string) => addDaysIso(iso, -weekdayOf(iso));
/** Sábado da semana. */
export const endOfWeek = (iso: string) => addDaysIso(iso, 6 - weekdayOf(iso));
/** Os sete dias da semana de uma data, do domingo ao sábado. */
export const weekDays = (iso: string) =>
  Array.from({ length: 7 }, (_, index) => addDaysIso(startOfWeek(iso), index));

/** O mês em seis semanas de domingo a sábado, com os dias dos meses vizinhos que as completam. */
export const monthMatrix = (month: string) =>
  Array.from({ length: 6 }, (_, week) => weekDays(addDaysIso(startOfMonth(month), week * 7)));

/** Do domingo da semana do dia 1º ao sábado da semana do último dia: o período que a visão de mês consulta. */
export const monthWeeksRange = (month: string) => ({
  from: startOfWeek(startOfMonth(month)),
  to: endOfWeek(endOfMonth(month)),
});

/** O próximo dia da semana pedido (0 é domingo), sempre depois da data. */
export const nextWeekday = (iso: string, weekday: number) =>
  addDaysIso(iso, (7 + weekday - weekdayOf(iso)) % 7 || 7);

const holidaysAround = (iso: string, days: number) => {
  // Cada ano tem mais de 200 dias úteis: a margem cobre todos os anos que a contagem pode atravessar.
  const span = Math.ceil(Math.abs(days) / 200) + 1;
  const year = split(iso)[0];
  return new Set(
    Array.from({ length: span * 2 + 1 }, (_, index) => nationalHolidays(year - span + index))
      .flat()
      .map((holiday) => holiday.date),
  );
};
/** Soma dias úteis, sem fins de semana nem feriados nacionais. Feriados do estado e da cidade não entram. */
export const addBusinessDaysIso = (iso: string, days: number) =>
  toISODate(addBusinessDays(parseISODate(iso), days, holidaysAround(iso, days)));
/** Nome do feriado nacional do dia, ou `null`. */
export const holidayName = (iso: string) =>
  nationalHolidays(split(iso)[0]).find((holiday) => holiday.date === iso)?.name ?? null;

/** "terça-feira" */
export const weekdayLabel = (iso: string) => WEEKDAYS[weekdayOf(iso)];
/** "Outubro de 2026" */
export const monthLabel = (month: string) => {
  const [year, number] = split(month);
  return `${capitalize(MONTHS[number - 1])} de ${year}`;
};
/** "22 de dezembro" */
export const dayMonthLabel = (iso: string) => {
  const [, month, day] = split(iso);
  return `${day} de ${MONTHS[month - 1]}`;
};
/** "22 de dezembro de 2026" */
export const longDateLabel = (iso: string) => `${dayMonthLabel(iso)} de ${split(iso)[0]}`;
/** "terça-feira, 22/12" */
export const weekdayDateLabel = (iso: string) => `${weekdayLabel(iso)}, ${formatDate(iso).slice(0, 5)}`;
/** "20/12 – 26/12/2026" */
export const rangeLabel = (from: string, to: string) => `${formatDate(from).slice(0, 5)} – ${formatDate(to)}`;
