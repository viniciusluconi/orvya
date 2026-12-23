import { PixModal as InvoicePixModal } from '@/modules/plan/components/InvoicePayment';
import { useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  DescriptionList,
  Checkbox,
  DateInput,
  Field,
  FormModal,
  MoneyInput,
  Skeleton,
  TextInput,
  Textarea,
  useToast,
  type MenuItem,
} from '@orvya/ui';
import { INVOICE_STATUS_LABEL } from '@orvya/shared';
import { api, errorMessage } from '@/lib/api';
import { date, money, todayIso } from '@/lib/format';
import { ErrorCard, useSaPerms } from '../ui';
import { OPEN_STATUSES, PAID_STATUSES, type Invoice } from './shared';

// Ações sobre fatura do Super Admin (doc 06 §A.9.3) — todas com confirmação simples e auditoria na API.

export type InvoiceAction =
  | 'resend'
  | 'cancel'
  | 'receive'
  | 'undo'
  | 'refund'
  | 'dueDate'
  | 'sync'
  | 'simulatePaid'
  | 'simulateOverdue'
  | 'simulateRefund'
  | 'pix';

/** Título, se a ação é destrutiva (botão vermelho) e o verbo do botão principal. */
const TITLES: Record<InvoiceAction, [string, boolean, string]> = {
  resend: ['Reenviar link da fatura?', false, 'Reenviar'],
  cancel: ['Cancelar cobrança?', true, 'Cancelar cobrança'],
  receive: ['Marcar como recebida em dinheiro?', false, 'Marcar como recebida'],
  undo: ['Desfazer recebimento em dinheiro?', false, 'Desfazer'],
  refund: ['Estornar pagamento?', true, 'Estornar'],
  dueDate: ['Alterar vencimento?', false, 'Salvar'],
  sync: ['Verificar emissão e atualizar situação', false, 'Verificar'],
  simulatePaid: ['Simular pagamento?', false, 'Simular pagamento'],
  simulateOverdue: ['Simular vencimento?', false, 'Simular vencimento'],
  simulateRefund: ['Simular estorno?', false, 'Simular estorno'],
  pix: ['PIX copia e cola', false, 'Fechar'],
};

export function canSimulate(inv: Invoice, mode?: string) {
  return (inv.simulated && mode === 'SIMULATED') || (!inv.simulated && mode === 'SANDBOX');
}

/** O Sandbox do Asaas só confirma ou vence a cobrança: estorno simulado só existe no modo de testes do Orvya. */
export function canSimulateRefund(inv: Invoice, mode?: string) {
  return inv.simulated && mode === 'SIMULATED';
}

/** Itens do menu ⋮ conforme o status da fatura e as permissões. */
export function invoiceMenu(
  inv: Invoice,
  open: (a: InvoiceAction) => void,
  opts: { canBilling: boolean; mode?: string },
): MenuItem[] {
  const isOpen = OPEN_STATUSES.includes(inv.status) && !!inv.asaasPaymentId;
  // A cobrança que nunca chegou ao provedor também se cancela: senão, fica em aberto para sempre.
  const cancelable = OPEN_STATUSES.includes(inv.status);
  const isPaid = PAID_STATUSES.includes(inv.status);
  const b = opts.canBilling;
  const sim = canSimulate(inv, opts.mode);
  const refundable = ['RECEIVED', 'CONFIRMED'].includes(inv.status);
  return [
    {
      label: 'Abrir link da fatura',
      onClick: () => inv.invoiceUrl && window.open(inv.invoiceUrl, '_blank', 'noopener'),
      hidden: !inv.invoiceUrl,
    },
    {
      label: 'PIX copia e cola',
      onClick: () => open('pix'),
      hidden: !isOpen || (inv.billingType !== null && !['PIX', 'UNDEFINED'].includes(inv.billingType)),
    },
    { label: 'Reenviar link', onClick: () => open('resend'), hidden: !b || !isOpen },
    { label: 'Alterar vencimento', onClick: () => open('dueDate'), hidden: !b || !isOpen },
    { label: 'Receber em dinheiro', onClick: () => open('receive'), hidden: !b || !isOpen },
    {
      label: 'Desfazer recebimento em dinheiro',
      onClick: () => open('undo'),
      hidden: !b || inv.status !== 'RECEIVED_IN_CASH',
    },
    {
      label: inv.billingType === 'BOLETO' ? 'Estornar (indisponível para boleto)' : 'Estornar',
      onClick: () => open('refund'),
      hidden: !b || !refundable,
      disabled: inv.billingType === 'BOLETO',
    },
    {
      label: inv.asaasPaymentId ? 'Atualizar situação' : 'Verificar emissão',
      onClick: () => open('sync'),
      hidden: !b,
    },
    { separator: true, hidden: !b || !sim },
    { group: 'Modo de testes', hidden: !b || !sim },
    { label: 'Simular pagamento', onClick: () => open('simulatePaid'), hidden: !b || !sim || !isOpen },
    {
      label: 'Simular vencimento',
      onClick: () => open('simulateOverdue'),
      hidden: !b || !sim || inv.status !== 'PENDING',
    },
    {
      label: 'Simular estorno',
      onClick: () => open('simulateRefund'),
      hidden: !b || !canSimulateRefund(inv, opts.mode) || !isPaid,
    },
    { separator: true, hidden: !b || !cancelable },
    { label: 'Cancelar cobrança', onClick: () => open('cancel'), hidden: !b || !cancelable, danger: true },
  ];
}

/** Modal das ações; `action` nulo = fechado. */
export function InvoiceActionModal({
  invoice,
  action,
  onClose,
  onDone,
}: {
  invoice: Invoice | null;
  action: InvoiceAction | null;
  onClose: () => void;
  onDone?: () => void;
}) {
  const toast = useToast();
  const qc = useQueryClient();
  const [reason, setReason] = useState('');
  const [to, setTo] = useState('');
  const [payDate, setPayDate] = useState<string | null>(todayIso());
  const [value, setValue] = useState<string | null>(null);
  const [notify, setNotify] = useState(false);
  const [due, setDue] = useState<string | null>(null);
  const [lastKey, setLastKey] = useState('');
  const perms = useSaPerms();

  const k = `${invoice?.id}:${action}`;
  if (invoice && action && k !== lastKey) {
    setLastKey(k);
    setReason('');
    setTo('');
    setPayDate(todayIso());
    const remaining = Number(invoice.value) - Number(invoice.refundedValue ?? 0);
    setValue(action === 'refund' ? remaining.toFixed(2) : Number(invoice.value).toFixed(2));
    setNotify(false);
    setDue(invoice.dueDate?.slice(0, 10) ?? null);
  }

  const m = useMutation({
    mutationFn: async () => {
      const id = invoice!.id;
      switch (action) {
        case 'resend':
          return api.post(`/superadmin/invoices/${id}/resend`, {
            to: to.trim() ? to.split(/[,;\s]+/).filter(Boolean) : undefined,
          });
        case 'cancel':
          return api.post(`/superadmin/invoices/${id}/cancel`, { reason });
        case 'receive':
          return api.post(`/superadmin/invoices/${id}/receive-in-cash`, {
            paymentDate: payDate,
            value,
            notifyCustomer: notify,
          });
        case 'undo':
          return api.post(`/superadmin/invoices/${id}/undo-receive-in-cash`);
        case 'refund':
          return api.post(`/superadmin/invoices/${id}/refund`, { value, reason });
        case 'dueDate':
          return api.post(`/superadmin/invoices/${id}/due-date`, { dueDate: due });
        case 'sync':
          return api.post(`/superadmin/invoices/${id}/sync`);
        case 'simulatePaid':
          return api.post(`/superadmin/invoices/${id}/simulate`, { event: 'PAYMENT_RECEIVED' });
        case 'simulateOverdue':
          return api.post(`/superadmin/invoices/${id}/simulate`, { event: 'PAYMENT_OVERDUE' });
        case 'simulateRefund':
          return api.post(`/superadmin/invoices/${id}/simulate`, { event: 'PAYMENT_REFUNDED' });
        default:
          return null;
      }
    },
    onMutate: () => {
      const msg: Partial<Record<InvoiceAction, string>> = {
        resend: 'Reenviando link da fatura…',
        cancel: 'Cancelando cobrança…',
        receive: 'Registrando recebimento em dinheiro…',
        undo: 'Desfazendo recebimento…',
        refund: 'Solicitando estorno…',
        dueDate: 'Alterando vencimento…',
        sync: 'Sincronizando fatura…',
        simulatePaid: 'Simulando pagamento…',
        simulateOverdue: 'Simulando vencimento…',
        simulateRefund: 'Simulando estorno…',
      };
      return toast.loading(msg[action!] ?? 'Processando…');
    },
    onSuccess: (r: any, _v, toastId) => {
      const msg: Partial<Record<InvoiceAction, string>> = {
        resend: 'Envio do link colocado na fila de e-mail.',
        cancel: 'Cobrança cancelada.',
        receive: 'Fatura marcada como recebida em dinheiro.',
        undo: 'Recebimento desfeito.',
        refund: 'Estorno solicitado.',
        dueDate: 'Vencimento alterado.',
        sync:
          r?.issuanceStatus === 'VERIFYING'
            ? 'Emissão ainda em verificação. Aguarde e consulte novamente.'
            : 'Situação da cobrança atualizada.',
        simulatePaid: 'Pagamento simulado. O evento foi enviado para processamento.',
        simulateOverdue: 'Vencimento simulado.',
        simulateRefund: 'Estorno simulado.',
      };
      toast.success(msg[action!] ?? 'Feito.', { id: toastId });
      qc.invalidateQueries({ queryKey: ['sa', 'invoices'] });
      qc.invalidateQueries({ queryKey: ['sa', 'invoice'] });
      onDone?.();
      onClose();
    },
    onError: (e, _v, toastId) => {
      toast.error(errorMessage(e), { id: toastId });
      // A recusa pode vir de uma situação que mudou no provedor (estorno já feito): a tela mostra a atual.
      qc.invalidateQueries({ queryKey: ['sa', 'invoices'] });
      qc.invalidateQueries({ queryKey: ['sa', 'invoice'] });
    },
  });

  const recipients = useQuery({
    queryKey: ['sa', 'invoice', invoice?.id, 'resend-preview'],
    queryFn: ({ signal }) =>
      api.get<{ recipients: string[]; environment: string }>(
        `/superadmin/invoices/${invoice!.id}/resend-preview`,
        undefined,
        { signal },
      ),
    enabled: !!invoice && action === 'resend',
    retry: false,
  });
  if (!invoice || !action) return null;
  if (action === 'pix') return <PixModal invoiceId={invoice.id} onClose={onClose} />;
  const [title, danger, label] = TITLES[action];
  let body: ReactNode = null;
  let disabled = false;
  const max = Number(invoice.value) - Number(invoice.refundedValue ?? 0);
  switch (action) {
    case 'resend':
      disabled =
        !recipients.data ||
        recipients.isFetching ||
        recipients.isError ||
        (!to.trim() && !recipients.data.recipients.length);
      body = (
        <>
          <p className="m-0">
            {invoice.billingType === 'BOLETO'
              ? 'Enviaremos um e-mail com o link da fatura e a linha digitável do boleto.'
              : 'Enviaremos um e-mail com o link da fatura.'}
          </p>
          {recipients.isError ? (
            <ErrorCard error={recipients.error} onRetry={recipients.refetch} />
          ) : recipients.data ? (
            <p className="[overflow-wrap:anywhere]">
              Destinatários padrão:{' '}
              {recipients.data.recipients.join(', ') || 'nenhum; informe o destinatário abaixo'}.
            </p>
          ) : (
            <Skeleton height={30} />
          )}
          <Field
            label="Destinatários"
            hint="Padrão: titular e e-mail de cobrança. Separe vários e-mails por vírgula."
            htmlFor="inv-to"
          >
            <TextInput
              id="inv-to"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              placeholder="opcional"
            />
          </Field>
        </>
      );
      break;
    case 'cancel':
    case 'refund':
      disabled =
        !reason.trim() ||
        (action === 'refund' && (!value || Number(value) <= 0 || Number(value) > max + 0.001));
      body = (
        <>
          {action === 'cancel' ? (
            <p className="m-0">
              {invoice.asaasPaymentId
                ? 'A cobrança será removida no provedor de pagamentos. Valores já pagos não são estornados.'
                : 'A emissão não foi confirmada. Se a cobrança existir no provedor de pagamentos, ela será removida; se não existir, só este registro é cancelado.'}
            </p>
          ) : (
            <>
              <p className="m-0">
                O estorno é processado pelo provedor de pagamentos; as taxas não são devolvidas.
              </p>
              <Field label="Valor" hint={`Máximo ${money(max)}`}>
                <MoneyInput aria-label="Valor do estorno" value={value} onChange={setValue} />
              </Field>
            </>
          )}
          <Field label="Motivo" required counter={{ value: reason.length, max: 500 }}>
            <Textarea
              aria-label="Motivo"
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </Field>
        </>
      );
      break;
    case 'receive':
      disabled = !payDate || payDate > todayIso() || !value;
      body = (
        <>
          <Field
            label="Data do pagamento"
            required
            error={payDate && payDate > todayIso() ? 'A data não pode ser futura.' : undefined}
          >
            <DateInput value={payDate} onChange={setPayDate} />
          </Field>
          <Field label="Valor" required>
            <MoneyInput aria-label="Valor recebido" value={value} onChange={setValue} />
          </Field>
          <Checkbox
            label="Notificar o cliente por e-mail"
            checked={notify}
            onCheckedChange={(checked) => setNotify(checked === true)}
          />
        </>
      );
      break;
    case 'dueDate':
      disabled = !due || due < todayIso();
      body = (
        <Field
          label="Novo vencimento"
          required
          error={due && due < todayIso() ? 'A data deve ser hoje ou futura.' : undefined}
        >
          <DateInput value={due} onChange={setDue} />
        </Field>
      );
      break;
    case 'undo':
      body = <p className="m-0">A fatura volta para "Em aberto" ou "Vencida", conforme o vencimento.</p>;
      break;
    case 'sync':
      body = <p className="m-0">Consulta a cobrança no provedor de pagamentos e atualiza a situação aqui.</p>;
      break;
    default:
      body = (
        <p className="m-0">
          Modo de testes: nenhuma cobrança real é feita. A assinatura e o escritório são atualizados como em
          um pagamento de verdade.
        </p>
      );
  }
  return (
    <FormModal
      open
      onClose={onClose}
      title={title}
      danger={danger}
      confirmLabel={label}
      onConfirm={() => m.mutate()}
      loading={m.isPending}
      disabled={disabled || !perms.canBilling}
    >
      <DescriptionList
        items={[
          ['Escritório', invoice.tenant?.name ?? 'Plataforma'],
          ['Fatura', invoice.description ?? invoice.id],
          ...(invoice.simulated ? ([['Ambiente', 'Modo de testes']] as [string, string][]) : []),
          ['Valor', money(invoice.value)],
          ...(action === 'refund' ? ([['Saldo estornável', money(String(max))]] as [string, string][]) : []),
          ['Vencimento', date(invoice.dueDate)],
          ['Situação', INVOICE_STATUS_LABEL[invoice.status] ?? invoice.status],
        ]}
      />
      {body}
    </FormModal>
  );
}

/** O painel usa o mesmo diálogo acessível de PIX, com endpoint e cache administrativos. */
function PixModal({ invoiceId, onClose }: { invoiceId: string; onClose: () => void }) {
  return <InvoicePixModal invoiceId={invoiceId} onClose={onClose} scope="platform" />;
}
