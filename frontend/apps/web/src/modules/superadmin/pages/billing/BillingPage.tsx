import { Link, Navigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Banner, Button, Icon, PageHeader, Tabs } from '@orvya/ui';
import { PlusIcon } from '@orvya/ui/icons';
import { api } from '@/lib/api';
import { plural } from '@/lib/format';
import { useSaPerms } from '../../ui';
import { billingPath, integrationPath, type BillingTab } from '../../paths';
import { useUrlTab } from '../../kit';
import { InvoicesTab } from './InvoicesTab';
import { SubscriptionsTab } from './SubscriptionsTab';
import { DunningTab } from './DunningTab';
import { ReconciliationTab } from './ReconciliationTab';
import { RulesTab } from './RulesTab';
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

const TABS: readonly BillingTab[] = [
  'invoices',
  'subscriptions',
  'dunning',
  'reconciliation',
  'rules',
  'results',
];

/**
 * Cobranças da plataforma: faturas, assinaturas comerciais, inadimplência, a conferência com o provedor, as regras de
 * cobrança e os resultados. As cobranças que cada escritório faz aos próprios clientes não aparecem aqui (ficam no
 * detalhe do escritório). No topo, só o que pede ação: provedor desconectado, divergências e notificações com falha.
 */
export default function BillingPage() {
  const perms = useSaPerms();
  const [params] = useSearchParams();
  const [tab, setTab] = useUrlTab<BillingTab>(TABS, 'invoices', [
    'status',
    'tenantId',
    'billingType',
    'kind',
    'dueFrom',
    'dueTo',
    'paidFrom',
    'paidTo',
    'q',
    'plan',
    'cycle',
    'scheduled',
    'complimentary',
    'stage',
    'overdueRange',
    'section',
    'runId',
    'type',
    'eventId',
    'new',
    'sort',
    'pageSize',
    'period',
    'from',
    'to',
  ]);
  const summary = useQuery({
    queryKey: ['sa', 'billing', 'summary'],
    queryFn: ({ signal }) => api.get<BillingSummary>('/superadmin/billing/summary', undefined, { signal }),
    refetchInterval: 60_000,
  });
  const s = summary.data;
  const action = (s?.reconciliationOpen ?? 0) + (s?.webhookFailed ?? 0);
  // As regras de cobrança saíram de Inadimplência (`?tab=dunning&section=policy`) para uma aba própria.
  if (params.get('tab') === 'dunning' && params.get('section') === 'policy')
    return <Navigate to={billingPath('rules')} replace />;
  return (
    <>
      <PageHeader
        title="Cobranças"
        subtitle="Assinaturas cobradas dos escritórios. A cobrança aos clientes deles fica em cada escritório."
        actions={
          perms.canBilling && s?.mode !== 'DISCONNECTED' ? (
            <Button asChild>
              <Link to={billingPath('invoices', { new: 'invoice' })} className="no-underline">
                <PlusIcon size="sm" />
                Cobrança avulsa
              </Link>
            </Button>
          ) : undefined
        }
      />
      {s?.mode === 'DISCONNECTED' && (
        <div className="mb-4">
          <Banner tone="warning" title="Cobrança desconectada">
            Nenhuma nova cobrança pode ser emitida.{' '}
            <Link to={integrationPath('asaas')}>Configure o Asaas da plataforma</Link>.
          </Banner>
        </div>
      )}
      {s && s.reconciliationOpen > 0 && (
        <div className="mb-3">
          <Banner
            tone="warning"
            title={plural(
              s.reconciliationOpen,
              'divergência aberta com o provedor',
              'divergências abertas com o provedor',
            )}
          >
            Confira e resolva em{' '}
            <Link to={billingPath('reconciliation', { section: 'items' })}>Conferência › Divergências</Link>.
          </Banner>
        </div>
      )}
      {s && s.webhookFailed > 0 && (
        <div className="mb-3">
          <Banner
            tone="danger"
            title={plural(
              s.webhookFailed,
              'notificação de pagamento com falha',
              'notificações de pagamento com falha',
            )}
          >
            Pagamentos podem não ter sido registrados.{' '}
            <Link to={billingPath('reconciliation', { section: 'webhooks', status: 'FAILED' })}>
              Ver e processar novamente
            </Link>
            .
          </Banner>
        </div>
      )}
      <Tabs<BillingTab>
        ariaLabel="Cobranças"
        className="mb-5"
        value={tab}
        onChange={setTab}
        items={[
          {
            key: 'invoices',
            label: 'Faturas',
            icon: <Icon name="receipt" />,
            count: s ? s.openCount + s.overdueCount : undefined,
          },
          { key: 'subscriptions', label: 'Assinaturas', icon: <Icon name="repeat" /> },
          {
            key: 'dunning',
            label: 'Inadimplência',
            icon: <Icon name="exclamation-circle" />,
            status: s
              ? {
                  tone: s.delinquentTenants ? 'warning' : 'success',
                  label: s.delinquentTenants
                    ? plural(s.delinquentTenants, 'escritório em atraso', 'escritórios em atraso')
                    : 'Nenhum escritório em atraso',
                }
              : null,
          },
          {
            key: 'reconciliation',
            label: 'Conferência',
            icon: <Icon name="check-double" />,
            status: s
              ? {
                  tone: action ? 'danger' : 'success',
                  label: action ? 'Há itens que pedem ação' : 'Sem pendências',
                }
              : null,
          },
          { key: 'rules', label: 'Regras', icon: <Icon name="sliders-h" /> },
          { key: 'results', label: 'Resultados', icon: <Icon name="chart-bar" /> },
        ]}
      />
      {tab === 'invoices' && <InvoicesTab />}
      {tab === 'subscriptions' && <SubscriptionsTab />}
      {tab === 'dunning' && <DunningTab />}
      {tab === 'reconciliation' && <ReconciliationTab />}
      {tab === 'rules' && <RulesTab />}
      {tab === 'results' && <MetricsTab />}
    </>
  );
}
