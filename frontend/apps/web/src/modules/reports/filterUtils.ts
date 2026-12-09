import { todayIso } from '@/lib/format';
import { defaults, type Filters, type ReportType } from './config';

// Seleções vazias não alteram o filtro; objetos ordenados permitem comparar sem depender da ordem das edições.
function canonical(value: unknown): unknown {
  if (value === '' || value === null || value === undefined) return undefined;
  if (Array.isArray(value)) return value.length ? [...value].sort() : undefined;
  if (typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key, item]) => key !== 'includeOverdue' || item !== false)
        .map(([key, item]) => [key, canonical(item)] as const)
        .filter(([, item]) => item !== undefined)
        .sort(([a], [b]) => a.localeCompare(b)),
    );
  return value;
}

export const filtersEqual = (a: Filters, b: Filters) =>
  JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));

export function customFilterCount(type: ReportType, filters: Filters, keys = Object.keys(filters)) {
  const initial = defaults(type);
  return keys.filter((key) => {
    const value = key === 'includeOverdue' && !filters[key] ? undefined : filters[key];
    return JSON.stringify(canonical(value)) !== JSON.stringify(canonical(initial[key]));
  }).length;
}

export type PeriodPreset = 'all' | 'today' | 'week' | 'month' | 'last30' | 'custom';
export const PERIOD_PRESETS: { value: PeriodPreset; label: string }[] = [
  { value: 'all', label: 'Todo o período' },
  { value: 'today', label: 'Hoje' },
  { value: 'week', label: 'Esta semana' },
  { value: 'month', label: 'Este mês' },
  { value: 'last30', label: 'Últimos 30 dias' },
  { value: 'custom', label: 'Escolher datas' },
];

export function presetRange(preset: PeriodPreset, today = todayIso()): { from?: string; to?: string } {
  const day = new Date(`${today}T12:00:00Z`);
  const iso = (value: Date) => value.toISOString().slice(0, 10);
  if (preset === 'today') return { from: today, to: today };
  if (preset === 'last30') return { from: iso(new Date(day.getTime() - 29 * 86400000)), to: today };
  if (preset === 'week') {
    const start = new Date(day.getTime() - ((day.getUTCDay() + 6) % 7) * 86400000);
    return { from: iso(start), to: iso(new Date(start.getTime() + 6 * 86400000)) };
  }
  if (preset === 'month')
    return {
      from: `${today.slice(0, 7)}-01`,
      to: iso(new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + 1, 0, 12))),
    };
  return {};
}

export function matchingPreset(range: { from?: string; to?: string }): PeriodPreset {
  if (!range.from && !range.to) return 'all';
  return (
    PERIOD_PRESETS.find(({ value }) => value !== 'custom' && filtersEqual(presetRange(value), range))
      ?.value ?? 'custom'
  );
}
