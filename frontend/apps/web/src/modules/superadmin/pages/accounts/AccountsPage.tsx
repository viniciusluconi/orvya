import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Icon, PageHeader, Tabs } from '@orvya/ui';
import { AddButton } from '@/components/AddButton';
import { api } from '@/lib/api';
import { useSaPerms } from '../../ui';
import { useUrlTab } from '../../kit';
import { OfficesTab } from './OfficesTab';
import { UsersTab } from './UsersTab';
import { OfficeCreateDrawer } from './OfficeCreateDrawer';

export interface AccountsStats {
  offices: {
    total: number;
    active: number;
    trial: number;
    trialExpiring7d: number;
    pendingPayment: number;
    delinquent: number;
    suspended: number;
    canceled: number;
    deleted: number;
    new30d: number;
  };
  users: {
    total: number;
    active: number;
    locked: number;
    inactive: number;
    neverLoggedIn: number;
    active7d: number;
  };
}

const TABS = ['offices', 'users'] as const;
type Tab = (typeof TABS)[number];

/** Contas e usuários: escritórios e pessoas numa só área, com a situação no menu lateral (com a contagem de cada uma), filtros e ações em lote. */
export default function AccountsPage() {
  const perms = useSaPerms();
  const [tab, setTab] = useUrlTab<Tab>(TABS, 'offices', [
    'q',
    'status',
    'plan',
    'cycle',
    'role',
    'tenantId',
    'tenantName',
    'sort',
    'pageSize',
  ]);
  const [params, setParams] = useSearchParams();
  const creating = params.get('new') === 'office';
  const setCreating = (open: boolean) =>
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        if (open) next.set('new', 'office');
        else next.delete('new');
        return next;
      },
      { replace: true },
    );
  const stats = useQuery({
    queryKey: ['sa', 'accounts', 'stats'],
    queryFn: ({ signal }) => api.get<AccountsStats>('/superadmin/accounts/stats', undefined, { signal }),
    staleTime: 30_000,
  });
  const o = stats.data?.offices;
  const u = stats.data?.users;
  return (
    <>
      <PageHeader
        title="Contas e usuários"
        actions={
          tab === 'offices' && perms.canWrite ? (
            <AddButton label="Adicionar escritório" onClick={() => setCreating(true)} />
          ) : undefined
        }
      />
      <Tabs<Tab>
        ariaLabel="Contas e usuários"
        className="mb-5"
        value={tab}
        onChange={setTab}
        items={[
          {
            key: 'offices',
            label: 'Escritórios',
            icon: <Icon name="building" />,
            count: o ? o.total : undefined,
          },
          { key: 'users', label: 'Usuários', icon: <Icon name="users" />, count: u?.total },
        ]}
      />
      {tab === 'offices' ? (
        <OfficesTab stats={stats.data} onCreate={() => setCreating(true)} />
      ) : (
        <UsersTab stats={stats.data} />
      )}
      <OfficeCreateDrawer open={creating} onClose={() => setCreating(false)} />
    </>
  );
}
