import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Banner, Button, Kpi, KpiRow, PageHeader, Tabs } from '@orvya/ui';
import { CircleAlertIcon, PlusIcon, ReceiptTextIcon, Repeat, TriangleAlertIcon } from '@orvya/ui/icons';
import { api } from '@/lib/api';
import { money } from '@/lib/format';
import { useSaPerms } from '../../ui';
import { billingPath, integrationPath } from '../../paths';
import { useUrlTab } from '../../kit';
import { InvoicesTab } from './InvoicesTab';
import { SubscriptionsTab } from './SubscriptionsTab';
import { DunningTab } from './DunningTab';
import { ReconciliationTab } from './ReconciliationTab';
import { MetricsTab } from './MetricsTab';

export interface BillingSummary {
  mode: 'SIMULATED' | 'SANDBOX' | 'PRODUCTION' | 'DISCONNECTED';
  mrr: string;
  payingSubscriptions: number;
  complimentary: number;
  receivedMonth: string;
  receivedCount: number;
  openValue: string;
  openCount: number;
  overdueValue: string;
  overdueCount: number;
  delinquentTenants: number;
  reconciliationOpen: number;
  webhookFailed: number;
}

const TABS = ['invoices', 'subscriptions', 'dunning', 'reconciliation', 'results'] as const;
type Tab = (typeof TABS)[number];

/**
 * Cobranças da plataforma: faturas, assinaturas comerciais, inadimplência e a conferência com o provedor. As
 * cobranças que cada escritório faz aos próprios clientes não aparecem aqui (ficam no detalhe do escritório).
 */
export default function BillingPage() {
  const perms = useSaPerms();
  const [tab, setTab] = useUrlTab<Tab>(TABS, 'invoices', ['status', 'tenantId', 'billingType', 'kind', 'dueFrom', 'dueTo', 'paidFrom', 'paidTo', 'q', 'plan', 'cycle', 'scheduled', 'complimentary', 'stage', 'overdueRange', 'section', 'runId', 'type', 'eventId', 'new', 'sort', 'pageSize', 'period', 'from', 'to']);
  const summary = useQuery({ queryKey: ['sa', 'billing', 'summary'], queryFn: ({ signal }) => api.get<BillingSummary>('/superadmin/billing/summary', undefined, { signal }), refetchInterval: 60_000 });
  const s = summary.data;
  const loading = summary.isLoading;
  const action = (s?.reconciliationOpen ?? 0) + (s?.webhookFailed ?? 0);
  return (
    <>
      <PageHeader
        title="Cobranças"
        subtitle="Assinatura do Orvya cobrada dos escritórios. As cobranças dos escritórios aos próprios clientes ficam no detalhe de cada escritório."
        actions={perms.canBilling && s?.mode !== 'DISCONNECTED' ? (
          <Button asChild>
            <Link to={billingPath('invoices', { new: 'invoice' })} className="no-underline"><PlusIcon size="sm" />Cobrança avulsa</Link>
          </Button>
        ) : undefined}
      />
      {s?.mode === 'DISCONNECTED' && (
        <div className="mb-4"><Banner tone="warning" title="Cobrança desconectada">Nenhuma nova cobrança pode ser emitida. <Link to={integrationPath('asaas')}>Configure o Asaas da plataforma</Link>.</Banner></div>
      )}
      {s && s.reconciliationOpen > 0 && (
        <div className="mb-3"><Banner tone="warning" title={`${s.reconciliationOpen} divergência(s) aberta(s) com o provedor`}>Confira e resolva em <Link to={billingPath('reconciliation', { section: 'items' })}>Conferência › Divergências</Link>.</Banner></div>
      )}
      {s && s.webhookFailed > 0 && (
        <div className="mb-3"><Banner tone="danger" title={`${s.webhookFailed} notificação(ões) de pagamento com falha`}>Pagamentos podem não ter sido registrados. <Link to={billingPath('reconciliation', { section: 'webhooks', status: 'FAILED' })}>Ver e processar novamente</Link>.</Banner></div>
      )}
      <KpiRow label="Indicadores" className="mb-6">
        <Kpi label="Receita mensal recorrente" loading={loading} tone="accent" value={s ? money(s.mrr) : '—'} hint={s ? `${s.payingSubscriptions} assinatura(s) pagante(s) · ${s.complimentary} cortesia(s)` : undefined} to={billingPath('subscriptions')} />
        <Kpi label="Recebido no mês" loading={loading} tone="success" value={s ? money(s.receivedMonth) : '—'} hint={s ? `${s.receivedCount} pagamento(s)` : undefined} to={billingPath('invoices', { status: 'CONFIRMED,RECEIVED,RECEIVED_IN_CASH' })} />
        <Kpi label="A receber" loading={loading} value={s ? money(s.openValue) : '—'} hint={s ? `${s.openCount} cobrança(s) em aberto` : undefined} to={billingPath('invoices', { status: 'PENDING,AWAITING_RISK_ANALYSIS' })} />
        <Kpi label="Vencidas" loading={loading} tone={s?.overdueCount ? 'danger' : 'default'} icon={s?.overdueCount ? <CircleAlertIcon filled /> : undefined} value={s ? money(s.overdueValue) : '—'} hint={s ? `${s.overdueCount} cobrança(s) · ${s.delinquentTenants} escritório(s)` : undefined} to={billingPath('invoices', { status: 'OVERDUE' })} />
      </KpiRow>
      <Tabs<Tab>
        ariaLabel="Cobranças"
        className="mb-5"
        value={tab}
        onChange={setTab}
        items={[
          { key: 'invoices', label: 'Faturas', icon: <ReceiptTextIcon />, count: s ? s.openCount + s.overdueCount : undefined },
          { key: 'subscriptions', label: 'Assinaturas', icon: <Repeat /> },
          { key: 'dunning', label: 'Inadimplência', status: s ? { tone: s.delinquentTenants ? 'warning' : 'success', label: s.delinquentTenants ? `${s.delinquentTenants} escritório(s) em atraso` : 'Nenhum escritório em atraso' } : null },
          { key: 'reconciliation', label: 'Conferência', icon: action ? <TriangleAlertIcon filled /> : undefined, status: s ? { tone: action ? 'danger' : 'success', label: action ? 'Há itens que pedem ação' : 'Sem pendências' } : null },
          { key: 'results', label: 'Resultados' },
        ]}
      />
      {tab === 'invoices' && <InvoicesTab />}
      {tab === 'subscriptions' && <SubscriptionsTab />}
      {tab === 'dunning' && <DunningTab />}
      {tab === 'reconciliation' && <ReconciliationTab />}
      {tab === 'results' && <MetricsTab />}
    </>
  );
}
