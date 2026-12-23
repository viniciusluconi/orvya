import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import {
  Badge,
  Button,
  Card,
  DescriptionList,
  Disclosure,
  EmptyState,
  Pagination,
  Skeleton,
  Table,
  useToast,
  type Column,
  COLUMN_WIDTH,
} from '@orvya/ui';
import { BILLING_TYPE_LABEL, INVOICE_KIND_LABEL, invoiceBillingTypeLabel } from '@orvya/shared';
import { api, errorMessage } from '@/lib/api';
import { periodAhead } from '@/modules/plan/shared';
import { date, money, plural } from '@/lib/format';
import { ErrorCard, StatusBadge, useSaPerms, type AdminPage } from '../../ui';
import type { TenantDetail } from '../../components/TenantActionModal';
import { cycleLabel } from '../../format';
import { invoicePath } from '../../paths';

type Row = [ReactNode, ReactNode];

interface InvoiceRow {
  id: string;
  kind: string;
  description: string | null;
  value: string;
  netValue: string | null;
  dueDate: string;
  status: string;
  billingType: string | null;
  paidAt: string | null;
  asaasPaymentId: string | null;
}

/**
 * Assinatura e faturas do escritório (cobrança da plataforma): o que pede ação (emissão pendente, cancelamento
 * agendado), a assinatura completa num só cartão e as faturas, que abrem o detalhe da fatura.
 */
export function BillingTab({ t }: { t: TenantDetail }) {
  const navigate = useNavigate();
  const perms = useSaPerms();
  const toast = useToast();
  const qc = useQueryClient();
  const operation = useMutation({
    mutationFn: (action: 'retry-checkout' | 'reactivate') =>
      api.post(`/superadmin/subscriptions/${t.subscription!.id}/${action}`, {}),
    onMutate: () => toast.loading('Atualizando assinatura…'),
    onSuccess: (r: any, action, id) => {
      toast.success(
        action === 'retry-checkout'
          ? r.invoice
            ? 'Cobrança emitida. Aguardando pagamento.'
            : 'Contratação em verificação. Acompanhe a mesma emissão.'
          : 'Agendamento de cancelamento desfeito.',
        { id },
      );
      qc.invalidateQueries({ queryKey: ['sa', 'tenant', t.id] });
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const [page, setPage] = useState(1);
  const q = useQuery({
    queryKey: ['sa', 'tenant', t.id, 'invoices', page],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<AdminPage<InvoiceRow>>(`/superadmin/tenants/${t.id}/invoices`, { page }, { signal }),
    placeholderData: keepPreviousData,
  });
  const s = t.subscription;
  const cols: Column<InvoiceRow>[] = [
    {
      key: 'due',
      header: 'Vencimento',
      width: COLUMN_WIDTH.date,
      render: (i) => (
        <span className={i.status === 'OVERDUE' ? 'text-destructive' : undefined}>{date(i.dueDate)}</span>
      ),
    },
    {
      key: 'desc',
      header: 'Descrição',
      render: (i) => (
        <span>
          <span className="font-medium">{i.description ?? '—'}</span>{' '}
          {i.kind !== 'SUBSCRIPTION' && <Badge tone="info">{INVOICE_KIND_LABEL[i.kind] ?? i.kind}</Badge>}
        </span>
      ),
    },
    {
      key: 'value',
      header: 'Valor',
      width: COLUMN_WIDTH.money,
      align: 'right',
      render: (i) => money(i.value),
    },
    {
      key: 'status',
      header: 'Status',
      width: COLUMN_WIDTH.status,
      render: (i) => <StatusBadge status={i.status} kind="invoice" />,
    },
    {
      key: 'type',
      header: 'Forma',
      width: COLUMN_WIDTH.short,
      render: (i) => invoiceBillingTypeLabel(i.billingType, s?.billingType),
    },
    { key: 'paid', header: 'Pago em', width: COLUMN_WIDTH.date, render: (i) => date(i.paidAt) || '—' },
  ];
  return (
    <div className="stack">
      {s?.status === 'PENDING_PAYMENT' && (
        <Card title={s.asaasSubscriptionId ? 'Aguardando pagamento' : 'Cobrança pendente de emissão'}>
          <p>
            Revise CPF/CNPJ e contato em Editar cadastro. Verifique a mesma contratação para concluir a
            emissão.
          </p>
          {perms.canBilling && (
            <Button loading={operation.isPending} onClick={() => operation.mutate('retry-checkout')}>
              Corrigir dados e verificar emissão
            </Button>
          )}
        </Card>
      )}
      {s?.cancelAt && s.status !== 'CANCELED' && (
        <Card title={`Cancelamento agendado para ${date(s.cancelAt)}`}>
          <p>O acesso continua conforme as condições contratadas até essa data.</p>
          {perms.canBilling && (
            <Button loading={operation.isPending} onClick={() => operation.mutate('reactivate')}>
              Desfazer agendamento
            </Button>
          )}
        </Card>
      )}
      <Card title="Assinatura">
        {s ? (
          <div className="stack-sm">
            <DescriptionList
              items={[
                ['Plano', `${s.plan.name} (${s.plan.code}) · ${cycleLabel(s.cycle).toLowerCase()}`],
                ['Pagamento', <StatusBadge status={s.status} kind="subscription" />],
                ['Valor', s.isComplimentary ? 'Cortesia' : money(s.value ?? 0)],
                ...(s.customPrice ? [['Valor negociado atual', money(s.customPrice)] as Row] : []),
                [
                  'Forma de pagamento',
                  s.billingType
                    ? (BILLING_TYPE_LABEL[s.billingType as keyof typeof BILLING_TYPE_LABEL] ?? s.billingType)
                    : '—',
                ],
                [
                  periodAhead(s.currentPeriodStart) ? 'Período já pago' : 'Período atual',
                  s.currentPeriodStart ? `${date(s.currentPeriodStart)} – ${date(s.currentPeriodEnd)}` : '—',
                ],
                ['Próximo vencimento', date(t.billingSummary?.nextDueAt) || '—'],
                ...(t.billingSummary?.overdueDays
                  ? [
                      [
                        'Pagamento vencido',
                        `${money(t.billingSummary.overdueValue)} em atraso há ${plural(t.billingSummary.overdueDays, 'dia', 'dias')}`,
                      ] as Row,
                    ]
                  : []),
                ...(t.status === 'TRIAL' ? [['Teste grátis até', date(t.trialEndsAt)] as Row] : []),
                ...(s.pendingPlan
                  ? [['Mudança agendada', `${s.pendingPlan.code} em ${date(s.pendingChangeAt)}`] as Row]
                  : []),
                ...(t.dunningPausedUntil
                  ? [['Cobrança automática pausada até', date(t.dunningPausedUntil)] as Row]
                  : []),
              ]}
            />
            <Disclosure title="Informações do provedor">
              <DescriptionList
                items={[
                  ['Situação no provedor', s.asaasStatus ?? '—'],
                  ['Cliente no provedor', s.asaasCustomerId ?? '—'],
                  ['Assinatura no provedor', s.asaasSubscriptionId ?? '—'],
                  ['Etapa da cobrança automática', String(s.dunningStage ?? 0)],
                ]}
              />
            </Disclosure>
          </div>
        ) : (
          <p className="muted">Sem assinatura.</p>
        )}
      </Card>
      <Card title="Faturas">
        {q.isError ? (
          <ErrorCard error={q.error} onRetry={q.refetch} />
        ) : !q.data ? (
          <Skeleton count={4} />
        ) : q.data.total === 0 ? (
          <EmptyState compact illustration="invoice" title="Nenhuma fatura emitida para este escritório" />
        ) : (
          <>
            <Table
              caption={`Faturas de ${t.name}`}
              columns={cols}
              rows={q.data.data}
              rowKey={(i) => i.id}
              onRowClick={perms.canBillingRead ? (i) => navigate(invoicePath(i.id)) : undefined}
            />
            <Pagination page={page} pageSize={q.data.pageSize} total={q.data.total} onPage={setPage} />
          </>
        )}
      </Card>
    </div>
  );
}
