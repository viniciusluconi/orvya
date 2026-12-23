import { useState, type ReactNode } from 'react';
import { FieldHistoryModal } from '@/modules/history/FieldHistory';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ENTRY_IN_KIND_LABEL, ENTRY_OUT_KIND_LABEL, formatBRL } from '@orvya/shared';
import { Badge, Banner, Button, Icon, Modal, Spinner, useConfirm, useToast } from '@orvya/ui';
import { useQuickAdd } from '@/app/quickAdd';
import { ErrorCard } from '@/components/ErrorCard';
import { api, errorMessage } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { date } from '@/lib/format';
import { ENTRY_STATUS_LABEL, paidValue, type Entry } from './api';
import { ChargeResultModal, chargeFromRecord } from './ChargeResult';
import { DeleteScopeDialog, DetachedChargeNotice, SettleDialog } from './common';
import { EntryAttachments } from './EntryAttachments';

/** Mesmo mecanismo das atividades: a URL mantém a visualização ao editar e voltar. */
export default function EntryOverlayHost() {
  const location = useLocation();
  const navigate = useNavigate();
  const perms = usePerms();
  const id = new URLSearchParams(location.search).get('entry');
  const close = () => {
    const params = new URLSearchParams(location.search);
    params.delete('entry');
    navigate(
      { pathname: location.pathname, search: params.toString() ? `?${params}` : '' },
      { replace: true },
    );
  };
  if (!id || !perms.can('financial.access')) return null;
  return <EntryViewModal key={id} id={id} onClose={close} readOnly={perms.readOnly} />;
}

export function EntryViewModal({
  id,
  onClose,
  readOnly = false,
}: {
  id: string;
  onClose: () => void;
  readOnly?: boolean;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const quickAdd = useQuickAdd();
  const [settling, setSettling] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [showCharge, setShowCharge] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [attachmentsPending, setAttachmentsPending] = useState(false);
  const queryKey = ['financial', 'entry', id];
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) => api.get<Entry>(`/financial/entries/${id}`, undefined, { signal }),
    retry: false,
  });
  const entry = query.data;
  const refresh = () => void qc.invalidateQueries({ queryKey: ['financial'] });
  const settle = useMutation({
    mutationFn: (value: { date: string; accountId: string | null }) =>
      api.post<Entry>(`/financial/entries/${id}/settle`, value),
    onMutate: () => toast.loading('Registrando baixa…'),
    onSuccess: (value, _v, toastId) => {
      qc.setQueryData(queryKey, value);
      refresh();
      toast.success('Baixa registrada.', { id: toastId });
      setSettling(false);
      onClose();
    },
    onError: (error, _v, toastId) => toast.error(errorMessage(error), { id: toastId }),
  });
  const reopen = useMutation({
    mutationFn: () => api.post<Entry>(`/financial/entries/${id}/unsettle`),
    onMutate: () => toast.loading('Desfazendo baixa…'),
    onSuccess: (value, _v, toastId) => {
      qc.setQueryData(queryKey, value);
      refresh();
      toast.success('Baixa desfeita.', { id: toastId });
    },
    onError: (error, _v, toastId) => toast.error(errorMessage(error), { id: toastId }),
  });
  const remove = useMutation({
    mutationFn: (scope: 'this' | 'following') => api.del(`/financial/entries/${id}?scope=${scope}`),
    onMutate: () => toast.loading('Excluindo lançamento…'),
    onSuccess: (_v, _scope, toastId) => {
      refresh();
      toast.success('O lançamento foi excluído.', { id: toastId });
      setDeleting(false);
      onClose();
    },
    onError: (error, _scope, toastId) => toast.error(errorMessage(error), { id: toastId }),
  });
  const pending = attachmentsPending || settle.isPending || reopen.isPending || remove.isPending;
  const requestClose = () => {
    if (!pending) onClose();
  };
  const askDelete = async () => {
    if (!entry || pending || readOnly) return;
    if (entry.billId) {
      toast.error('Este lançamento foi gerado por uma fatura. Cancele a fatura em Faturas.');
      return;
    }
    if (entry.recurrenceGroupId && entry.recurringMonthly) {
      setDeleting(true);
      return;
    }
    if (
      await confirm({
        title: entry.isTransfer ? 'Deseja excluir esta transferência?' : 'Deseja excluir este lançamento?',
        message: entry.isTransfer
          ? 'Os dois lançamentos da transferência (saída e entrada) serão excluídos.'
          : entry.description,
        danger: true,
        confirmLabel: 'Excluir',
      })
    )
      remove.mutate('this');
  };
  const complete = async () => {
    if (!entry || entry.isTransfer || pending || readOnly) return;
    if (!entry.settled) {
      setSettling(true);
      return;
    }
    if (
      await confirm({
        title: 'Desfazer baixa deste lançamento?',
        message:
          'O lançamento voltará a ficar em aberto. O saldo da conta será recalculado; esta ação não estorna um pagamento no provedor.',
        confirmLabel: 'Desfazer baixa',
      })
    )
      reopen.mutate();
  };
  const charge = entry ? chargeFromRecord(entry) : null;
  const kinds: Record<string, string> =
    entry?.direction === 'OUT' ? ENTRY_OUT_KIND_LABEL : ENTRY_IN_KIND_LABEL;
  return (
    <>
      <Modal
        open
        dividers={false}
        unpadded
        size="wide"
        onClose={requestClose}
        title={entry?.description ?? 'Lançamento financeiro'}
        ariaLabel={entry ? `Lançamento: ${entry.description}` : 'Lançamento financeiro'}
        accent={entry?.direction === 'OUT' ? 'var(--destructive)' : 'var(--primary)'}
        footer={
          entry && !query.isError ? (
            <div
              role="toolbar"
              aria-label="Ações do lançamento"
              className="grid w-full grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center sm:justify-end [&>:last-child:nth-child(odd)]:col-span-2"
            >
              <Button
                variant="outline"
                className="sm:mr-auto"
                icon={<Icon name="trash-alt" />}
                disabled={readOnly || pending || !!entry.billId}
                onClick={() => void askDelete()}
              >
                Excluir
              </Button>
              <Button variant="outline" icon={<Icon name="history" />} onClick={() => setHistoryOpen(true)}>
                Histórico
              </Button>
              {charge && (
                <Button
                  variant="outline"
                  icon={<Icon name="receipt" />}
                  disabled={pending}
                  onClick={() => setShowCharge(true)}
                >
                  Ver cobrança
                </Button>
              )}
              {!entry.isTransfer && (
                <>
                  <Button
                    variant="outline"
                    icon={<Icon name="pen-to-square" />}
                    disabled={readOnly || pending}
                    onClick={() =>
                      quickAdd(entry.direction === 'IN' ? 'FINANCIAL_IN' : 'FINANCIAL_OUT', { editId: id })
                    }
                  >
                    Editar
                  </Button>
                  <Button
                    variant="default"
                    icon={<Icon name={entry.settled ? 'undo' : 'check'} />}
                    disabled={readOnly || pending}
                    onClick={() => void complete()}
                  >
                    {entry.settled
                      ? 'Desfazer baixa'
                      : entry.direction === 'IN'
                        ? 'Marcar como recebida'
                        : 'Marcar como paga'}
                  </Button>
                </>
              )}
            </div>
          ) : undefined
        }
      >
        {query.isPending ? (
          <div className="p-5">
            <Spinner />
          </div>
        ) : query.isError ? (
          <div className="p-5">
            <ErrorCard error={query.error} onRetry={() => query.refetch()} />
          </div>
        ) : (
          entry && (
            <>
              <div className="grid min-w-0 grid-cols-1 gap-x-6 gap-y-4 border-b border-border px-4 py-5 sm:grid-cols-2 md:px-5 lg:grid-cols-3">
                <Meta label="Valor">
                  <span
                    className={`${entry.direction === 'IN' ? 'money-in' : 'money-out'} whitespace-nowrap`}
                  >
                    {formatBRL(entry.value)}
                  </span>
                </Meta>
                {paidValue(entry) && (
                  <Meta label="Valor recebido">
                    <span className="money-in whitespace-nowrap">{formatBRL(paidValue(entry)!)}</span>
                  </Meta>
                )}
                <Meta label="Situação">
                  <Badge
                    tone={
                      entry.status === 'settled'
                        ? 'success'
                        : entry.status === 'overdue'
                          ? 'danger'
                          : 'warning'
                    }
                  >
                    {ENTRY_STATUS_LABEL[entry.status][entry.direction]}
                  </Badge>
                </Meta>
                <Meta label="Vencimento">{date(entry.dueDate)}</Meta>
                {entry.settledAt && (
                  <Meta label={entry.direction === 'IN' ? 'Recebida em' : 'Paga em'}>
                    {date(entry.settledAt)}
                  </Meta>
                )}
                <Meta label={entry.direction === 'IN' ? 'Recebida de' : 'Paga para'}>
                  {entry.counterpart?.name ?? '—'}
                </Meta>
                <Meta label="Conta">{entry.account.name}</Meta>
                <Meta label="Tipo">
                  {entry.isTransfer ? 'Transferência' : (kinds[entry.kind] ?? entry.kind)}
                </Meta>
                <Meta label="Categoria">{entry.category.name}</Meta>
                <Meta label="Centro de custo">{entry.costCenter?.name ?? '—'}</Meta>
                {entry.documentNumber && <Meta label="Número do documento">{entry.documentNumber}</Meta>}
                {entry.matter && (
                  <Meta label="Processo">
                    <Link to={`/app/matters/${entry.matter.id}`}>{entry.matter.title}</Link>
                  </Meta>
                )}
                {entry.bill && <Meta label="Fatura">Nº {entry.bill.number}</Meta>}
                {entry.recurrenceGroupId && entry.recurringMonthly && <Meta label="Recorrência">Mensal</Meta>}
              </div>
              <div className="flex min-w-0 flex-col gap-4 px-4 py-5 md:px-5">
                {entry.chargeDetached && <DetachedChargeNotice />}
                {entry.isTransfer && (
                  <Banner tone="gray">
                    Transferências são sempre realizadas. Para alterar a transferência, exclua-a e crie outra.
                  </Banner>
                )}
                {entry.billId && (
                  <Banner tone="gray">
                    Lançamento gerado por uma fatura. A baixa segue as regras da fatura vinculada.
                  </Banner>
                )}
                <h2 className="m-0 text-sm">Anexos do lançamento</h2>
                <EntryAttachments
                  entryId={id}
                  canEdit={!readOnly}
                  disabled={settle.isPending || reopen.isPending || remove.isPending}
                  onPendingChange={setAttachmentsPending}
                />
              </div>
            </>
          )
        )}
      </Modal>
      {settling && entry && (
        <SettleDialog
          title={entry.direction === 'IN' ? 'Marcar como recebida' : 'Marcar como paga'}
          defaultAccountId={entry.accountId}
          entryId={id}
          loading={settle.isPending}
          confirmLabel={entry.direction === 'IN' ? 'Confirmar recebimento' : 'Confirmar pagamento'}
          onClose={() => setSettling(false)}
          onConfirm={(value) => settle.mutateAsync(value)}
        />
      )}
      {deleting && (
        <DeleteScopeDialog
          loading={remove.isPending}
          onClose={() => setDeleting(false)}
          onConfirm={(scope) => remove.mutate(scope)}
        />
      )}
      {showCharge && charge && <ChargeResultModal result={charge} onClose={() => setShowCharge(false)} />}
      {historyOpen && entry && (
        <FieldHistoryModal entity="ENTRY" id={entry.id} onClose={() => setHistoryOpen(false)} />
      )}
    </>
  );
}

function Meta({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className="text-sm text-muted-foreground">{label}</span>
      <span className="text-sm [overflow-wrap:anywhere]">{children}</span>
    </div>
  );
}
