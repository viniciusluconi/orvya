import { ExpandableSearch } from '@orvya/ui';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Banner, Button, EmptyState, Modal, Skeleton, useToast } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { formatBRL } from '@orvya/shared';
import { api, errorMessage } from '@/lib/api';
import { date } from '@/lib/format';
import { useDebounced } from '@/lib/useDebounced';
import type { EntriesPage } from '@/modules/financial/api';
import type { ChargeRow } from './api';

/**
 * Vincula a um lançamento de entrada uma cobrança emitida fora do Orvya (painel ou app da Efí): o lançamento passa a
 * mostrar o boleto e recebe a baixa quando a Efí confirmar o pagamento. Só aparecem lançamentos em aberto da mesma
 * conta e com o mesmo valor da cobrança.
 */
export function LinkEntryModal({ accountId, charge, onClose, onSaved, review }: { accountId: string; charge: ChargeRow; onClose: () => void; onSaved?: () => void; review?: { label: string; onSkip: () => void } }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const dq = useDebounced(q);
  const [entryId, setEntryId] = useState<string | null>(null);
  const entries = useQuery({
    queryKey: ['financial', 'entries', 'link-charge', accountId, dq],
    queryFn: ({ signal }: { signal: AbortSignal }) => api.get<EntriesPage>('/financial/entries', { accountId, direction: 'IN', q: dq || undefined, limit: 200 }, { signal }),
  });
  const cents = (v: string) => Math.round(Number(v) * 100);
  const options = (entries.data?.items ?? []).filter((e) => !e.settled && !e.billId && (!e.chargeExternalId || ['CANCELED', 'DELETED', 'REFUNDED'].includes(e.chargeStatus ?? '')) && cents(e.value) === cents(charge.value));
  const link = useMutation({
    mutationFn: () => api.post(`/financial/charges/${encodeURIComponent(charge.id)}/link-entry`, { accountId, entryId }),
    onMutate: () => toast.loading('Vinculando cobrança ao lançamento…'),
    onSuccess: (_r, _v, id) => {
      toast.success('Cobrança vinculada ao lançamento.', { id });
      qc.invalidateQueries({ queryKey: ['financial'] });
      onSaved?.();
      onClose();
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  return (
    <Modal
      open
      onClose={onClose}
      title={review ? `Vincular a lançamento — ${review.label}` : 'Vincular a lançamento'}
      width={560}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>Cancelar</Button>
          {review && <Button variant="outline" disabled={link.isPending} onClick={review.onSkip}>Pular cobrança</Button>}
          <Button disabled={!entryId} loading={link.isPending} onClick={() => link.mutate()}>Vincular</Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="rounded-lg border bg-muted/40 p-3 text-sm">
          <div className="font-normal">{charge.customerName}</div>
          <div className="text-muted-foreground">
            {formatBRL(charge.value)} · vencimento {date(charge.dueDate)} · Nº {charge.id}
          </div>
        </div>
        <Banner tone="info">A cobrança foi emitida fora do Orvya. Ao vincular, a Efí passa a avisar o Orvya das mudanças e o lançamento recebe a baixa quando o pagamento for confirmado.</Banner>
        <ExpandableSearch inputLabel="Procurar lançamento" value={q} onChange={(value) => setQ(value)} />
        {entries.isLoading ? (
          <Skeleton count={3} />
        ) : !options.length ? (
          <EmptyState compact illustration={null} title="Nenhum lançamento compatível" description={`Crie um lançamento de entrada em aberto nesta conta com o valor de ${formatBRL(charge.value)}.`} />
        ) : (
          <ul className="m-0 flex max-h-80 list-none flex-col gap-1 overflow-y-auto p-0" role="listbox" aria-label="Lançamentos em aberto">
            {options.map((e) => (
              <li key={e.id} role="option" aria-selected={entryId === e.id}>
                <button
                  type="button"
                  onClick={() => setEntryId(e.id)}
                  className={cn('flex w-full items-center justify-between gap-3 rounded-md border px-3 py-2 text-left text-sm hover:bg-list-hover', entryId === e.id && 'border-primary bg-primary/5')}
                >
                  <span className="min-w-0">
                    <span className="block truncate font-normal">{e.description}</span>
                    <span className="block truncate text-muted-foreground">{e.counterpart?.name ?? 'Sem cliente'} · vence {date(e.dueDate)}</span>
                  </span>
                  <span className="shrink-0 tabular-nums">{formatBRL(e.value)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Modal>
  );
}
