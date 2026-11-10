import { formatInTimeZone, fromZonedTime } from 'date-fns-tz';

/** Fuso das rotinas globais e de todo "hoje" calculado no servidor sem usuário. */
export const APP_TIMEZONE = 'America/Sao_Paulo';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Chave de data "aaaa-mm-dd" do instante informado, no fuso informado. */
export function dateKeyInTimezone(date: Date, timeZone: string = APP_TIMEZONE): string {
  return formatInTimeZone(date, timeZone, 'yyyy-MM-dd');
}

/** Hoje ("aaaa-mm-dd") no fuso informado. */
export function todayKey(timeZone: string = APP_TIMEZONE): string {
  return dateKeyInTimezone(new Date(), timeZone);
}

export { isValidISODate as isDateKey } from "@orvya/shared";

/** Soma dias de calendário a uma chave "aaaa-mm-dd". */
export function addDaysToKey(key: string, days: number): string {
  const date = new Date(`${key}T00:00:00.000Z`);
  return new Date(date.getTime() + days * DAY_MS).toISOString().slice(0, 10);
}

/** Próxima meia-noite local: usada para retomar uma cota diária sem depender do fuso do host. */
export function nextDayStart(date = new Date(), timeZone = APP_TIMEZONE): Date {
  return fromZonedTime(`${addDaysToKey(dateKeyInTimezone(date, timeZone), 1)}T00:00:00`, timeZone);
}

/** Converte "aaaa-mm-dd" para o `Date` usado nas colunas `@db.Date`. */
export { parseISODate as keyToDbDate } from "@orvya/shared";
