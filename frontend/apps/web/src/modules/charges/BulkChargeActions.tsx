import { useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import {
  Button,
  CopyButton,
  DateInput,
  Field,
  Modal,
  ModalActions,
  Textarea,
  TextInput,
  useToast,
  type ToastId,
} from '@orvya/ui';
import { chargeResendSchema, formatBRL } from '@orvya/shared';
import { api, errorMessage } from '@/lib/api';
import { runBulkItems } from '@/lib/bulkSelection';
import { viewApiFile } from '@/components/document-viewer';
import { isCivilDate, todayIso, plural } from '@/lib/format';
import type { ChargeRow } from './api';
import { ChargeFormModal } from './ChargeFormModal';
import { InvoiceModal } from './InvoiceModal';
import { LinkEntryModal } from './LinkEntryModal';
import { whatsAppLink } from './efi/api';

export type BulkChargeAction = 'DUE_DATE' | 'EMAIL' | 'NOTE' | 'SETTLE' | 'SHARE';
export type BulkChargeReviewMode = 'EDIT' | 'INVOICE' | 'REPLICATE' | 'LINK';
const TITLES: Record<BulkChargeAction, string> = {
  DUE_DATE: 'Alterar vencimentos',
  EMAIL: 'Enviar cobranças por e-mail',
  NOTE: 'Adicionar anotação',
  SETTLE: 'Marcar cobranças como pagas',
  SHARE: 'Compartilhar cobranças',
};
const RUNNING: Record<BulkChargeAction, (items: string) => string> = {
  DUE_DATE: (items) => `Alterando o vencimento de ${items}`,
  EMAIL: (items) => `Enviando ${items} por e-mail`,
  NOTE: (items) => `Adicionando anotação a ${items}`,
  SETTLE: (items) => `Registrando a baixa de ${items}`,
  SHARE: (items) => `Processando ${items}`,
};

export function BulkChargeActions({
  accountId,
  rows,
  action,
  onDone,
  onClose,
}: {
  accountId: string;
  rows: ChargeRow[];
  action: BulkChargeAction;
  onDone: (failed: string[]) => void;
  onClose: () => void;
}) {
  const toast = useToast();
  const [dueDate, setDueDate] = useState<string | null>(null);
  const [email, setEmail] = useState('');
  const [description, setDescription] = useState('');
  const total = new Set(rows.map((row) => row.id)).size;
  const running = RUNNING[action](total === 1 ? '1 cobrança' : `${total} cobranças`);
  const mutation = useMutation({
    // O aviso "processando" é criado no clique e acompanha o andamento real até o resultado agregado.
    mutationFn: (toastId: ToastId) =>
      runBulkItems(
        rows.map((row) => row.id),
        async (id) => {
          const row = rows.find((row) => row.id === id)!;
          const carnet = row.kind === 'CARNET' && row.carnet;
          const path = carnet
            ? `/financial/charges/carnets/${encodeURIComponent(carnet.id)}`
            : `/financial/charges/${encodeURIComponent(id)}`;
          if (action !== 'NOTE' && !row.removable)
            throw new Error('Somente cobranças em aberto aceitam esta ação.');
          if ((action === 'SETTLE' || action === 'DUE_DATE') && carnet)
            throw new Error('Selecione as parcelas para alterar o vencimento ou registrar a baixa.');
          if (action === 'EMAIL') {
            const parsed = chargeResendSchema.safeParse({
              accountId,
              email: email.trim() || row.customerEmail || '',
            });
            if (!parsed.success) throw new Error(`${row.customerName}: informe um e-mail válido.`);
            await api.post(`${path}/resend`, parsed.data);
          } else if (action === 'NOTE')
            await api.post(`${path}/notes`, { accountId, description: description.trim() });
          else if (action === 'DUE_DATE') await api.post(`${path}/due-date`, { accountId, dueDate });
          else if (action === 'SETTLE') await api.post(`${path}/settle`, { accountId });
        },
        (done, count) => {
          if (done < count) toast.loading(`${running}… ${done} de ${count}`, { id: toastId });
        },
      ),
    onSuccess: (result, toastId) => {
      onDone(result.failed.map((item) => item.id));
      const ok = result.succeeded.length,
        failed = result.failed.length;
      const reason = failed ? errorMessage(result.failed[0].error) : undefined;
      if (!failed)
        toast.success(ok === 1 ? '1 cobrança processada.' : `${ok} cobranças processadas.`, { id: toastId });
      else if (ok)
        toast.warning(
          `${ok} de ${ok + failed} cobranças processadas; ${failed} não ${failed === 1 ? 'pôde' : 'puderam'} ser processada${failed === 1 ? '' : 's'}.`,
          { id: toastId, description: reason },
        );
      else
        toast.error(
          failed === 1
            ? 'A cobrança não pôde ser processada.'
            : `Nenhuma das ${failed} cobranças pôde ser processada.`,
          { id: toastId, description: reason },
        );
      onClose();
    },
    onError: (error, toastId) => toast.error(errorMessage(error), { id: toastId }),
  });
  const invalid =
    action === 'DUE_DATE'
      ? !dueDate || !isCivilDate(dueDate) || dueDate <= todayIso()
      : action === 'NOTE'
        ? !description.trim()
        : false;
  const shareText = (row: ChargeRow) =>
    `${row.customerName} — ${formatBRL(row.value)}: ${row.invoiceUrl || row.bankSlipUrl || ''}`;
  return (
    <Modal
      open
      title={TITLES[action]}
      onClose={() => {
        if (!mutation.isPending) onClose();
      }}
      footer={
        action === 'SHARE' ? (
          <Button variant="outline" disabled={mutation.isPending} onClick={onClose}>
            Fechar
          </Button>
        ) : (
          <ModalActions
            onCancel={onClose}
            cancelDisabled={mutation.isPending}
            confirmLabel={action === 'EMAIL' ? 'Enviar e-mails' : 'Aplicar'}
            loading={mutation.isPending}
            disabled={invalid}
            onConfirm={() => {
              if (!mutation.isPending) mutation.mutate(toast.loading(`${running}…`));
            }}
          />
        )
      }
    >
      <p>{plural(rows.length, 'cobrança selecionada', 'cobranças selecionadas')}.</p>
      {action === 'DUE_DATE' && (
        <Field label="Novo vencimento" hint="Posterior a hoje. Carnês são alterados por parcela.">
          <DateInput aria-label="Novo vencimento" value={dueDate} onChange={setDueDate} />
        </Field>
      )}
      {action === 'EMAIL' && (
        <Field label="E-mail de destino" hint="Em branco, usa o e-mail do cliente de cada cobrança.">
          <TextInput type="email" value={email} onChange={(event) => setEmail(event.target.value)} />
        </Field>
      )}
      {action === 'NOTE' && (
        <Field label="Anotação">
          <Textarea
            maxLength={255}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </Field>
      )}
      {action === 'SETTLE' && (
        <p>
          A baixa manual fica registrada na Efí, sem movimentar valores na conta. Carnês recebem a baixa por
          parcela.
        </p>
      )}
      {action === 'SHARE' && (
        <div className="flex flex-col gap-3">
          {rows.map((row) => (
            <div
              key={row.id}
              className="flex flex-wrap items-center justify-between gap-2 border-b border-border py-2"
            >
              <span className="min-w-0 text-sm">
                {row.customerName} · {formatBRL(row.value)}
              </span>
              {row.invoiceUrl || row.bankSlipUrl ? (
                <Button variant="outline" size="sm" asChild>
                  <a href={whatsAppLink(null, shareText(row))} target="_blank" rel="noopener noreferrer">
                    Abrir WhatsApp
                  </a>
                </Button>
              ) : (
                <span className="text-sm text-muted-foreground">Link indisponível</span>
              )}
            </div>
          ))}
          <CopyButton
            disabled={!rows.some((row) => row.invoiceUrl || row.bankSlipUrl)}
            text={rows
              .filter((row) => row.invoiceUrl || row.bankSlipUrl)
              .map(shareText)
              .join('\n')}
            label="Copiar todos os links"
            message="Links copiados."
          />
        </div>
      )}
    </Modal>
  );
}

/** Edição e emissão fiscal preservam os valores próprios de cada cobrança, com revisão por item. */
export function BulkChargeReview({
  accountId,
  rows,
  mode,
  onProcessed,
  onClose,
}: {
  accountId: string;
  rows: ChargeRow[];
  mode: BulkChargeReviewMode;
  onProcessed: (id: string) => void;
  onClose: () => void;
}) {
  const [index, setIndex] = useState(0);
  const saved = useRef(false);
  const toPrint = useRef<string[]>([]);
  const row = rows[index];
  // Os boletos marcados para imprimir abrem juntos no fim: o visualizador cobriria a revisão dos itens seguintes.
  const finish = () => {
    const ids = toPrint.current.splice(0);
    onClose();
    if (ids.length)
      viewApiFile('/financial/charges/boletos', {
        name: ids.length === 1 && !ids[0].startsWith('carnet:') ? 'boleto.pdf' : 'boletos.pdf',
        query: { accountId, ids: ids.join(',') },
        tab: true,
      });
  };
  const next = () => {
    saved.current = false;
    if (index + 1 < rows.length) setIndex(index + 1);
    else finish();
  };
  const close = () => {
    if (saved.current) {
      onProcessed(row.id);
      next();
    } else finish();
  };
  const review = { label: `${index + 1} de ${rows.length} — ${row.customerName}`, onSkip: next };
  const onSaved = () => {
    saved.current = true;
  };
  if (mode === 'INVOICE')
    return (
      <InvoiceModal
        key={row.id}
        accountId={accountId}
        charge={row}
        review={review}
        onClose={close}
        onSaved={onSaved}
      />
    );
  if (mode === 'LINK')
    return (
      <LinkEntryModal
        key={row.id}
        accountId={accountId}
        charge={row}
        review={review}
        onClose={close}
        onSaved={onSaved}
      />
    );
  return (
    <ChargeFormModal
      key={row.id}
      accountId={accountId}
      charge={mode === 'EDIT' ? row : undefined}
      template={
        mode === 'REPLICATE'
          ? {
              billingType: 'CARNET',
              value: row.value,
              installmentCount: row.carnet?.parcels ?? 1,
              description: row.description,
            }
          : undefined
      }
      review={review}
      onClose={close}
      onSaved={(charge, print) => {
        onSaved();
        // A emissão do carnê devolve a 1ª parcela: `carnet:<id>` abre todas.
        if (print) toPrint.current.push(charge.installment ? `carnet:${charge.installment}` : charge.id);
      }}
    />
  );
}
