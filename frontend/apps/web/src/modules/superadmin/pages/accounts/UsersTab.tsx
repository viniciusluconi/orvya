import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Badge, Button, type MenuItem } from '@orvya/ui';
import { PLATFORM_ROLE_LABEL } from '@orvya/shared';
import { api } from '@/lib/api';
import { date, relative, time } from '@/lib/format';
import { CsvButton, useSaPerms, type AdminPage } from '../../ui';
import { accountsPath, officePath, userPath } from '../../paths';
import { BulkBar, ClearFilters, DataTable, FilterBar, FilterMenu, FilterPill, InitialsAvatar, SearchInput, TablePagination, ToneBadge, useListParams, type DataColumn } from '../../kit';
import { UserBulkModal, type UserBulk } from './bulk';
import type { AccountsStats } from './AccountsPage';

export interface UserRow {
  id: string;
  name: string;
  email: string;
  platformRole: string;
  isActive: boolean;
  lockedUntil: string | null;
  lastLoginAt: string | null;
  createdAt: string;
  tenants: { id: string; name: string; status?: string }[];
}

/** Situação da pessoa: inativa, bloqueada por tentativas de login ou ativa. */
export function UserStatusBadge({ u }: { u: Pick<UserRow, 'isActive' | 'lockedUntil'> }) {
  if (!u.isActive) return <ToneBadge tone="danger">Inativo</ToneBadge>;
  if (u.lockedUntil && new Date(u.lockedUntil) > new Date()) return <ToneBadge tone="warning">Bloqueado até {time(u.lockedUntil)}</ToneBadge>;
  return <ToneBadge tone="success">Ativo</ToneBadge>;
}

const FILTERS = ['q', 'status', 'role', 'tenantId', 'tenantName'] as const;

function statusQuery(status: string): Record<string, string> {
  if (status === 'neverLoggedIn') return { neverLoggedIn: '1' };
  return status ? { status } : {};
}

export function UsersTab({ stats }: { stats?: AccountsStats }) {
  const list = useListParams(FILTERS, { defaultSort: { key: 'createdAt', dir: 'desc' } });
  const perms = useSaPerms();
  const navigate = useNavigate();
  const [selected, setSelected] = useState<string[]>([]);
  const [bulk, setBulk] = useState<UserBulk | null>(null);
  const { status, tenantName } = list.filters;
  const query = useMemo(() => {
    const { status: _status, tenantName: _name, ...rest } = list.apiQuery;
    return { ...rest, ...statusQuery(status) };
  }, [list.apiQuery, status]);
  const q = useQuery({
    queryKey: ['sa', 'users', query],
    queryFn: ({ signal }) => api.get<AdminPage<UserRow>>('/superadmin/users', query, { signal }),
    placeholderData: keepPreviousData,
  });
  const u = stats?.users;
  const columns: DataColumn<UserRow>[] = [
    {
      key: 'name', header: 'Usuário', sortKey: 'name',
      render: (row) => (
        <div className="flex min-w-56 items-center gap-3">
          <InitialsAvatar name={row.name} />
          <div className="min-w-0">
            <Link to={userPath(row.id)} className="font-semibold text-foreground no-underline hover:underline">{row.name}</Link>
            <p className="m-0 truncate text-xs text-muted-foreground">{row.email}</p>
          </div>
        </div>
      ),
    },
    {
      key: 'tenants', header: 'Escritórios',
      render: (row) => row.tenants.length === 0 ? <span className="text-muted-foreground">—</span> : (
        <span className="flex max-w-xs flex-wrap items-center gap-1">
          {row.tenants.slice(0, 2).map((t) => perms.canClients
            ? <Link key={t.id} to={officePath(t.id)} className="text-sm text-primary-text no-underline hover:underline">{t.name}</Link>
            : <span key={t.id}>{t.name}</span>)}
          {row.tenants.length > 2 && <span className="text-xs text-muted-foreground">+{row.tenants.length - 2}</span>}
        </span>
      ),
    },
    { key: 'role', header: 'Acesso ao painel', hideBelow: 'lg', render: (row) => row.platformRole === 'NONE' ? <span className="text-muted-foreground">—</span> : <Badge tone="info">{PLATFORM_ROLE_LABEL[row.platformRole] ?? row.platformRole}</Badge> },
    { key: 'status', header: 'Situação', render: (row) => <UserStatusBadge u={row} /> },
    { key: 'lastLoginAt', header: 'Último acesso', sortKey: 'lastLoginAt', render: (row) => <span className="whitespace-nowrap text-muted-foreground">{row.lastLoginAt ? relative(row.lastLoginAt) : 'Nunca'}</span> },
    { key: 'createdAt', header: 'Criado em', sortKey: 'createdAt', hideBelow: 'xl', render: (row) => <span className="whitespace-nowrap">{date(row.createdAt)}</span> },
  ];
  const menu = (row: UserRow): MenuItem[] => [
    { label: 'Abrir perfil', onClick: () => navigate(userPath(row.id)) },
    { label: 'Ver sessões', onClick: () => navigate(userPath(row.id, 'sessions')) },
    { label: 'Ver atividades', onClick: () => navigate(userPath(row.id, 'audit')) },
  ];
  return (
    <>
      <FilterBar>
        <SearchInput value={list.filters.q} placeholder="Nome ou e-mail" onChange={(value) => { setSelected([]); list.setFilter({ q: value }); }} />
        <FilterMenu
          label="Situação"
          value={status}
          placeholder="Todas as situações"
          allLabel="Todas as situações"
          options={[
            { value: 'ACTIVE', label: 'Ativos', count: u?.active },
            { value: 'LOCKED', label: 'Bloqueados', count: u?.locked },
            { value: 'INACTIVE', label: 'Inativos', count: u?.inactive },
            { value: 'neverLoggedIn', label: 'Nunca acessaram', count: u?.neverLoggedIn },
          ]}
          onChange={(value) => { setSelected([]); list.setFilter({ status: value }); }}
        />
        <FilterMenu label="Acesso ao painel" multiple value={list.filters.role} options={Object.entries(PLATFORM_ROLE_LABEL).map(([value, label]) => ({ value, label }))} onChange={(value) => list.setFilter({ role: value })} />
        {list.filters.tenantId && <FilterPill label="Escritório" value={tenantName || 'selecionado'} onRemove={() => list.setFilter({ tenantId: null, tenantName: null })} />}
        <ClearFilters visible={list.hasFilters} onClear={() => { setSelected([]); list.clear(); }} />
        <div className="ml-auto"><CsvButton path="/superadmin/users/export.csv" query={query} name="usuarios" /></div>
      </FilterBar>
      <BulkBar count={selected.length} onClear={() => setSelected([])}>
        <Button size="sm" variant="outline" onClick={() => setBulk('revoke-sessions')}>Encerrar sessões</Button>
        <Button size="sm" variant="outline" onClick={() => setBulk('unlock')}>Desbloquear</Button>
        <Button size="sm" variant="outline" onClick={() => setBulk('password-reset')}>Enviar redefinição de senha</Button>
      </BulkBar>
      <DataTable
        caption="Usuários"
        columns={columns}
        rows={q.data?.data}
        rowKey={(row) => row.id}
        loading={q.isLoading}
        refreshing={q.isPlaceholderData}
        error={q.error}
        onRetry={q.refetch}
        sort={list.sort}
        onSort={list.setSort}
        selection={perms.canWrite ? { selected, onChange: setSelected, rowLabel: (row) => row.name } : undefined}
        rowMenu={menu}
        rowMenuLabel={(row) => `Ações para ${row.name}`}
        empty={list.hasFilters
          ? { title: 'Nenhum usuário encontrado', description: 'Ajuste a busca ou os filtros.' }
          : { title: 'Nenhum usuário cadastrado', description: 'As pessoas aparecem aqui quando são convidadas para um escritório.', action: <Link to={accountsPath('offices')}>Ver escritórios</Link> }}
      />
      {q.data && <TablePagination page={q.data.page} pageSize={q.data.pageSize} total={q.data.total} onPage={list.setPage} onPageSize={list.setPageSize} />}
      {bulk && <UserBulkModal action={bulk} ids={selected} onClose={() => setBulk(null)} onDone={() => setSelected([])} />}
    </>
  );
}
