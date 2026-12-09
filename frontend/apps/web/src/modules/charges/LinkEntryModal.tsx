import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Banner,
  Button,
  EmptyState,
  Field,
  Modal,
  RadioGroup,
  SearchBox,
  Skeleton,
  useToast,
} from '@orvya/ui';
import { formatBRL } from '@orvya/shared';
import { ErrorCard } from '@/components/ErrorCard';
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
export function LinkEntryModal({
  accountId,
  charge,
  onClose,
  onSaved,
  review,
}: {
  accountId: string;
  charge: ChargeRow;
  onClose: () => void;
  onSaved?: () => void;
  review?: { label: string; onSkip: () => void };
}) {
  const toast = useToast();
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const dq = useDebounced(q);
  const [entryId, setEntryId] = useState<string | null>(null);
  const entries = useQuery({
    queryKey: ['financial', 'entries', 'link-charge', accountId, dq],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<EntriesPage>(
        '/financial/entries',
        { accountId, direction: 'IN', q: dq || undefined, limit: 200 },
        { signal },
      ),
  });
  const cents = (v: string) => Math.round(Number(v) * 100);
  const options = (entries.data?.items ?? []).filter(
    (e) =>
      !e.settled &&
      !e.billId &&
      (!e.chargeExternalId || ['CANCELED', 'DELETED', 'REFUNDED'].includes(e.chargeStatus ?? '')) &&
      cents(e.value) === cents(charge.value),
  );
  const link = useMutation({
    mutationFn: () =>
      api.post(`/financial/charges/${encodeURIComponent(charge.id)}/link-entry`, { accountId, entryId }),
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
      size="medium"
      footer={
        <>
          <Button variant="cancel" onClick={onClose}>
            Cancelar
          </Button>
          {review && (
            <Button variant="outline" disabled={link.isPending} onClick={review.onSkip}>
              Pular cobrança
            </Button>
          )}
          <Button disabled={!entryId} loading={link.isPending} onClick={() => link.mutate()}>
            Vincular
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {/* O mesmo quadro de contexto do vínculo com contatos (LinkContactModal). */}
        <div className="rounded-lg bg-muted px-4 py-3 text-sm">
          <div className="font-normal [overflow-wrap:anywhere]">{charge.customerName}</div>
          <div className="text-muted-foreground">
            {formatBRL(charge.value)} · vencimento {date(charge.dueDate)} · Nº {charge.id}
          </div>
        </div>
        <Banner tone="info">O lançamento vinculado recebe a baixa quando o pagamento for confirmado.</Banner>
        <SearchBox inputLabel="Buscar lançamento" value={q} onChange={(value) => setQ(value)} />
        {/* Carregamento, erro e vazio nos estados únicos do design system; a escolha de um entre vários é o RadioGroup,
            como no vínculo com o cadastro de contatos (LinkContactModal). */}
        {entries.isLoading ? (
          <Skeleton count={3} />
        ) : entries.isError ? (
          <ErrorCard
            title="Não foi possível carregar os lançamentos."
            error={entries.error}
            onRetry={() => void entries.refetch()}
          />
        ) : !options.length ? (
          <EmptyState
            compact
            illustration="money"
            title="Nenhum lançamento compatível"
            description={`Crie uma entrada em aberto nesta conta, de ${formatBRL(charge.value)}.`}
          />
        ) : (
          <Field label="Lançamentos em aberto">
            <RadioGroup
              name="charge-entry"
              vertical
              value={entryId}
              onChange={setEntryId}
              options={options.map((e) => ({
                value: e.id,
                label: `${e.description} · ${e.counterpart?.name ?? 'Sem cliente'} · vence ${date(e.dueDate)} · ${formatBRL(e.value)}`,
              }))}
            />
          </Field>
        )}
      </div>
    </Modal>
  );
}
