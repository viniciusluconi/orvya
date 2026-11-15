import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { activityTitleItemSchema, type ActivityTitleItem, type ActivityTitleType } from '@orvya/shared';
import { SearchableSelect, useToast } from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { api, ApiError, errorMessage } from '@/lib/api';
import { TitleItemModal } from './TitleItemModal';
import { cacheTitleItem, titleItemsPath, useTitleItems } from './title-items';

const normalize = (name: string) => name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

export function ActivityTitleSelect({ type, value, onChange, onPendingChange, invalid, legacyTitle, suggestedTitle }: {
  type: ActivityTitleType;
  value: string;
  onChange: (item: ActivityTitleItem | null) => void;
  onPendingChange?: (pending: boolean) => void;
  invalid?: boolean;
  legacyTitle?: string;
  suggestedTitle?: string;
}) {
  const items = useTitleItems(type);
  const client = useQueryClient();
  const toast = useToast();
  const [registering, setRegistering] = useState(false);
  const [initialName, setInitialName] = useState('');
  const suggested = useRef(false);
  useEffect(() => {
    if (!suggestedTitle || !items.data || suggested.current) return;
    suggested.current = true;
    if (value || legacyTitle) return;
    const match = items.data.find((item) => normalize(item.name) === normalize(suggestedTitle));
    if (match) onChange(match);
  }, [items.data, suggestedTitle, value, legacyTitle, onChange]);
  const create = (query: string) => {
    if (!query || items.data?.some((item) => normalize(item.name).includes(normalize(query)))) {
      setInitialName(query);
      setRegistering(true);
      return;
    }
    const parsed = activityTitleItemSchema.safeParse({ name: query, defaultDescription: null });
    if (!parsed.success) throw new Error(parsed.error.issues[0].message);
    const toastId = toast.loading('Cadastrando título…');
    onPendingChange?.(true);
    return api.post<ActivityTitleItem>(titleItemsPath(type), parsed.data).then((saved) => {
      cacheTitleItem(client, type, saved);
      onChange(saved);
      toast.success('Título cadastrado e selecionado.', { id: toastId });
      return true;
    }).catch((error) => {
      const message = error instanceof ApiError ? error.fieldErrors.name ?? errorMessage(error) : errorMessage(error);
      toast.error(message, { id: toastId });
      throw new Error(message);
    }).finally(() => onPendingChange?.(false));
  };
  return (
    <>
      <SearchableSelect id="af-title" value={value || (legacyTitle ? '__legacy__' : '')} invalid={invalid} disabled={items.isLoading}
        placeholder={items.isLoading ? 'Carregando títulos…' : 'Selecione um título'}
        onCreate={items.isError ? undefined : create}
        onChange={(e) => {
          onChange(items.data?.find((item) => item.id === e.target.value) ?? null);
        }}
        options={[
          ...(legacyTitle && !value ? [{ value: '__legacy__', label: `${legacyTitle} (título atual)`, disabled: true }] : []),
          ...(items.data ?? []).map((item) => ({ value: item.id, label: item.name })),
        ]} />
      {items.isError && <ErrorCard title="Não foi possível carregar os títulos." error={items.error} onRetry={() => void items.refetch()} />}
      {registering && <TitleItemModal type={type} initialName={initialName} onClose={() => setRegistering(false)} onSaved={onChange} />}
    </>
  );
}
