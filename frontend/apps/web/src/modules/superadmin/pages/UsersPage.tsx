import { ExpandableSearch } from '@orvya/ui';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Icon, Button, Checkbox, IconButton, PageHeader, Select, Toolbar, useToast, type Column, COLUMN_WIDTH } from '@orvya/ui';
import { PLATFORM_ROLE_LABEL } from '@orvya/shared';
import { api } from '@/lib/api';
import { date, dateTime, time } from '@/lib/format';
import { AdminTable, apiQuery, CsvButton, sortState, StatusBadge, useQueryFilters, type AdminPage } from '../ui';

interface UserRow {
  id: string;
  name: string;
  email: string;
  platformRole: string;
  isActive: boolean;
  lockedUntil: string | null;
  lastLoginAt: string | null;
  createdAt: string;
  tenants: { id: string; name: string }[];
}

export function UserStatus({ u }: { u: Pick<UserRow, 'isActive' | 'lockedUntil'> }) {
  if (!u.isActive) return <StatusBadge status="INACTIVE" kind="generic" />;
  if (u.lockedUntil && new Date(u.lockedUntil) > new Date()) return <StatusBadge status="PAST_DUE" label={`Bloqueado até ${time(u.lockedUntil)}`} />;
  return <StatusBadge status="ACTIVE" kind="generic" label="Ativo" />;
}

const DEFAULTS = { q: '', status: '', role: '', neverLoggedIn: '' };

export default function UsersPage() {
  const f = useQueryFilters(DEFAULTS);
  const navigate = useNavigate();
  const toast = useToast();
  const [search, setSearch] = useState(f.values.q);
  useEffect(() => setSearch(f.values.q), [f.values.q]);
  const query = useMemo(() => apiQuery({ ...f.values }), [f.values]);
  const q = useQuery({ queryKey: ['sa', 'users', query], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<AdminPage<UserRow>>('/superadmin/users', query, { signal }), placeholderData: keepPreviousData });
  const sort = sortState(f.values.sort) ?? { key: 'createdAt', dir: 'desc' as const };
  const cols: Column<UserRow>[] = [
    { key: 'name', header: 'Nome', sortable: true, render: (u) => <Link to={`/superadmin/users/${u.id}`} onClick={(e) => e.stopPropagation()}>{u.name}</Link> },
    { key: 'email', header: 'E-mail', sortable: true, render: (u) => u.email },
    {
      key: 'tenants',
      header: 'Escritórios', width: COLUMN_WIDTH.number,
      render: (u) =>
        u.tenants.length === 0 ? (
          '—'
        ) : (
          <span className="row gap-2">
            {u.tenants.slice(0, 2).map((t) => (
              <StatusBadge key={t.id} status="CANCELED" label={t.name} />
            ))}
            {u.tenants.length > 2 && <span className="muted">+{u.tenants.length - 2}</span>}
          </span>
        ),
    },
    { key: 'role', header: 'Acesso ao painel', width: COLUMN_WIDTH.short, render: (u) => PLATFORM_ROLE_LABEL[u.platformRole] ?? u.platformRole },
    { key: 'status', header: 'Status', width: COLUMN_WIDTH.status, render: (u) => <UserStatus u={u} /> },
    { key: 'lastLoginAt', header: 'Último login', width: COLUMN_WIDTH.dateTime, sortable: true, render: (u) => (u.lastLoginAt ? dateTime(u.lastLoginAt) : 'Nunca') },
    { key: 'createdAt', header: 'Criado em', sortable: true, render: (u) => date(u.createdAt) },
  ];
  return (
    <>
      <PageHeader title="Usuários" subtitle="Todas as pessoas com conta na plataforma, em qualquer escritório." actions={<CsvButton path="/superadmin/users/export.csv" query={query} name="usuarios" />} />
      <Toolbar>
        <Select aria-label="Status" value={f.values.status} onChange={(e) => f.set({ status: e.target.value })} placeholder="Todos os status" options={[{ value: 'ACTIVE', label: 'Ativo' }, { value: 'INACTIVE', label: 'Inativo' }, { value: 'LOCKED', label: 'Bloqueado' }]} className="w-44" />
        <Select aria-label="Acesso ao painel" value={f.values.role} onChange={(e) => f.set({ role: e.target.value })} placeholder="Todos os acessos" options={[{ value: 'NONE', label: 'Sem acesso ao painel' }, { value: 'SUPPORT', label: 'Suporte' }, { value: 'SUPER_ADMIN', label: 'Super Admin' }]} className="w-52" />
        <Checkbox label="Nunca fizeram login" checked={f.values.neverLoggedIn === '1'} onCheckedChange={(checked) => f.set({ neverLoggedIn: (checked === true) ? '1' : null })} />
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const term = search.trim();
            if (term.length === 1) toast.info('Digite ao menos 2 caracteres para buscar.');
            f.set({ q: term.length >= 2 ? term : null });
          }}
          className="max-w-full shrink-0"
        >
          <ExpandableSearch inputLabel="Buscar usuário" value={search} onChange={(value) => setSearch(value)} onClear={() => { setSearch(''); f.set({ q: null }); }} />
        </form>
        {f.hasFilters && (
          <Button variant="link" onClick={() => { setSearch(''); f.clear(); }}>
            Limpar filtros
          </Button>
        )}
      </Toolbar>
      <AdminTable
        caption="Usuários"
        query={q}
        columns={cols}
        rowKey={(u) => u.id}
        onRowClick={(u) => navigate(`/superadmin/users/${u.id}`)}
        filters={f}
        sort={sort}
        onSort={(s) => f.set({ sort: `${s.key}:${s.dir}` }, false)}
        emptyText="Nenhum usuário cadastrado."
        actions={(u) => (
          <IconButton label="Abrir" onClick={() => navigate(`/superadmin/users/${u.id}`)}>
            <Icon name="open_in_new" size={16} />
          </IconButton>
        )}
      />
    </>
  );
}
