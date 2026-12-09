import { useState, type ReactNode } from 'react';
import { Badge, Chip, DateInput, Disclosure, Field, MultiSelectFilter, Select } from '@orvya/ui';
import { date } from '@/lib/format';
import { matchingPreset, PERIOD_PRESETS, presetRange, type PeriodPreset } from './filterUtils';

/** Grade dos filtros: uma coluna no celular, duas no tablet e três a partir de 1280 px. */
export function FilterFields({ children }: { children: ReactNode }) {
  return (
    <div className="grid min-w-0 grid-cols-1 items-start gap-4 sm:grid-cols-2 xl:grid-cols-3">{children}</div>
  );
}

export function ReportMultiSelect({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string[];
  options: { value: string; label: string }[];
  onChange: (value: string[]) => void;
}) {
  return (
    <Field label={label}>
      <MultiSelectFilter
        immediate
        className="w-full justify-between"
        aria-label={`${label}: ${value.length ? `Selecionados (${value.length})` : 'Todos'}`}
        label={value.length ? 'Selecionados' : 'Todos'}
        title={label}
        value={value}
        onChange={onChange}
        options={options}
      />
      {value.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {value.map((id) => (
            <Chip key={id} onRemove={() => onChange(value.filter((item) => item !== id))}>
              {options.find((option) => option.value === id)?.label ?? 'Selecionado'}
            </Chip>
          ))}
        </div>
      )}
    </Field>
  );
}

/**
 * Filtros adicionais recolhíveis, no componente compartilhado `Disclosure` (o mesmo das gavetas e formulários do
 * aplicativo). Fica montado quando recolhido, para os campos guardarem o valor; a contagem mostra os ativos mesmo
 * fechado.
 */
export function MoreFilters({ children, count }: { children: ReactNode; count: number }) {
  return (
    <Disclosure
      keepMounted
      title={
        <>
          Mais filtros
          {count > 0 && (
            <Badge tone="primary" className="ml-1">
              {count} {count === 1 ? 'ativo' : 'ativos'}
            </Badge>
          )}
        </>
      }
    >
      <FilterFields>{children}</FilterFields>
    </Disclosure>
  );
}

/**
 * Período nos mesmos campos da grade (`FilterFields`): o atalho mostra as datas que cobre logo abaixo dele e
 * "Escolher datas" acrescenta a data inicial e a final ao lado.
 */
export function ReportPeriod({
  value,
  onChange,
  label = 'Período',
}: {
  value: { from?: string; to?: string };
  onChange: (range: { from?: string; to?: string }) => void;
  label?: string;
}) {
  const [custom, setCustom] = useState(false);
  const preset = custom ? 'custom' : matchingPreset(value);
  return (
    <>
      <Field
        label={label}
        htmlFor="rp-period-range"
        hint={
          preset !== 'custom' && value.from && value.to
            ? `${date(value.from)} a ${date(value.to)}`
            : undefined
        }
      >
        <Select
          id="rp-period-range"
          value={preset}
          options={PERIOD_PRESETS}
          onChange={(event) => {
            const next = event.target.value as PeriodPreset;
            setCustom(next === 'custom');
            if (next !== 'custom') onChange(presetRange(next));
          }}
        />
      </Field>
      {preset === 'custom' && (
        <>
          <Field label="Data inicial" htmlFor="rp-from">
            <DateInput
              id="rp-from"
              value={value.from || null}
              onChange={(from) => onChange({ ...value, from: from || undefined })}
            />
          </Field>
          <Field label="Data final" htmlFor="rp-to">
            <DateInput
              id="rp-to"
              value={value.to || null}
              onChange={(to) => onChange({ ...value, to: to || undefined })}
            />
          </Field>
        </>
      )}
    </>
  );
}
