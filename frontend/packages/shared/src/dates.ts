// Datas, feriados nacionais e dias úteis (doc 01 §5.2). Todas as funções trabalham com datas "puras" em UTC (YYYY-MM-DD).

export const toISODate = (d: Date) => d.toISOString().slice(0, 10);
export const parseISODate = (s: string) => new Date(`${s.slice(0, 10)}T00:00:00.000Z`);
/** Valida o calendário, inclusive anos bissextos, sem normalizar datas inexistentes. */
export function isValidISODate(value: string): boolean {
  if (!/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = parseISODate(value);
  return Number.isFinite(date.getTime()) && toISODate(date) === value;
}
export const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86400000);

/** Domingo de Páscoa (algoritmo de Meeus/Jones/Butcher). */
export function easterSunday(year: number): Date {
  const a = year % 19,
    b = Math.floor(year / 100),
    c = year % 100,
    d = Math.floor(b / 4),
    e = b % 4;
  const f = Math.floor((b + 8) / 25),
    g = Math.floor((b - f + 1) / 3),
    h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4),
    k = c % 4,
    l = (32 + 2 * e + 2 * i - h - k) % 7,
    m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31),
    day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(year, month - 1, day));
}

export interface HolidayDef {
  date: string;
  name: string;
}

/** Feriados nacionais (fixos + móveis: Carnaval, Sexta-feira Santa, Corpus Christi). */
export function nationalHolidays(year: number): HolidayDef[] {
  const fixed: [string, string][] = [
    ['01-01', 'Confraternização Universal'],
    ['04-21', 'Tiradentes'],
    ['05-01', 'Dia do Trabalho'],
    ['09-07', 'Independência do Brasil'],
    ['10-12', 'Nossa Senhora Aparecida'],
    ['11-02', 'Finados'],
    ['11-15', 'Proclamação da República'],
    ['11-20', 'Dia Nacional de Zumbi e da Consciência Negra'],
    ['12-25', 'Natal'],
  ];
  const easter = easterSunday(year);
  const movable: HolidayDef[] = [
    { date: toISODate(addDays(easter, -48)), name: 'Carnaval (segunda-feira)' },
    { date: toISODate(addDays(easter, -47)), name: 'Carnaval (terça-feira)' },
    { date: toISODate(addDays(easter, -2)), name: 'Sexta-feira Santa' },
    { date: toISODate(addDays(easter, 60)), name: 'Corpus Christi' },
  ];
  return [...fixed.map(([md, name]) => ({ date: `${year}-${md}`, name })), ...movable].sort((x, y) =>
    x.date.localeCompare(y.date),
  );
}

export const isWeekend = (d: Date) => d.getUTCDay() === 0 || d.getUTCDay() === 6;

export function isBusinessDay(d: Date, holidays: Set<string>): boolean {
  return !isWeekend(d) && !holidays.has(toISODate(d));
}

/** Soma (ou subtrai, se n<0) dias úteis ou corridos a uma data. */
export function addBusinessDays(start: Date, n: number, holidays: Set<string>, businessDays = true): Date {
  if (!businessDays) return addDays(start, n);
  const step = n >= 0 ? 1 : -1;
  let remaining = Math.abs(n);
  let cur = start;
  while (remaining > 0) {
    cur = addDays(cur, step);
    if (isBusinessDay(cur, holidays)) remaining--;
  }
  return cur;
}

export function countBusinessDays(from: Date, to: Date, holidays: Set<string>): number {
  let count = 0;
  for (let cur = addDays(from, 1); cur <= to; cur = addDays(cur, 1))
    if (isBusinessDay(cur, holidays)) count++;
  return count;
}

/**
 * Suspensão do curso dos prazos de 20 de dezembro a 20 de janeiro, inclusive (CPC, art. 220; CPP, art. 798-A). Os dias
 * continuam úteis para a publicação; só não contam no prazo.
 */
export function isRecessSuspension(d: Date): boolean {
  const monthDay = toISODate(d).slice(5);
  return monthDay >= '12-20' || monthDay <= '01-20';
}

export interface DeadlineCount {
  /** Data da publicação: o 1º dia útil seguinte à disponibilização (ou a própria data, com `fromPublication`). */
  published: Date;
  /** 1º dia da contagem: o 1º dia útil, fora da suspensão, seguinte à publicação. */
  start: Date;
  due: Date;
  /** A suspensão de 20/12 a 20/01 entrou na contagem. */
  suspended: boolean;
}

/**
 * Prazo de uma intimação pelo Diário de Justiça Eletrônico (o mesmo `Dates::deadline` do backend). A publicação é o 1º
 * dia útil seguinte à disponibilização e a contagem começa no 1º dia útil seguinte à publicação (Lei 11.419/2006, art.
 * 4º, §§ 3º e 4º; CPC, art. 224, §§ 2º e 3º). Em dias úteis, só contam os dias úteis; em dias corridos, todos, e o
 * vencimento em dia sem expediente passa para o 1º dia útil seguinte (CPC, art. 224, § 1º). Com `suspension`, os dias
 * de 20/12 a 20/01 não contam (CPC, art. 220).
 */
export function deadline(
  date: Date,
  days: number,
  holidays: Set<string>,
  {
    businessDays = true,
    suspension = true,
    fromPublication = false,
  }: { businessDays?: boolean; suspension?: boolean; fromPublication?: boolean } = {},
): DeadlineCount {
  const total = Math.max(1, Math.trunc(days));
  const suspended = (d: Date) => suspension && isRecessSuspension(d);
  const workable = (d: Date) => isBusinessDay(d, holidays) && !suspended(d);
  const published = fromPublication ? date : addBusinessDays(date, 1, holidays);
  let crossed = false;
  let start = published;
  do {
    start = addDays(start, 1);
    crossed ||= suspended(start);
  } while (!workable(start));
  let due = start;
  for (let remaining = total - 1; remaining > 0;) {
    due = addDays(due, 1);
    if (suspended(due)) {
      crossed = true;
      continue;
    }
    if (!businessDays || isBusinessDay(due, holidays)) remaining--;
  }
  while (!workable(due)) {
    crossed ||= suspended(due);
    due = addDays(due, 1);
  }
  return { published, start, due, suspended: crossed };
}
