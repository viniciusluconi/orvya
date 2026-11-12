import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Card, Kpi, KpiRow, PageHeader, Skeleton, StatusDot, type StatusTone } from '@orvya/ui';
import { ChevronRight } from '@orvya/ui/icons';
import { api } from '@/lib/api';
import { ErrorCard, useSaPerms } from '../ui';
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

function StatusList({ items, empty }: { items: ServiceStatus[]; empty: string }) {
  if (!items.length) return <p className="m-0 px-5 py-4 text-sm text-muted-foreground">{empty}</p>;
  return (
    <ul className="m-0 list-none divide-y divide-border p-0">
      {items.map((item) => {
        const body = (
          <>
            <StatusDot tone={STATUS_TONE[item.status]} label={STATUS_LABEL[item.status]} />
            <span className="min-w-0 flex-1">
              <span className="block text-sm">{item.label}</span>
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

/**
 * Painel: situação dos serviços e das integrações; para a área Operação, também o uso do servidor, os últimos erros
 * (abaixo de Serviços) e o cartão Sistema (versão, ações e troca de versão) com o histórico de versões logo abaixo. Os
 * indicadores comerciais, as pendências e os cartões "Versão e manutenção" e "Atividade recente" saíram da tela.
 */
export default function DashboardPage() {
  const perms = useSaPerms();
  const q = useQuery({ queryKey: ['sa', 'dashboard'], queryFn: ({ signal }) => api.get<FullDashboard | ScopedDashboard>('/superadmin/dashboard', undefined, { signal }), refetchInterval: 60_000 });
  const header = <PageHeader title="Painel" subtitle="Situação dos serviços, das integrações e do sistema da plataforma." />;
  if (q.isError) return <>{header}<ErrorCard error={q.error} onRetry={q.refetch} /></>;
  const d = q.data;
  if (!d) return <>{header}<Skeleton height={220} /></>;

  if (d.scoped) {
    return (
      <>
        {header}
        {perms.canOperations && <ResourceCards />}
        {d.cards.length > 0 && <KpiRow label="Indicadores" className="mb-6">{d.cards.slice(0, 4).map((card) => <Kpi key={card.link} label={card.label} value={card.value} to={card.link} />)}</KpiRow>}
        <div className="grid items-start gap-6 lg:grid-cols-2">
          {(d.services || perms.canOperations) && (
            <div className="flex min-w-0 flex-col gap-6">
              {d.services && <Card title="Serviços" flush><StatusList items={d.services} empty="Sem informações dos serviços." /></Card>}
              {perms.canOperations && <SystemPanel />}
            </div>
          )}
          {d.integrations && <Card title="Integrações" flush><StatusList items={d.integrations} empty="Nenhuma integração disponível para o seu acesso." /></Card>}
          {perms.canOperations && <div className="flex min-w-0 flex-col gap-6"><SystemCard /><ReleaseHistory /></div>}
        </div>
      </>
    );
  }

  return (
    <>
      {header}
      {perms.canOperations && <ResourceCards />}
      <div className="grid items-start gap-6 xl:grid-cols-3">
        <div className="flex min-w-0 flex-col gap-6">
          <Card title="Serviços" flush><StatusList items={d.services} empty="Sem informações dos serviços." /></Card>
          {perms.canOperations && <SystemPanel />}
        </div>
        <Card title="Integrações" flush action={<Link to="/superadmin/integrations" className="text-sm text-primary-text">Gerenciar</Link>}><StatusList items={d.integrations} empty="Nenhuma integração configurada." /></Card>
        {perms.canOperations && <div className="flex min-w-0 flex-col gap-6"><SystemCard /><ReleaseHistory /></div>}
      </div>
    </>
  );
}
