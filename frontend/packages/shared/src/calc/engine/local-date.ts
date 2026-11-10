// engine/local-date.ts
export type LocalDate = string; // 'YYYY-MM-DD', sem fuso horário
const RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 86_400_000;
export const MIN_YEAR = 1900; // Date.UTC trata anos 0–99 como 1900–1999: nunca aceite anos fora da faixa
export const MAX_YEAR = 2199;

export const ymd = (d: LocalDate) => {
  const m = RE.exec(d)!;
  return { y: +m[1], m: +m[2], d: +m[3] };
};
export const daysInMonthYM = (y: number, m: number): number => new Date(Date.UTC(y, m, 0)).getUTCDate();
export const isValidLocalDate = (s: string): boolean => {
  const m = RE.exec(s);
  if (!m) return false;
  const [y, mo, d] = [+m[1], +m[2], +m[3]];
  return y >= MIN_YEAR && y <= MAX_YEAR && mo >= 1 && mo <= 12 && d >= 1 && d <= daysInMonthYM(y, mo);
};
export const toEpochDay = (d: LocalDate): number => {
  const p = ymd(d);
  return Date.UTC(p.y, p.m - 1, p.d) / DAY_MS;
};
export const fromEpochDay = (n: number): LocalDate => new Date(n * DAY_MS).toISOString().slice(0, 10);
export const plusDays = (d: LocalDate, n: number): LocalDate => fromEpochDay(toEpochDay(d) + n);
export const daysBetween = (a: LocalDate, b: LocalDate): number => toEpochDay(b) - toEpochDay(a);
export const daysInMonth = (d: LocalDate): number => {
  const p = ymd(d);
  return daysInMonthYM(p.y, p.m);
};
/** Competência: ano × 12 + (mês − 1). */
export const comp = (d: LocalDate): number => {
  const p = ymd(d);
  return p.y * 12 + (p.m - 1);
};
const pad = (n: number, width: number) => String(n).padStart(width, '0');
export const compToDate = (c: number, day = 1): LocalDate =>
  `${pad(Math.floor(c / 12), 4)}-${pad((c % 12) + 1, 2)}-${pad(day, 2)}`;
/** 'YYYY-MM' da competência. */
export const compToYm = (c: number): string => compToDate(c).slice(0, 7);
export const firstOfMonth = (d: LocalDate): LocalDate => `${d.slice(0, 8)}01`;
export const lastOfMonth = (d: LocalDate): LocalDate => {
  const p = ymd(d);
  return compToDate(comp(d), daysInMonthYM(p.y, p.m));
};
export const nextMonthStart = (d: LocalDate): LocalDate => compToDate(comp(d) + 1, 1);
export const plusMonthsClamped = (d: LocalDate, n: number): LocalDate => {
  const p = ymd(d);
  const c = comp(d) + n;
  const y = Math.floor(c / 12);
  const m = (c % 12) + 1;
  return compToDate(c, Math.min(p.d, daysInMonthYM(y, m)));
};
/** Dia da semana ISO: 1 = segunda … 6 = sábado, 7 = domingo. */
export const isoWeekday = (d: LocalDate): number => {
  const w = new Date(toEpochDay(d) * DAY_MS).getUTCDay();
  return w === 0 ? 7 : w;
};
export const maxDate = (a: LocalDate, b: LocalDate): LocalDate => (a > b ? a : b);
export const minDate = (a: LocalDate, b: LocalDate): LocalDate => (a < b ? a : b);
