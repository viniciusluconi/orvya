import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Badge,
  Button,
  Card,
  Icon,
  Kpi,
  KpiRow,
  Skeleton,
  StatusDot,
  Tabs,
  type IconName,
  type StatusTone,
} from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { ChevronRight } from '@orvya/ui/icons';
import { api } from '@/lib/api';
import { useMe } from '@/lib/auth';
import { visibleNav } from '@/layouts/superAdminNav';
import { accountsPath } from '../paths';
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

const STATUS_TONE: Record<ServiceStatus['status'], StatusTone> = {
  ok: 'success',
  warning: 'warning',
  error: 'danger',
  off: 'off',
};
const STATUS_LABEL: Record<ServiceStatus['status'], string> = {
  ok: 'Funcionando',
  warning: 'Atenção',
  error: 'Com falha',
  off: 'Desligado',
};

function StatusList({ items }: { items: ServiceStatus[] }) {
  if (!items.length)
    return <p className="m-0 px-5 py-4 text-sm text-muted-foreground">Sem informações dos serviços.</p>;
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
            {item.link ? (
              <Link
                to={item.link}
                className="flex items-center gap-3 px-5 py-2.5 text-foreground no-underline hover:bg-muted"
              >
                {body}
              </Link>
            ) : (
              <div className="flex items-center gap-3 px-5 py-2.5">{body}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

const TABS = ['overview', 'versions'] as const;
type Tab = (typeof TABS)[number];

/** Atalhos da coluna lateral, com o quadro do ícone em tons diferentes (como os do console do Chatwoot). */
const SHORTCUTS: { to: string; icon: IconName; tone: string }[] = [
  { to: '/superadmin/settings', icon: 'cog', tone: 'bg-(--sa-tone-blue-bg) text-(--sa-tone-blue-fg)' },
  { to: '/superadmin/integrations', icon: 'plug', tone: 'bg-(--sa-tone-teal-bg) text-(--sa-tone-teal-fg)' },
  { to: '/superadmin/activity', icon: 'history', tone: 'bg-(--sa-tone-amber-bg) text-(--sa-tone-amber-fg)' },
  { to: '/superadmin/billing', icon: 'receipt', tone: 'bg-(--sa-tone-ruby-bg) text-(--sa-tone-ruby-fg)' },
  { to: '/superadmin/accounts', icon: 'building', tone: 'bg-(--sa-tone-slate-bg) text-(--sa-tone-slate-fg)' },
];

/** Coluna lateral do Painel: a instalação (versão e situação geral) e os atalhos para as áreas mais usadas. */
function DashboardAside({ problems, loaded }: { problems: number; loaded: boolean }) {
  const me = useMe();
  const available = visibleNav(me.user, '', me.features);
  const shortcuts = SHORTCUTS.flatMap((shortcut) => {
    const item = available.find((entry) => entry.to === shortcut.to);
    return item ? [{ ...shortcut, label: item.label }] : [];
  });
  return (
    <aside className="grid content-start gap-6 sm:grid-cols-2 xl:grid-cols-1">
      <Card title="Instalação" compact>
        <dl className="m-0 space-y-2 text-sm">
          <div className="flex items-center justify-between gap-3">
            <dt className="text-muted-foreground">Versão</dt>
            <dd className="m-0 tabular-nums">{me.appVersion ?? '—'}</dd>
          </div>
          <div className="flex items-center justify-between gap-3">
            <dt className="text-muted-foreground">Situação</dt>
            <dd className="m-0">
              {!loaded ? (
                <Skeleton width={96} height={18} />
              ) : problems > 0 ? (
                <Badge tone="warning">
                  {problems === 1 ? '1 item pede atenção' : `${problems} itens pedem atenção`}
                </Badge>
              ) : (
                <Badge tone="success">Tudo funcionando</Badge>
              )}
            </dd>
          </div>
        </dl>
      </Card>
      {shortcuts.length > 0 && (
        <Card title="Atalhos" compact flush>
          <ul className="m-0 list-none px-2 py-0">
            {shortcuts.map((shortcut) => (
              <li key={shortcut.to}>
                <Link
                  to={shortcut.to}
                  className="flex min-h-11 items-center gap-2.5 rounded-lg px-2.5 text-sm text-muted-foreground no-underline transition-colors hover:bg-(--sa-alpha-2) hover:text-foreground"
                >
                  <span
                    aria-hidden
                    className={cn(
                      'grid size-7 shrink-0 place-items-center rounded-md [&_:is(svg,[data-symbol])]:size-4',
                      shortcut.tone,
                    )}
                  >
                    <Icon name={shortcut.icon} />
                  </span>
                  {shortcut.label}
                  <ChevronRight size="xs" aria-hidden className="ml-auto text-(--sa-faint)" />
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </aside>
  );
}

/**
 * Painel no método do console do Chatwoot (03/12/2026): cabeçalho num cartão com a faixa quadriculada azul à direita e
 * as ações; abaixo, em abas, a Visão geral (uso do servidor ao vivo em faixa única, serviços, integrações que pedem
 * atenção e últimos erros, com a coluna lateral de instalação e atalhos) e as Versões (versão em execução, troca de
 * versão e histórico), só para a área Operação. O antigo `?tab=server` cai na Visão geral.
 */
export default function DashboardPage() {
  const perms = useSaPerms();
  const [requested, setTab] = useUrlTab<Tab>(TABS, 'overview');
  const tab: Tab = perms.canOperations ? requested : 'overview';
  const q = useQuery({
    queryKey: ['sa', 'dashboard'],
    queryFn: ({ signal }) =>
      api.get<FullDashboard | ScopedDashboard>('/superadmin/dashboard', undefined, { signal }),
    refetchInterval: 60_000,
  });
  const d = q.data;
  const attention = d?.integrations?.filter((i) => i.status === 'warning' || i.status === 'error') ?? [];
  const problems =
    (d?.services ?? []).filter((s) => s.status === 'warning' || s.status === 'error').length +
    attention.length;
  const integrationsCard =
    attention.length > 0 ? (
      <Card title="Integrações que pedem atenção" flush>
        <StatusList items={attention} />
      </Card>
    ) : (
      d?.integrations && (
        <Card title="Integrações que pedem atenção" flush>
          <p className="m-0 px-5 py-4 text-sm text-muted-foreground">
            Nenhuma integração pede atenção no momento.
          </p>
        </Card>
      )
    );
  return (
    <>
      <header data-slot="page-header" className="mb-5">
        <div className="relative overflow-hidden rounded-xl border border-border bg-card">
          <div
            aria-hidden
            className="sa-pixel-band h-12 lg:absolute lg:inset-y-0 lg:right-0 lg:h-auto lg:w-2/3 lg:[mask-image:linear-gradient(to_right,transparent,black_70%)]"
          />
          <div className="relative flex flex-wrap items-end justify-between gap-x-6 gap-y-4 p-5 sm:p-6">
            <div className="min-w-0">
              <h1 className="m-0 text-foreground">Painel</h1>
              <p className="m-0 mt-1 max-w-2xl text-sm text-muted-foreground">
                Situação dos serviços, das integrações e do servidor da plataforma.
              </p>
            </div>
            {perms.canClients && (
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="outline" asChild>
                  <Link to={accountsPath('users')}>
                    <Icon name="users" />
                    Usuários
                  </Link>
                </Button>
                {perms.canWrite ? (
                  <Button asChild>
                    <Link to={accountsPath('offices', { new: 'office' })}>
                      <Icon name="plus" />
                      Novo escritório
                    </Link>
                  </Button>
                ) : (
                  <Button asChild>
                    <Link to={accountsPath('offices')}>
                      <Icon name="building" />
                      Escritórios
                    </Link>
                  </Button>
                )}
              </div>
            )}
          </div>
        </div>
      </header>
      {perms.canOperations && (
        <Tabs<Tab>
          ariaLabel="Seções do painel"
          className="mb-5"
          value={tab}
          onChange={setTab}
          items={[
            {
              key: 'overview',
              label: 'Visão geral',
              icon: <Icon name="th-large" />,
              count: problems || undefined,
            },
            { key: 'versions', label: 'Versões', icon: <Icon name="code-merge" /> },
          ]}
        />
      )}
      {tab === 'overview' && (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_19rem]">
          <div className="flex min-w-0 flex-col gap-6">
            {perms.canOperations && <ResourceCards />}
            {q.isError ? (
              <ErrorCard error={q.error} onRetry={q.refetch} />
            ) : !d ? (
              <Skeleton height={220} />
            ) : (
              <>
                {d.scoped && d.cards.length > 0 && (
                  <KpiRow label="Indicadores">
                    {d.cards.slice(0, 4).map((card) => (
                      <Kpi key={card.link} label={card.label} value={card.value} to={card.link} />
                    ))}
                  </KpiRow>
                )}
                {!d.services && !d.integrations && !perms.canOperations ? (
                  <p className="m-0 text-sm text-muted-foreground">
                    Nenhuma integração pede atenção no momento.
                  </p>
                ) : (
                  <div className="grid items-start gap-6 lg:grid-cols-2">
                    {d.services && (
                      <Card title="Serviços" flush>
                        <StatusList items={d.services} />
                      </Card>
                    )}
                    {integrationsCard}
                  </div>
                )}
                {perms.canOperations && <SystemPanel />}
              </>
            )}
          </div>
          <DashboardAside problems={problems} loaded={!!d} />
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
