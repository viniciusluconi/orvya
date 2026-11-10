import { useState, type ReactNode } from 'react';
import { Chip, DateInput, Field, Icon, MultiSelectFilter, Select } from '@orvya/ui';
import { date } from '@/lib/format';
import { matchingPreset, PERIOD_PRESETS, presetRange, type PeriodPreset } from './filterUtils';

export function FilterFields({ children }: { children: ReactNode }) {
  return <div className="grid min-w-0 grid-cols-1 items-start gap-4 sm:grid-cols-2 2xl:grid-cols-3">{children}</div>;
}

export function ReportMultiSelect({ label, value, options, onChange }: {
  label: string;
  value: string[];
  options: { value: string; label: string }[];
  onChange: (value: string[]) => void;
}) {
  return <Field label={label}>
    <MultiSelectFilter immediate className="w-full justify-between" aria-label={`${label}: ${value.length ? `Selecionados (${value.length})` : 'Todos'}`} label={value.length ? 'Selecionados' : 'Todos'} title={label} value={value} onChange={onChange} options={options} />
    {value.length > 0 && <div className="flex flex-wrap gap-1">{value.map(id => <Chip key={id} onRemove={() => onChange(value.filter(item => item !== id))}>{options.find(option => option.value === id)?.label ?? 'Selecionado'}</Chip>)}</div>}
  </Field>;
}

export function MoreFilters({ children, count }: { children: ReactNode; count: number }) {
  return <details className="group/more rounded-lg border border-border">
    <summary className="flex cursor-pointer list-none items-center gap-2 rounded-lg bg-border px-4 py-3 text-sm font-normal outline-none hover:bg-border focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
      <Icon name="tune" size={18} />
      Mais filtros
      {count > 0 && <span className="rounded-md bg-primary/10 px-2 py-0.5 text-xs text-primary-text">{count} {count === 1 ? 'ativo' : 'ativos'}</span>}
      <Icon name="keyboard_arrow_down" size={18} className="ml-auto" />
    </summary>
    <div className="border-t border-border p-4"><FilterFields>{children}</FilterFields></div>
  </details>;
}

export function ReportPeriod({ value, onChange, label = 'Período', hint }: {
  value: { from?: string; to?: string };
  onChange: (range: { from?: string; to?: string }) => void;
  label?: string;
  hint?: string;
}) {
  const [custom, setCustom] = useState(false);
  const preset = custom ? 'custom' : matchingPreset(value);
  return <div className="space-y-3 rounded-lg bg-muted/40 p-4">
    <FilterFields>
      <Field label={label} htmlFor="rp-period-range">
        <Select id="rp-period-range" value={preset} options={PERIOD_PRESETS} onChange={event => {
          const next = event.target.value as PeriodPreset;
          setCustom(next === 'custom');
          if (next !== 'custom') onChange(presetRange(next));
        }} />
      </Field>
      {preset === 'custom' && <>
        <Field label="Data inicial" htmlFor="rp-from"><DateInput id="rp-from" value={value.from || null} onChange={from => onChange({ ...value, from: from || undefined })} /></Field>
        <Field label="Data final" htmlFor="rp-to"><DateInput id="rp-to" value={value.to || null} onChange={to => onChange({ ...value, to: to || undefined })} /></Field>
      </>}
    </FilterFields>
    {(hint || value.from || value.to) && <p className="m-0 text-xs text-muted-foreground">
      {preset !== 'custom' && value.from && value.to && <span>{date(value.from)} a {date(value.to)}. </span>}{hint}
    </p>}
  </div>;
}
