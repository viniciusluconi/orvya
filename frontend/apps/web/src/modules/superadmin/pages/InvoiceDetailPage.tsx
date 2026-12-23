import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { cn } from '@orvya/ui/lib/utils';
import { useQuery } from '@tanstack/react-query';
import {
  Icon,
  BackLink,
  Badge,
  Banner,
  Button,
  Card,
  CopyButton,
  DescriptionList,
  EmptyState,
  PageHeader,
  Skeleton,
} from '@orvya/ui';
import { INVOICE_KIND_LABEL, SUBSCRIPTION_STATUS_LABEL } from '@orvya/shared';
import { api } from '@/lib/api';
import { date, dateTime, money } from '@/lib/format';
import { ErrorCard, StatusBadge, TenantLink, useSaPerms } from '../ui';
import {
  canSimulate,
  canSimulateRefund,
  InvoiceActionModal,
  type InvoiceAction,
} from '../billing/InvoiceActions';
import { billingTypeLabel, OPEN_STATUSES, webhookEventLabel, type Invoice } from '../billing/shared';
import { cycleLabel } from '../format';
import { billingPath } from '../paths';

// Detalhe da fatura — doc 06 §A.9.4.

interface Detail {
  invoice: Invoice;
  subscription: { id: string; status: string; plan: { code: string; name: string }; cycle: string } | null;
  timeline: {
    at: string;
    kind: 'WEBHOOK' | 'AUDIT';
    label: string;
    status?: string;
    eventId?: string;
    actorName?: string;
  }[];
  mode: string;
}

export default function InvoiceDetailPage() {
  const { id = '' } = useParams();
  const perms = useSaPerms();
  const [act, setAct] = useState<InvoiceAction | null>(null);
  const q = useQuery({
    queryKey: ['sa', 'invoice', id],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<Detail>(`/superadmin/invoices/${id}`, undefined, { signal }),
    refetchInterval: (query) =>
      query.state.data && OPEN_STATUSES.includes(query.state.data.invoice.status) ? 5000 : false,
  });
  // O link de volta do design system, o mesmo das demais páginas de detalhe do painel.
  const back = <BackLink to={billingPath('invoices')} label="Cobranças" />;
  // Só sem dados: uma releitura que falha não pode fechar a ação que a pessoa está preenchendo.
  if (q.isError && !q.data)
    return (
      <>
        <PageHeader title="Fatura" back={back} />
        <ErrorCard error={q.error} onRetry={q.refetch} />
      </>
    );
  if (!q.data)
    return (
      <>
        <PageHeader title="Fatura" back={back} />
        <Card>
          <Skeleton count={8} />
        </Card>
      </>
    );
  const { invoice: inv, subscription, timeline, mode } = q.data;
  const isOpen = OPEN_STATUSES.includes(inv.status) && !!inv.asaasPaymentId;
  const b = perms.canBilling;
  const sim = canSimulate(inv, mode);
  const refundable = ['RECEIVED', 'CONFIRMED'].includes(inv.status);

  return (
    <div className="stack">
      <PageHeader
        title={inv.description ?? `Fatura ${INVOICE_KIND_LABEL[inv.kind]}`}
        subtitle={
          <span className="row">
            <StatusBadge kind="invoice" status={inv.status} />
            {inv.simulated && <Badge tone="info">Modo de testes</Badge>}
            {inv.tenant && <TenantLink tenant={inv.tenant} />}
            <span>
              {money(inv.value)} · vence em {date(inv.dueDate)}
            </span>
          </span>
        }
        back={back}
        actions={
          inv.invoiceUrl ? (
            <Button
              variant="outline"
              icon={<Icon name="external-link" />}
              onClick={() => window.open(inv.invoiceUrl!, '_blank', 'noopener')}
            >
              Abrir fatura
            </Button>
          ) : undefined
        }
      />

      {inv.failureReason && (
        <Banner
          tone={inv.issuanceStatus === 'FAILED' ? 'warning' : 'info'}
          title={inv.issuanceStatus === 'FAILED' ? 'Emissão não concluída' : 'Emissão em verificação'}
        >
          {inv.failureReason}
        </Banner>
      )}

      {b && (
        <Card title="Ações">
          <div className="row">
            {isOpen && (
              <Button variant="outline" size="sm" onClick={() => setAct('resend')}>
                Reenviar link
              </Button>
            )}
            {isOpen && (
              <Button variant="outline" size="sm" onClick={() => setAct('dueDate')}>
                Alterar vencimento
              </Button>
            )}
            {isOpen && (
              <Button variant="outline" size="sm" onClick={() => setAct('receive')}>
                Receber em dinheiro
              </Button>
            )}
            {inv.status === 'RECEIVED_IN_CASH' && (
              <Button variant="outline" size="sm" onClick={() => setAct('undo')}>
                Desfazer recebimento
              </Button>
            )}
            {refundable && (
              <Button
                variant="outline"
                size="sm"
                disabled={inv.billingType === 'BOLETO'}
                onClick={() => setAct('refund')}
                title={
                  inv.billingType === 'BOLETO'
                    ? 'Estorno de boleto deve ser feito no painel do provedor de pagamentos'
                    : undefined
                }
              >
                Estornar
              </Button>
            )}
            <Button variant="outline" size="sm" onClick={() => setAct('sync')}>
              {inv.asaasPaymentId ? 'Atualizar situação' : 'Verificar emissão'}
            </Button>
            {sim && isOpen && (
              <Button variant="default" size="sm" onClick={() => setAct('simulatePaid')}>
                Simular pagamento
              </Button>
            )}
            {sim && inv.status === 'PENDING' && (
              <Button variant="outline" size="sm" onClick={() => setAct('simulateOverdue')}>
                Simular vencimento
              </Button>
            )}
            {canSimulateRefund(inv, mode) &&
              ['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH'].includes(inv.status) && (
                <Button variant="outline" size="sm" onClick={() => setAct('simulateRefund')}>
                  Simular estorno
                </Button>
              )}
            {OPEN_STATUSES.includes(inv.status) && (
              <Button variant="destructive" size="sm" onClick={() => setAct('cancel')}>
                Cancelar cobrança
              </Button>
            )}
          </div>
        </Card>
      )}

      <div className="grid-main-side">
        <Card title="Dados da fatura">
          <DescriptionList
            items={[
              ['Escritório', inv.tenant ? <TenantLink tenant={inv.tenant} /> : '—'],
              [
                'Assinatura',
                subscription
                  ? `${subscription.plan.name} (${cycleLabel(subscription.cycle).toLowerCase()}) · ${SUBSCRIPTION_STATUS_LABEL[subscription.status] ?? subscription.status}`
                  : '—',
              ],
              ['Tipo', INVOICE_KIND_LABEL[inv.kind] ?? inv.kind],
              ['Valor bruto', money(inv.value)],
              ['Valor líquido', inv.netValue ? money(inv.netValue) : '—'],
              ...(inv.receivedValue
                ? ([['Recebido em dinheiro', money(inv.receivedValue)]] as [string, string][])
                : []),
              ['Estornado', Number(inv.refundedValue ?? 0) > 0 ? money(inv.refundedValue) : '—'],
              ['Vencimento', date(inv.dueDate)],
              ['Pago em', inv.paidAt ? date(inv.paidAt) : '—'],
              ['Cancelada em', inv.canceledAt ? dateTime(inv.canceledAt) : '—'],
              ['Forma', billingTypeLabel(inv.billingType)],
              [
                'Código no provedor',
                inv.asaasPaymentId ? (
                  <span className="row">
                    <code>{inv.asaasPaymentId}</code>
                    <CopyButton
                      iconOnly
                      text={inv.asaasPaymentId}
                      label="Copiar código no provedor"
                      message="Código copiado."
                    />
                  </span>
                ) : (
                  '—'
                ),
              ],
              [
                'Link da fatura',
                inv.invoiceUrl ? (
                  <span className="row">
                    <a href={inv.invoiceUrl} target="_blank" rel="noreferrer">
                      Abrir
                    </a>
                    <CopyButton
                      iconOnly
                      text={inv.invoiceUrl}
                      label="Copiar link da fatura"
                      message="Link copiado."
                    />
                  </span>
                ) : (
                  '—'
                ),
              ],
              [
                'Boleto (PDF)',
                inv.bankSlipUrl ? (
                  <span className="row">
                    <a href={inv.bankSlipUrl} target="_blank" rel="noreferrer">
                      Abrir
                    </a>
                    <CopyButton
                      iconOnly
                      text={inv.bankSlipUrl}
                      label="Copiar link do boleto"
                      message="Link copiado."
                    />
                  </span>
                ) : (
                  '—'
                ),
              ],
              [
                'Linha digitável',
                inv.identificationField ? (
                  <span className="row">
                    <code className="break-all">{inv.identificationField}</code>
                    <CopyButton
                      iconOnly
                      text={inv.identificationField}
                      label="Copiar linha digitável"
                      message="Linha digitável copiada."
                    />
                  </span>
                ) : (
                  '—'
                ),
              ],
              [
                'PIX copia e cola',
                isOpen && (!inv.billingType || ['PIX', 'UNDEFINED'].includes(inv.billingType)) ? (
                  <Button variant="link" size="sm" onClick={() => setAct('pix')}>
                    Gerar
                  </Button>
                ) : (
                  '—'
                ),
              ],
              ['Criada em', dateTime(inv.createdAt)],
            ]}
          />
        </Card>
        <Card title="Linha do tempo">
          {timeline.length === 0 ? (
            <EmptyState compact illustration="history" title="Nenhum evento registrado" />
          ) : (
            <ol className="m-0 flex list-none flex-col gap-4 p-0">
              {timeline.map((t, i) => (
                <li
                  key={i}
                  className={cn(
                    'border-l-[3px] pl-4',
                    t.kind === 'WEBHOOK' ? 'border-l-primary' : 'border-l-border',
                  )}
                >
                  <div className="text-sm text-muted-foreground">
                    {dateTime(t.at)} ·{' '}
                    {t.kind === 'WEBHOOK' ? 'Provedor de pagamentos' : 'Alteração no painel'}
                    {t.actorName ? ` · ${t.actorName}` : ''}
                  </div>
                  <div className="row">
                    <span>{t.kind === 'WEBHOOK' ? webhookEventLabel(t.label) : t.label}</span>
                    {t.status && <StatusBadge kind="webhook" status={t.status} />}
                    {t.eventId && (
                      <Link to={billingPath('reconciliation', { section: 'webhooks', eventId: t.eventId })}>
                        Ver notificação
                      </Link>
                    )}
                  </div>
                </li>
              ))}
            </ol>
          )}
        </Card>
      </div>
      <InvoiceActionModal
        invoice={inv}
        action={act}
        onClose={() => setAct(null)}
        onDone={() => q.refetch()}
      />
    </div>
  );
}
