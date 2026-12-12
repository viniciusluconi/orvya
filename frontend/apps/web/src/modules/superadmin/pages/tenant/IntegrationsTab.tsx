import { useQuery } from '@tanstack/react-query';
import { Badge, EmptyState, Skeleton, Table, type BadgeTone, type Column, COLUMN_WIDTH } from '@orvya/ui';
import { CHARGE_PROVIDER_LABEL, chargeEnvironmentLabel } from '@orvya/shared';
import { api } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { ErrorCard } from '../../ui';

/** Situação da integração da conta com o provedor: rótulo em português e o tom do Badge (o código cru não aparece). */
const INTEGRATION_STATUS: Record<string, { label: string; tone: BadgeTone }> = {
  ACTIVE: { label: 'Ativo', tone: 'success' },
  WEBHOOK_PENDING: { label: 'Notificações pendentes', tone: 'warning' },
  ERROR: { label: 'Com erro', tone: 'danger' },
};

interface IntegrationRow {
  accountId: string;
  name: string;
  provider: 'ASAAS' | 'EFI';
  enabled: boolean;
  environment: string | null;
  keyMasked: string | null;
  walletId: string | null;
  status: string | null;
  webhookUrl?: string | null;
  lastEventAt: string | null;
}

export function IntegrationsTab({ id }: { id: string }) {
  const q = useQuery({
    queryKey: ['sa', 'tenant', id, 'integrations'],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<IntegrationRow[]>(`/superadmin/tenants/${id}/integrations`, undefined, { signal }),
  });
  if (q.isError) return <ErrorCard error={q.error} onRetry={q.refetch} />;
  if (!q.data) return <Skeleton count={3} />;
  if (q.data.length === 0)
    return (
      <EmptyState
        compact
        illustration="bank"
        title="Nenhuma conta financeira credenciada em um provedor de cobrança"
      />
    );
  const cols: Column<IntegrationRow>[] = [
    { key: 'name', header: 'Conta', render: (r) => <span className="font-medium">{r.name}</span> },
    {
      key: 'provider',
      width: COLUMN_WIDTH.short,
      header: 'Provedor',
      render: (r) => CHARGE_PROVIDER_LABEL[r.provider] ?? r.provider,
    },
    {
      key: 'env',
      header: 'Ambiente',
      width: COLUMN_WIDTH.short,
      render: (r) => (r.environment ? chargeEnvironmentLabel(r.provider, r.environment) : '—'),
    },
    { key: 'key', header: 'Chave', width: COLUMN_WIDTH.code, render: (r) => r.keyMasked ?? '—' },
    {
      key: 'wallet',
      header: 'Carteira',
      width: COLUMN_WIDTH.code,
      render: (r) => <code>{r.walletId ?? '—'}</code>,
    },
    {
      key: 'status',
      header: 'Situação da integração',
      width: COLUMN_WIDTH.status,
      render: (r) =>
        r.status ? (
          <Badge tone={INTEGRATION_STATUS[r.status]?.tone ?? 'warning'}>
            {INTEGRATION_STATUS[r.status]?.label ?? r.status}
          </Badge>
        ) : (
          '—'
        ),
    },
    {
      key: 'last',
      header: 'Último evento',
      width: COLUMN_WIDTH.dateTime,
      render: (r) => (r.lastEventAt ? dateTime(r.lastEventAt) : '—'),
    },
  ];
  return (
    <Table
      caption="Contas financeiras do escritório"
      columns={cols}
      rows={q.data}
      rowKey={(r) => r.accountId}
    />
  );
}
