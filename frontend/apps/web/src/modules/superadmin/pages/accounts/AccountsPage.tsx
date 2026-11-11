import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@orvya/ui';
import { Building2Icon, PlusIcon, UsersIcon } from '@orvya/ui/icons';
import { api } from '@/lib/api';
import { useSaPerms } from '../../ui';
import { accountsPath } from '../../paths';
import { AdminPageHeader, PageTabs, StatCard, StatGrid, useUrlTab } from '../../kit';
import { OfficesTab } from './OfficesTab';
import { UsersTab } from './UsersTab';
import { OfficeCreateDrawer } from './OfficeCreateDrawer';

export interface AccountsStats {
  offices: { total: number; active: number; trial: number; trialExpiring7d: number; pendingPayment: number; delinquent: number; suspended: number; canceled: number; deleted: number; new30d: number };
  users: { total: number; active: number; locked: number; inactive: number; neverLoggedIn: number; active7d: number };
}

const TABS = ['offices', 'users'] as const;
type Tab = (typeof TABS)[number];
const pct = (part: number, whole: number) => (whole ? Math.round((part / whole) * 100) : 0);

/** Contas e usuários: escritórios e pessoas numa só área, com indicadores, filtros e ações em lote. */
export default function AccountsPage() {
  const perms = useSaPerms();
  const [tab, setTab] = useUrlTab<Tab>(TABS, 'offices', ['q', 'status', 'plan', 'cycle', 'role', 'tenantId', 'tenantName', 'sort', 'pageSize']);
  const [params, setParams] = useSearchParams();
  const creating = params.get('new') === 'office';
  const setCreating = (open: boolean) => setParams((previous) => {
    const next = new URLSearchParams(previous);
    if (open) next.set('new', 'office'); else next.delete('new');
    return next;
  }, { replace: true });
  const stats = useQuery({ queryKey: ['sa', 'accounts', 'stats'], queryFn: ({ signal }) => api.get<AccountsStats>('/superadmin/accounts/stats', undefined, { signal }), staleTime: 30_000 });
  const o = stats.data?.offices;
  const u = stats.data?.users;
  const loading = stats.isLoading;
  return (
    <>
      <AdminPageHeader
        title="Contas e usuários"
        actions={tab === 'offices' && perms.canWrite ? <Button icon={<PlusIcon />} onClick={() => setCreating(true)}>Novo escritório</Button> : undefined}
      />
      <StatGrid>
        <StatCard label="Escritórios ativos" loading={loading} value={o?.active ?? '—'} detail={o ? `${o.suspended} suspenso(s) · ${o.new30d} novo(s) em 30 dias` : undefined} to={accountsPath('offices', { status: 'ACTIVE' })} />
        <StatCard label="Em avaliação" loading={loading} value={o?.trial ?? '—'} tone={o?.trialExpiring7d ? 'warning' : 'default'} detail={o ? `${o.trialExpiring7d} termina(m) em 7 dias` : undefined} to={accountsPath('offices', { status: 'trialExpiring' })} />
        <StatCard label="Usuários" loading={loading} value={u?.total ?? '—'} detail={u ? `${u.locked} bloqueado(s) · ${u.neverLoggedIn} nunca acessaram` : undefined} to={accountsPath('users')} />
        <StatCard label="Ativos em 7 dias" loading={loading} value={u?.active7d ?? '—'} tone="accent" detail={u ? `${pct(u.active7d, u.total)}% da base de usuários` : undefined} to={accountsPath('users', { sort: 'lastLoginAt:desc' })} />
      </StatGrid>
      <PageTabs<Tab>
        label="Contas e usuários"
        value={tab}
        onChange={setTab}
        tabs={[
          { key: 'offices', label: 'Escritórios', icon: <Building2Icon />, count: o ? o.total : undefined },
          { key: 'users', label: 'Usuários', icon: <UsersIcon />, count: u?.total },
        ]}
      />
      {tab === 'offices' ? <OfficesTab stats={stats.data} onCreate={() => setCreating(true)} /> : <UsersTab stats={stats.data} />}
      <OfficeCreateDrawer open={creating} onClose={() => setCreating(false)} />
    </>
  );
}
