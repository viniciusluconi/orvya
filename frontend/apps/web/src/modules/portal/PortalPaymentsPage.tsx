import { ErrorCard } from '@/components/ErrorCard';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { BILL_STATUS_LABEL } from '@orvya/shared';
import {
  Badge,
  Modal,
  DescriptionList,
  Button,
  CopyButton,
  EmptyState,
  PageHeader,
  Skeleton,
  Table,
  COLUMN_WIDTH,
} from '@orvya/ui';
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
  const [paymentId, setPaymentId] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ['portal', 'invoices'],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<Invoice[]>('/portal/invoices', undefined, { signal }),
  });
  const payment = q.data?.find((item) => item.id === paymentId);
  return (
    <>
      {payment && (
        <Modal
          open
          title={`Opções de pagamento · Fatura nº ${payment.number}`}
          onClose={() => setPaymentId(null)}
          footer={
            <>
              <Button variant="outline" onClick={() => setPaymentId(null)}>
                Fechar
              </Button>
              {!(payment.paidAt || payment.status === 'PAID') && (
                <>
                  <CopyButton text={payment.pixPayload} label="Copiar PIX" message="Código PIX copiado." />
                  <CopyButton
                    text={payment.identificationField}
                    label="Copiar linha digitável"
                    message="Linha digitável copiada."
                  />
                  {payment.boletoUrl && (
                    <Button asChild variant="outline">
                      <a href={payment.boletoUrl} target="_blank" rel="noopener noreferrer">
                        Abrir boleto
                      </a>
                    </Button>
                  )}
                  {payment.chargeUrl && (
                    <Button asChild variant="outline">
                      <a href={payment.chargeUrl} target="_blank" rel="noopener noreferrer">
                        Abrir fatura no provedor
                      </a>
                    </Button>
                  )}
                </>
              )}
            </>
          }
        >
          <div className="stack-sm">
            <DescriptionList
              items={[
                ['Valor', money(payment.netValue)],
                ['Vencimento', date(payment.dueDate)],
                ['Situação', BILL_STATUS_LABEL[payment.status] ?? payment.status],
              ]}
            />
            {payment.paidAt || payment.status === 'PAID' ? (
              <p>Esta fatura já está paga.</p>
            ) : (
              <>
                {!payment.boletoUrl &&
                  !payment.chargeUrl &&
                  !payment.pixPayload &&
                  !payment.identificationField && <p>Fale com o escritório para receber a cobrança.</p>}
              </>
            )}
          </div>
        </Modal>
      )}
      <PageHeader title="Pagamentos" />
      {q.isLoading ? (
        <Skeleton count={3} height={48} />
      ) : q.isError ? (
        <ErrorCard
          title="Não foi possível carregar suas faturas."
          error={q.error}
          onRetry={() => q.refetch()}
        />
      ) : !q.data?.length ? (
        <EmptyState illustration="invoice" title="Nenhuma fatura por aqui" />
      ) : (
        <Table<Invoice>
          rowKey={(r) => r.id}
          rows={q.data}
          columns={[
            {
              key: 'n',
              header: 'Fatura',
              width: COLUMN_WIDTH.code,
              render: (r) => <strong>Nº {r.number}</strong>,
            },
            { key: 'issue', header: 'Emissão', width: COLUMN_WIDTH.date, render: (r) => date(r.issueDate) },
            { key: 'due', header: 'Vencimento', width: COLUMN_WIDTH.date, render: (r) => date(r.dueDate) },
            {
              key: 'value',
              header: 'Valor',
              width: COLUMN_WIDTH.money,
              render: (r) => <span className="tabular">{money(r.netValue)}</span>,
            },
            {
              key: 'status',
              header: 'Situação',
              width: COLUMN_WIDTH.status,
              render: (r) =>
                r.status === 'PAID' || r.paidAt ? (
                  <Badge tone="success">Paga{r.paidAt ? ` em ${date(r.paidAt)}` : ''}</Badge>
                ) : r.overdue ? (
                  <Badge tone="danger">Vencida</Badge>
                ) : (
                  <Badge tone="info">{BILL_STATUS_LABEL[r.status] ?? r.status}</Badge>
                ),
            },
            {
              key: 'pay',
              header: 'Pagar',
              width: COLUMN_WIDTH.short,
              render: (r) =>
                r.status === 'PAID' || r.paidAt ? (
                  <span className="muted">—</span>
                ) : (
                  <Button variant="link" size="sm" onClick={() => setPaymentId(r.id)}>
                    Ver opções de pagamento
                  </Button>
                ),
            },
          ]}
        />
      )}
    </>
  );
}
