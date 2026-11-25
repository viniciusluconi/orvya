import { useEffect, useRef, useState } from 'react';
import type { ActivityTitleItem, ActivityTitleType } from '@orvya/shared';
import { Select } from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { TitleItemModal } from './TitleItemModal';
import { useTitleItems } from './title-items';

/** Compara nomes sem acentos (as marcas que o NFD separa) nem caixa. */
const normalize = (name: string) => name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();

/**
 * Título da atividade escolhido no catálogo do tipo. O cadastro fica no botão "+" do `Select`, que abre o
 * `TitleItemModal`; o item salvo entra no catálogo e já volta selecionado.
 */
export function ActivityTitleSelect({ type, value, onChange, invalid, legacyTitle, suggestedTitle }: {
  type: ActivityTitleType;
  value: string;
  onChange: (item: ActivityTitleItem | null) => void;
  invalid?: boolean;
  legacyTitle?: string;
  suggestedTitle?: string;
}) {
  const items = useTitleItems(type);
  const [registering, setRegistering] = useState(false);
  const suggested = useRef(false);
  useEffect(() => {
    if (!suggestedTitle || !items.data || suggested.current) return;
    suggested.current = true;
    if (value || legacyTitle) return;
    const match = items.data.find((item) => normalize(item.name) === normalize(suggestedTitle));
    if (match) onChange(match);
  }, [items.data, suggestedTitle, value, legacyTitle, onChange]);
  return (
    <>
      <Select placeholderOnly id="af-title" value={value || (legacyTitle ? '__legacy__' : '')} invalid={invalid} disabled={items.isLoading}
        placeholder={items.isLoading ? 'Carregando títulos…' : 'Selecione um título'}
        onCreate={items.isError ? undefined : () => { setRegistering(true); }}
        onChange={(e) => {
          onChange(items.data?.find((item) => item.id === e.target.value) ?? null);
        }}
        options={[
          ...(legacyTitle && !value ? [{ value: '__legacy__', label: `${legacyTitle} (título atual)`, disabled: true }] : []),
          ...(items.data ?? []).map((item) => ({ value: item.id, label: item.name })),
        ]} />
      {items.isError && <ErrorCard title="Não foi possível carregar os títulos." error={items.error} onRetry={() => void items.refetch()} />}
      {registering && <TitleItemModal type={type} onClose={() => setRegistering(false)} onSaved={onChange} />}
    </>
  );
}
