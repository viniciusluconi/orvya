import { MultiSelectFilter, type Option } from '@orvya/ui';

/** Adapta a seleção centralizada ao formato da querystring do painel. */
export function MultiFilter({ label, value, options, onChange }: { label: string; value?: string; options: Option[]; onChange: (v: string | null) => void }) {
  return <MultiSelectFilter immediate label={label} value={value ? value.split(',').filter(Boolean) : []} options={options} onChange={(selected) => onChange(selected.length ? selected.join(',') : null)} />;
}
