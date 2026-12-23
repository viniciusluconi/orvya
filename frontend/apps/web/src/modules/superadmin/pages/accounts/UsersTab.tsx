import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  Avatar,
  Badge,
  BulkBar,
  Button,
  Chip,
  EmptyState,
  FilterButton,
  FilterChips,
  Pagination,
  SearchBox,
  Table,
  Toolbar,
  type Column,
  type FilterGroup,
  type MenuItem,
  COLUMN_WIDTH,
} from '@orvya/ui';
import { PLATFORM_ROLE_LABEL } from '@orvya/shared';
import { api } from '@/lib/api';
import { settleSelection } from '@/lib/bulkSelection';
import { date, relative, time } from '@/lib/format';
import { CsvButton, ErrorCard, useSaPerms, type AdminPage } from '../../ui';
import { accountsPath, officePath, userPath } from '../../paths';
import { FilterSectionLayout, useListParams } from '../../kit';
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
  if (!u.isActive) return <Badge tone="danger">Inativo</Badge>;
  if (u.lockedUntil && new Date(u.lockedUntil) > new Date())
    return <Badge tone="warning">Bloqueado até {time(u.lockedUntil)}</Badge>;
  return <Badge tone="success">Ativo</Badge>;
}

const FILTERS = ['q', 'status', 'role', 'tenantId', 'tenantName'] as const;
/** A situação fica no menu lateral, não nos filtros: "Limpar filtros" a mantém. */
const KEEP = ['status'] as const;

function statusQuery(status: string): Record<string, string> {
  if (status === 'neverLoggedIn') return { neverLoggedIn: '1' };
  return status ? { status } : {};
}

/** Usuários, separados por situação no menu lateral (com o total de cada uma), com filtros, busca e ações em lote. */
export function UsersTab({ stats }: { stats?: AccountsStats }) {
  const list = useListParams(FILTERS, { defaultSort: { key: 'createdAt', dir: 'desc' }, keep: KEEP });
  const perms = useSaPerms();
  const navigate = useNavigate();
  const [selected, setSelected] = useState<string[]>([]);
  /** Ação aberta e as pessoas dela: as selecionadas ou só a do botão direito. */
  const [bulk, setBulk] = useState<{ action: UserBulk; ids: string[] } | null>(null);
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
  const statusGroup: FilterGroup = {
    key: 'status',
    title: 'Situação',
    allLabel: 'Todas as situações',
    options: [
      { value: 'ACTIVE', label: 'Ativos', count: u?.active },
      { value: 'LOCKED', label: 'Bloqueados', count: u?.locked },
      { value: 'INACTIVE', label: 'Inativos', count: u?.inactive },
      { value: 'neverLoggedIn', label: 'Nunca acessaram', count: u?.neverLoggedIn },
    ],
  };
  const filterGroups: FilterGroup[] = [
    {
      key: 'role',
      title: 'Acesso ao painel',
      multiple: true,
      options: Object.entries(PLATFORM_ROLE_LABEL).map(([value, label]) => ({ value, label })),
    },
  ];
  const columns: Column<UserRow>[] = [
    {
      key: 'name',
      header: 'Usuário',
      sortKey: 'name',
      render: (row) => (
        <div className="flex items-center gap-3 lg:min-w-56">
          <Avatar name={row.name} decorative />
          <div className="min-w-0">
            <Link to={userPath(row.id)} className="font-medium text-foreground no-underline hover:underline">
              {row.name}
            </Link>
            <p className="m-0 truncate text-xs text-muted-foreground">{row.email}</p>
          </div>
        </div>
      ),
    },
    {
      key: 'tenants',
      width: COLUMN_WIDTH.person,
      header: 'Escritórios',
      render: (row) =>
        row.tenants.length === 0 ? (
          <span className="text-muted-foreground">—</span>
        ) : (
          <span className="flex max-w-xs flex-wrap items-center gap-1">
            {row.tenants.slice(0, 2).map((t) =>
              perms.canClients ? (
                <Link
                  key={t.id}
                  to={officePath(t.id)}
                  className="text-sm text-primary-text no-underline hover:underline"
                >
                  {t.name}
                </Link>
              ) : (
                <span key={t.id}>{t.name}</span>
              ),
            )}
            {row.tenants.length > 2 && (
              <span className="text-xs text-muted-foreground">+{row.tenants.length - 2}</span>
            )}
          </span>
        ),
    },
    {
      key: 'role',
      header: 'Acesso ao painel',
      width: COLUMN_WIDTH.short,
      hideBelow: 'lg',
      render: (row) =>
        row.platformRole === 'NONE' ? (
          <span className="text-muted-foreground">—</span>
        ) : (
          <Badge tone="info">{PLATFORM_ROLE_LABEL[row.platformRole] ?? row.platformRole}</Badge>
        ),
    },
    {
      key: 'status',
      header: 'Situação',
      width: COLUMN_WIDTH.status,
      render: (row) => <UserStatusBadge u={row} />,
    },
    {
      key: 'lastLoginAt',
      header: 'Último acesso',
      width: COLUMN_WIDTH.dateTime,
      sortKey: 'lastLoginAt',
      render: (row) => (
        <span className="whitespace-nowrap text-muted-foreground">
          {row.lastLoginAt ? relative(row.lastLoginAt) : 'Nunca'}
        </span>
      ),
    },
    {
      key: 'createdAt',
      header: 'Criado em',
      width: COLUMN_WIDTH.date,
      sortKey: 'createdAt',
      hideBelow: 'xl',
      render: (row) => <span className="whitespace-nowrap">{date(row.createdAt)}</span>,
    },
  ];
  const menu = (row: UserRow): MenuItem[] => [
    { label: 'Abrir perfil', onClick: () => navigate(userPath(row.id)) },
    { label: 'Ver sessões', onClick: () => navigate(userPath(row.id, 'sessions')) },
    { label: 'Ver atividades', onClick: () => navigate(userPath(row.id, 'audit')) },
  ];
  /** Botão direito: as ações em lote que cabem na pessoa clicada, só nela. */
  const contextMenu = (row: UserRow): MenuItem[] => [
    {
      label: 'Desbloquear',
      hidden: !row.lockedUntil || new Date(row.lockedUntil) <= new Date(),
      onClick: () => setBulk({ action: 'unlock', ids: [row.id] }),
    },
    {
      label: 'Enviar redefinição de senha',
      hidden: !row.isActive,
      onClick: () => setBulk({ action: 'password-reset', ids: [row.id] }),
    },
    { label: 'Encerrar sessões', onClick: () => setBulk({ action: 'revoke-sessions', ids: [row.id] }) },
  ];
  return (
    <>
      <FilterSectionLayout
        group={statusGroup}
        value={status}
        onChange={(next) => {
          setSelected([]);
          list.setFilter({ status: next });
        }}
      >
        <Toolbar>
          <FilterButton
            title="Filtros dos usuários"
            groups={filterGroups}
            value={list.filters}
            onApply={(next) => {
              setSelected([]);
              list.setFilter(next);
            }}
          />
          <SearchBox
            autoComplete="off"
            inputLabel="Nome ou e-mail"
            placeholder="Nome ou e-mail"
            value={list.filters.q}
            minLength={2}
            onCommit={(value) => {
              setSelected([]);
              list.setFilter({ q: value });
            }}
          />
          {list.hasFilters && (
            <Button
              variant="link"
              size="sm"
              onClick={() => {
                setSelected([]);
                list.clear();
              }}
            >
              Limpar filtros
            </Button>
          )}
          <div className="ml-auto">
            <CsvButton path="/superadmin/users/export.csv" query={query} name="usuarios" />
          </div>
        </Toolbar>
        <FilterChips
          className="-mt-2 mb-4"
          groups={filterGroups}
          value={list.filters}
          onRemove={(key) => {
            setSelected([]);
            list.setFilter({ [key]: null });
          }}
        >
          {list.filters.tenantId && (
            <Chip
              filter
              onRemove={() => list.setFilter({ tenantId: null, tenantName: null })}
            >{`Escritório: ${tenantName || 'selecionado'}`}</Chip>
          )}
        </FilterChips>
        <BulkBar count={selected.length} onClear={() => setSelected([])}>
          <Button
            size="sm"
            variant="outline"
            onClick={() => setBulk({ action: 'revoke-sessions', ids: selected })}
          >
            Encerrar sessões
          </Button>
          <Button size="sm" variant="outline" onClick={() => setBulk({ action: 'unlock', ids: selected })}>
            Desbloquear
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => setBulk({ action: 'password-reset', ids: selected })}
          >
            Enviar redefinição de senha
          </Button>
        </BulkBar>
        <Table
          caption="Usuários"
          columns={columns}
          rows={q.data?.data ?? []}
          rowKey={(row) => row.id}
          loading={!q.data && !q.isError}
          refreshing={q.isPlaceholderData}
          error={q.isError && !q.data ? <ErrorCard error={q.error} onRetry={q.refetch} /> : undefined}
          sort={list.sort}
          onSort={list.setSort}
          selectable={perms.canWrite}
          selected={selected}
          onSelectedChange={setSelected}
          contextMenu={perms.canWrite ? contextMenu : undefined}
          getRowLabel={(row) => row.name}
          rowMenu={menu}
          rowMenuLabel={(row) => `Ações para ${row.name}`}
          // A situação do menu lateral não é filtro: sem busca nem filtros, o vazio diz só que não há usuário nela.
          empty={
            list.hasFilters ? (
              <EmptyState compact filtered title="Nenhum usuário encontrado" />
            ) : status ? (
              <EmptyState compact illustration="team" title="Nenhum usuário nesta situação" />
            ) : (
              <EmptyState
                compact
                illustration="team"
                title="Nenhum usuário cadastrado"
                action={<Link to={accountsPath('offices')}>Ver escritórios</Link>}
              />
            )
          }
        />
        {q.data && (
          <Pagination
            page={q.data.page}
            pageSize={q.data.pageSize}
            total={q.data.total}
            onPage={list.setPage}
            onPageSize={list.setPageSize}
          />
        )}
      </FilterSectionLayout>
      {bulk && (
        <UserBulkModal
          action={bulk.action}
          ids={bulk.ids}
          onClose={() => setBulk(null)}
          onDone={() => setSelected(settleSelection(bulk.ids, []))}
        />
      )}
    </>
  );
}
