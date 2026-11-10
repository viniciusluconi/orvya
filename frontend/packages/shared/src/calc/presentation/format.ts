// presentation/format.ts
import { D, roundDisplay, roundFactorDisplay } from '../engine/decimal';
import { isValidLocalDate, type LocalDate } from '../engine/local-date';
import type { DecimalString } from '../engine/types';

const group = (int: string) => int.replace(/\B(?=(\d{3})+(?!\d))/g, '.');

/** Valor monetário pt-BR com roundDisplay: "1234567.895" → "1.234.567,90"; "-54" → "-54,00". Nunca usa `number`. */
export function formatMoney(x: DecimalString): string {
  const d = roundDisplay(D(x));
  const [int, frac] = d.abs().toFixed(2).split('.');
  return `${d.isNeg() && !d.isZero() ? '-' : ''}${group(int)},${frac}`;
}
export const formatBRL = (x: DecimalString): string => `R$ ${formatMoney(x)}`;
/** Percentual com 2 casas: "10" → "10,00". */
export const formatPct = (x: DecimalString): string => formatMoney(x);
/** Fator com até 15 dígitos significativos, sem zeros à direita: "1.075026788990540" → "1,07502678899054". */
export const formatFactor = (x: DecimalString): string =>
  roundFactorDisplay(D(x)).toFixed().replace('.', ',');
/** 'YYYY-MM-DD' → 'DD/MM/AAAA'. */
export const formatDate = (d: LocalDate): string => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
/** 'YYYY-MM' ou 'YYYY-MM-DD' → 'MM/AAAA'. */
export const formatMonth = (ym: string): string => `${ym.slice(5, 7)}/${ym.slice(0, 4)}`;
/** Data e hora no fuso de Brasília: ISO 8601 → 'DD/MM/AAAA HH:MM'. */
export function formatDateTimeBR(iso: string): string {
  const parts = new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(iso));
  const v = (t: string) => parts.find((p) => p.type === t)!.value;
  return `${v('day')}/${v('month')}/${v('year')} ${v('hour')}:${v('minute')}`;
}

/** Máscara de data da interface: 'DD/MM/AAAA' (ou 'AAAA-MM-DD' colado) → LocalDate; null se inválida. */
export function parseDateBR(s: string): LocalDate | null {
  const t = s.trim();
  const iso = /^\d{4}-\d{2}-\d{2}$/.test(t)
    ? t
    : /^(\d{2})\/(\d{2})\/(\d{4})$/.test(t)
      ? `${t.slice(6)}-${t.slice(3, 5)}-${t.slice(0, 2)}`
      : '';
  return iso && isValidLocalDate(iso) ? iso : null;
}
/** Máscara monetária/percentual: '1.234,56' → '1234.56'; '-0,50' → '-0.50'; null se malformado. */
export function parseNumberBR(s: string): DecimalString | null {
  const t = s.trim();
  if (!/^-?\d{1,3}(\.\d{3})*(,\d+)?$|^-?\d+(,\d+)?$/.test(t)) return null;
  return t.replace(/\./g, '').replace(',', '.');
}
