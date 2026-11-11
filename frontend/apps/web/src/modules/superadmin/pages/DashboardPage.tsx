import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Skeleton, useToast } from '@orvya/ui';
import { ChevronRight } from '@orvya/ui/icons';
import { api, errorMessage } from '@/lib/api';
import { money, relative } from '@/lib/format';
import { ErrorCard, useSaPerms } from '../ui';
import type { AuditItem } from '../components/shared';
import { pct } from '../format';
import { activityPath, settingsPath } from '../paths';
import { AdminCard, AdminEmpty, AdminPageHeader, KeyValues, StatCard, StatGrid, StatusDot, type Tone } from '../kit';
import { ResourceCards } from './system/ResourceCards';
import { SystemPanel } from './system/SystemPanel';

export interface ServiceStatus {
  key: string;
  label: string;
  status: 'ok' | 'warning' | 'error' | 'off';
  detail: string;
  link?: string | null;
}

interface Pending { kind: string; label: string; count: number; link: string; action?: 'retryFailedJobs' }

interface FullDashboard {
  scoped?: false;
  kpis: {
    activeTenants: number;
    activeTenantsPrev: number | null;
    trialTenants: number;
    trialExpiring7d: number;
    mrr: string;
    mrrPrev: string | null;
    overdueValue: string;
    delinquentPct: number;
    churn30dPct: number;
    receivedMonth: string;
    receivedPrevMonth: string;
  };
  commercial: { newThisMonth: number; canceledThisMonth: number; revenueByPlan: { plan: string; value: string | number }[] };
  pending: Pending[];
  services: ServiceStatus[];
  integrations: ServiceStatus[];
  version: { app: string | null; release: string | null; gitSha: string | null; environment: string };
  maintenance: { enabled: boolean; message?: string | null };
  recentAudit: AuditItem[];
}

interface ScopedDashboard {
  scoped: true;
  cards: { label: string; value: string | number; link: string }[];
  services?: ServiceStatus[];
  integrations?: ServiceStatus[];
  version: FullDashboard['version'];
  maintenance: FullDashboard['maintenance'];
}

const STATUS_TONE: Record<ServiceStatus['status'], Tone> = { ok: 'success', warning: 'warning', error: 'danger', off: 'muted' };
const STATUS_LABEL: Record<ServiceStatus['status'], string> = { ok: 'Funcionando', warning: 'Atenção', error: 'Com falha', off: 'Desligado' };

/** Variação em relação ao mês anterior, em texto curto para o detalhe do indicador. */
function variation(current: number, previous: number | null | undefined, isMoney = false) {
  if (previous === null || previous === undefined || Number.isNaN(previous) || (!previous && !current)) return 'sem base de comparação';
  const diff = current - previous;
  const percent = previous ? Math.round((diff / previous) * 100) : 100;
  const amount = isMoney ? money(Math.abs(diff)) : Math.abs(diff).toLocaleString('pt-BR');
  return `${diff >= 0 ? '+' : '−'}${amount} (${diff >= 0 ? '+' : ''}${percent}%) no mês`;
}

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
            {item.link && <ChevronRight size={16} aria-hidden className="shrink-0 text-muted-foreground" />}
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

function VersionCard({ version, maintenance }: { version: FullDashboard['version']; maintenance: FullDashboard['maintenance'] }) {
  return (
    <AdminCard title="Versão e manutenção" flush actions={<Link to={settingsPath('maintenance')} className="text-primary-text">Configurar</Link>}>
      <KeyValues divided items={[
        ['Versão em execução', version.app ?? '—'],
        ['Versão informada no painel', version.release ?? '—'],
        ['Commit', version.gitSha ? <code className="text-xs">{version.gitSha}</code> : '—'],
        ['Ambiente', version.environment],
        ['Modo de manutenção', maintenance.enabled ? <span className="text-warning">Ativo{maintenance.message ? ` · ${maintenance.message}` : ''}</span> : 'Desligado'],
      ]} />
    </AdminCard>
  );
}

/** Painel: resumo comercial e operacional, o que pede ação e a situação dos serviços e integrações. */
export default function DashboardPage() {
  const perms = useSaPerms();
  const toast = useToast();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['sa', 'dashboard'], queryFn: ({ signal }) => api.get<FullDashboard | ScopedDashboard>('/superadmin/dashboard', undefined, { signal }), refetchInterval: 60_000 });
  const retry = useMutation({
    mutationFn: () => api.post<{ retried: number }>('/superadmin/system/queues/orvya/retry-failed'),
    onMutate: () => toast.loading('Reenfileirando tarefas com falha…'),
    onSuccess: (r, _v, id) => { toast.success(`${r.retried} tarefa(s) reenfileirada(s).`, { id }); void qc.invalidateQueries({ queryKey: ['sa', 'dashboard'] }); },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const header = <AdminPageHeader title="Painel" subtitle="Situação da plataforma e o que precisa de atenção." />;
  if (q.isError) return <>{header}<ErrorCard error={q.error} onRetry={q.refetch} /></>;
  const d = q.data;
  if (!d) return <>{header}<StatGrid>{Array.from({ length: 4 }, (_, i) => <StatCard key={i} label="Carregando" value="" loading />)}</StatGrid><Skeleton height={220} /></>;

  if (d.scoped) {
    return (
      <>
        {header}
        {perms.canOperations && <ResourceCards />}
        {d.cards.length > 0 && <StatGrid columns={d.cards.length >= 4 ? 4 : d.cards.length >= 3 ? 3 : 2}>{d.cards.slice(0, 4).map((card) => <StatCard key={card.link} label={card.label} value={card.value} to={card.link} />)}</StatGrid>}
        <div className="grid items-start gap-6 lg:grid-cols-2">
          {d.services && <AdminCard title="Serviços" flush><StatusList items={d.services} empty="Sem informações dos serviços." /></AdminCard>}
          {d.integrations && <AdminCard title="Integrações" flush><StatusList items={d.integrations} empty="Nenhuma integração disponível para o seu acesso." /></AdminCard>}
          <VersionCard version={d.version} maintenance={d.maintenance} />
        </div>
        {perms.canOperations && <SystemPanel />}
      </>
    );
  }

  const k = d.kpis;
  return (
    <>
      {header}
      {perms.canOperations && <ResourceCards />}
      <StatGrid>
        <StatCard label="Escritórios ativos" value={k.activeTenants.toLocaleString('pt-BR')} detail={`${k.trialTenants} em avaliação · ${k.trialExpiring7d} terminam em 7 dias`} to="/superadmin/accounts?status=ACTIVE" />
        <StatCard label="Receita mensal recorrente" tone="accent" value={money(k.mrr)} detail={variation(Number(k.mrr), k.mrrPrev === null ? null : Number(k.mrrPrev), true)} to="/superadmin/billing?tab=subscriptions" />
        <StatCard label="Inadimplência" tone={Number(k.overdueValue) > 0 ? 'danger' : 'default'} value={money(k.overdueValue)} detail={`${pct(k.delinquentPct)} dos escritórios`} to="/superadmin/billing?tab=dunning" />
        <StatCard label="Recebido no mês" tone="success" value={money(k.receivedMonth)} detail={variation(Number(k.receivedMonth), Number(k.receivedPrevMonth), true)} to="/superadmin/billing?status=CONFIRMED%2CRECEIVED%2CRECEIVED_IN_CASH" />
      </StatGrid>
      <div className="grid items-start gap-6 xl:grid-cols-3">
        <AdminCard title="O que precisa de atenção" flush className="xl:col-span-2">
          {d.pending.length === 0 ? <AdminEmpty title="Nenhuma pendência no momento" description="Quando algo exigir ação (pagamentos, conferências, tarefas ou e-mail), aparece aqui." /> : (
            <ul className="m-0 list-none divide-y divide-border p-0" aria-label="Pendências">
              {d.pending.map((p) => (
                <li key={p.kind} className="flex flex-wrap items-center gap-3 px-5 py-3">
                  <span className="min-w-0 flex-1 text-sm">{p.label}</span>
                  {p.count > 0 && <span className="rounded-full bg-muted px-2 py-0.5 text-xs tabular-nums">{p.count.toLocaleString('pt-BR')}</span>}
                  {p.action === 'retryFailedJobs' && perms.canOperations && perms.canWrite && <Button size="sm" variant="outline" loading={retry.isPending} onClick={() => retry.mutate()}>Reprocessar</Button>}
                  <Link to={p.link} className="text-sm text-primary-text">Resolver</Link>
                </li>
              ))}
            </ul>
          )}
        </AdminCard>
        <AdminCard title="Resumo comercial" flush>
          <KeyValues divided items={[
            ['Novos escritórios no mês', d.commercial.newThisMonth.toLocaleString('pt-BR')],
            ['Cancelamentos no mês', d.commercial.canceledThisMonth.toLocaleString('pt-BR')],
            ['Cancelamentos em 30 dias', pct(k.churn30dPct)],
            ...d.commercial.revenueByPlan.slice(0, 3).map((row): [string, string] => [`Recebido · ${row.plan}`, money(row.value)]),
          ]} />
        </AdminCard>
        <AdminCard title="Serviços" flush><StatusList items={d.services} empty="Sem informações dos serviços." /></AdminCard>
        <AdminCard title="Integrações" flush actions={<Link to="/superadmin/integrations" className="text-primary-text">Gerenciar</Link>}><StatusList items={d.integrations} empty="Nenhuma integração configurada." /></AdminCard>
        <VersionCard version={d.version} maintenance={d.maintenance} />
        <AdminCard title="Atividade recente" flush className="xl:col-span-3" actions={<Link to={activityPath()} className="text-primary-text">Ver todas</Link>}>
          {d.recentAudit.length === 0 ? <p className="m-0 px-5 py-4 text-sm text-muted-foreground">Nenhuma atividade administrativa registrada.</p> : (
            <ul className="m-0 list-none divide-y divide-border p-0">
              {d.recentAudit.slice(0, 5).map((a) => (
                <li key={a.id} className="flex flex-wrap items-baseline gap-x-2 px-5 py-2.5 text-sm">
                  <strong className="font-semibold">{a.actor?.name ?? 'Sistema'}</strong>
                  <span>{a.actionLabel ?? a.action}</span>
                  {a.tenant && <span className="text-muted-foreground">· {a.tenant.name}</span>}
                  <span className="ml-auto text-xs text-muted-foreground">{relative(a.createdAt)}</span>
                </li>
              ))}
            </ul>
          )}
        </AdminCard>
      </div>
      {perms.canOperations && <SystemPanel />}
    </>
  );
}
