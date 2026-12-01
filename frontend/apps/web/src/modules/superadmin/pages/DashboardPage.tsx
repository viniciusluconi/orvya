import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Card, Kpi, KpiRow, PageHeader, Skeleton, StatusDot, Tabs, type StatusTone } from '@orvya/ui';
import { ChevronRight } from '@orvya/ui/icons';
import { api } from '@/lib/api';
import { ErrorCard, useSaPerms } from '../ui';
import { useUrlTab } from '../kit';
import { ResourceCards } from './system/ResourceCards';
import { ReleaseHistory, SystemCard, SystemPanel } from './system/SystemPanel';

export interface ServiceStatus {
  key: string;
  label: string;
  status: 'ok' | 'warning' | 'error' | 'off';
  detail: string;
  link?: string | null;
}

/**
 * Parte de `/superadmin/dashboard` que o Painel usa. A API ainda devolve indicadores, pendências, versão e manutenção,
 * que saíram da tela (a versão em execução fica no cartão Sistema, da área Operação).
 */
interface FullDashboard {
  scoped?: false;
  services: ServiceStatus[];
  integrations: ServiceStatus[];
}

interface ScopedDashboard {
  scoped: true;
  cards: { label: string; value: string | number; link: string }[];
  services?: ServiceStatus[];
  integrations?: ServiceStatus[];
}

const STATUS_TONE: Record<ServiceStatus['status'], StatusTone> = { ok: 'success', warning: 'warning', error: 'danger', off: 'off' };
const STATUS_LABEL: Record<ServiceStatus['status'], string> = { ok: 'Funcionando', warning: 'Atenção', error: 'Com falha', off: 'Desligado' };

function StatusList({ items }: { items: ServiceStatus[] }) {
  if (!items.length) return <p className="m-0 px-5 py-4 text-sm text-muted-foreground">Sem informações dos serviços.</p>;
  return (
    <ul className="m-0 list-none divide-y divide-border p-0">
      {items.map((item) => {
        const body = (
          <>
            <StatusDot tone={STATUS_TONE[item.status]} label={STATUS_LABEL[item.status]} />
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium">{item.label}</span>
              <span className="block truncate text-xs text-muted-foreground">{item.detail}</span>
            </span>
            {item.link && <ChevronRight size="sm" aria-hidden className="shrink-0 text-muted-foreground" />}
          </>
        );
        return (
          <li key={item.key}>
            {item.link
              ? <Link to={item.link} className="flex items-center gap-3 px-5 py-2.5 text-foreground no-underline hover:bg-muted">{body}</Link>
              : <div className="flex items-center gap-3 px-5 py-2.5">{body}</div>}
          </li>
        );
      })}
    </ul>
  );
}

const TABS = ['overview', 'versions'] as const;
type Tab = (typeof TABS)[number];

/**
 * Painel em abas: Visão geral (para a área Operação, o uso do servidor ao vivo no topo; abaixo, em 3 colunas, Serviços,
 * Integrações que pedem atenção e Últimos erros) e Versões (versão em execução, ações, troca de versão e histórico),
 * só para a área Operação. O antigo `?tab=server` cai na Visão geral.
 */
export default function DashboardPage() {
  const perms = useSaPerms();
  const [requested, setTab] = useUrlTab<Tab>(TABS, 'overview');
  const tab: Tab = perms.canOperations ? requested : 'overview';
  const q = useQuery({ queryKey: ['sa', 'dashboard'], queryFn: ({ signal }) => api.get<FullDashboard | ScopedDashboard>('/superadmin/dashboard', undefined, { signal }), refetchInterval: 60_000 });
  const d = q.data;
  const attention = d?.integrations?.filter((i) => i.status === 'warning' || i.status === 'error') ?? [];
  const problems = (d?.services ?? []).filter((s) => s.status === 'warning' || s.status === 'error').length + attention.length;
  const integrationsCard = attention.length > 0
    ? <Card title="Integrações que pedem atenção" flush><StatusList items={attention} /></Card>
    : d?.integrations && <Card title="Integrações que pedem atenção" flush><p className="m-0 px-5 py-4 text-sm text-muted-foreground">Nenhuma integração pede atenção no momento.</p></Card>;
  return (
    <>
      <PageHeader title="Painel" />
      {perms.canOperations && (
        <Tabs<Tab>
          ariaLabel="Seções do painel"
          className="mb-5"
          value={tab}
          onChange={setTab}
          items={[
            { key: 'overview', label: 'Visão geral', count: problems || undefined },
            { key: 'versions', label: 'Versões' },
          ]}
        />
      )}
      {tab === 'overview' && (
        <div className="flex flex-col gap-6">
          {perms.canOperations && <ResourceCards />}
          {q.isError ? <ErrorCard error={q.error} onRetry={q.refetch} />
            : !d ? <Skeleton height={220} />
              : (
                <>
                  {d.scoped && d.cards.length > 0 && (
                    <KpiRow label="Indicadores">
                      {d.cards.slice(0, 4).map((card) => <Kpi key={card.link} label={card.label} value={card.value} to={card.link} />)}
                    </KpiRow>
                  )}
                  {!d.services && !d.integrations && !perms.canOperations
                    ? <p className="m-0 text-sm text-muted-foreground">Nenhuma integração pede atenção no momento.</p>
                    : (
                      <div className="grid items-start gap-6 lg:grid-cols-2 xl:grid-cols-3">
                        {d.services && <Card title="Serviços" flush><StatusList items={d.services} /></Card>}
                        {integrationsCard}
                        {perms.canOperations && <SystemPanel />}
                      </div>
                    )}
                </>
              )}
        </div>
      )}
      {tab === 'versions' && (
        <div className="grid items-start gap-6 lg:grid-cols-2">
          <SystemCard />
          <ReleaseHistory />
        </div>
      )}
    </>
  );
}
