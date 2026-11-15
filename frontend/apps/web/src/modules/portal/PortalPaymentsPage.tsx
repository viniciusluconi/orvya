import { copyText } from '@/lib/clipboard';
import { ErrorCard } from '@/components/ErrorCard';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { BILL_STATUS_LABEL } from '@orvya/shared';
import { Badge, Modal, DescriptionList, Button, EmptyState, PageHeader, Skeleton, Table, useToast, COLUMN_WIDTH } from '@orvya/ui';
import { Button as ShadButton } from '@orvya/ui/shadcn/button';
import { api } from '@/lib/api';
import { date, money } from '@/lib/format';

interface Invoice {
  id: string;
  number: number;
  issueDate: string;
  dueDate: string;
  netValue: string;
  status: string;
  paidAt: string | null;
  boletoUrl: string | null;
  chargeUrl: string | null;
  pixPayload: string | null;
  identificationField: string | null;
  overdue: boolean;
}

/** Portal: Pagamentos — faturas do cliente com boleto, PIX e link da fatura. */
export default function PortalPaymentsPage() {
  const toast = useToast();
  const [paymentId, setPaymentId] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['portal', 'invoices'], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<Invoice[]>('/portal/invoices', undefined, { signal }) });
  const payment = q.data?.find(item => item.id === paymentId);
  const copy = (text: string, what: string) => copyText(text, toast, `${what} copiado.`);
  return (
    <>
      {payment && <Modal open title={`Opções de pagamento · Fatura nº ${payment.number}`} onClose={() => setPaymentId(null)} footer={<>
        <Button variant="outline" onClick={() => setPaymentId(null)}>Fechar</Button>
        {!(payment.paidAt || payment.status === 'PAID') && <>
          {payment.pixPayload && <Button variant="outline" onClick={() => copy(payment.pixPayload!, 'PIX copia e cola')}>Copiar PIX</Button>}
          {payment.identificationField && <Button variant="outline" onClick={() => copy(payment.identificationField!, 'Linha digitável')}>Copiar linha digitável</Button>}
          {payment.boletoUrl && <ShadButton asChild variant="outline"><a href={payment.boletoUrl} target="_blank" rel="noopener noreferrer">Abrir boleto</a></ShadButton>}
          {payment.chargeUrl && <ShadButton asChild variant="outline"><a href={payment.chargeUrl} target="_blank" rel="noopener noreferrer">Abrir fatura no provedor</a></ShadButton>}
        </>}
      </>}>
        <div className="stack-sm"><DescriptionList items={[["Valor", money(payment.netValue)], ["Vencimento", date(payment.dueDate)], ["Situação", BILL_STATUS_LABEL[payment.status] ?? payment.status]]} />
        {payment.paidAt || payment.status === 'PAID' ? <p>Esta fatura já está paga.</p> : <>
          {!payment.boletoUrl && !payment.chargeUrl && !payment.pixPayload && !payment.identificationField && <p>Fale com o escritório para receber a cobrança.</p>}
        </>}</div>
      </Modal>}
      <PageHeader title="Pagamentos" subtitle="Faturas emitidas pelo escritório, com boleto e PIX quando disponíveis." />
      {q.isLoading ? (
        <Skeleton count={3} height={48} />
      ) : q.isError ? (
        <ErrorCard title="Não foi possível carregar suas faturas." error={q.error} onRetry={() => q.refetch()} />
      ) : !q.data?.length ? (
        <EmptyState illustration="invoice" title="Nenhuma fatura por aqui" description="As faturas emitidas pelo escritório para você aparecerão nesta página." />
      ) : (
        <Table<Invoice>
          rowKey={(r) => r.id}
          rows={q.data}
          columns={[
            { key: 'n', header: 'Fatura', width: COLUMN_WIDTH.code, render: (r) => <strong>Nº {r.number}</strong> },
            { key: 'issue', header: 'Emissão', width: COLUMN_WIDTH.date, render: (r) => date(r.issueDate) },
            { key: 'due', header: 'Vencimento', width: COLUMN_WIDTH.date, render: (r) => date(r.dueDate) },
            { key: 'value', header: 'Valor', width: COLUMN_WIDTH.money, render: (r) => <span className="tabular">{money(r.netValue)}</span> },
            {
              key: 'status',
              header: 'Situação', width: COLUMN_WIDTH.status,
              render: (r) =>
                r.status === 'PAID' || r.paidAt ? <Badge tone="success">Paga{r.paidAt ? ` em ${date(r.paidAt)}` : ''}</Badge> : r.overdue ? <Badge tone="danger">Vencida</Badge> : <Badge tone="info">{BILL_STATUS_LABEL[r.status] ?? r.status}</Badge>,
            },
            {
              key: 'pay',
              header: 'Pagar', width: COLUMN_WIDTH.short,
              render: (r) =>
                r.status === 'PAID' || r.paidAt ? (
                  <span className="muted">—</span>
                ) : (
                  <Button variant="link" size="sm" onClick={() => setPaymentId(r.id)}>Ver opções de pagamento</Button>
                ),
            },
          ]}
        />
      )}
    </>
  );
}
