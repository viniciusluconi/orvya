import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  Badge,
  BulkBar,
  Button,
  EmptyState,
  EntityIcon,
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
  useToast,
} from '@orvya/ui';
import { Building2Icon } from '@orvya/ui/icons';
import { AddButton } from '@/components/AddButton';
import { api } from '@/lib/api';
import { settleSelection } from '@/lib/bulkSelection';
import { bytes, date, money } from '@/lib/format';
import { CsvButton, ErrorCard, useSaPerms, type AdminPage } from '../../ui';
import { ImpersonateModal } from '../../components/shared';
import { TenantStatusBadge, trialActionLabel, trialState, usePlanOptions } from '../../components/tenant';
import { getTenantActions } from '../../components/tenantActions';
import { CYCLE_OPTIONS, cycleLabel } from '../../format';
import { officePath } from '../../paths';
import { FilterSectionLayout, useListParams } from '../../kit';
import { OfficeBulkModal, type OfficeBulk } from './bulk';
import type { AccountsStats } from './AccountsPage';

export interface OfficeRow {
  id: string;
  name: string;
  slug: string;
  document: string | null;
  owner: { id: string; name: string; email: string } | null;
  plan: { code: string; name: string; cycle: string; isComplimentary: boolean } | null;
  status: string;
  suspendedReason: string | null;
  subscriptionStatus: string | null;
  trialEndsAt: string | null;
  currentPeriodEnd: string | null;
  usage: { users: number; maxUsers: number; storageUsedBytes: string | number };
  mrr: string;
  deletedAt: string | null;
  purgeScheduledAt: string | null;
  createdAt: string;
}

const FILTERS = ['q', 'status', 'plan', 'cycle'] as const;
/** A situação fica no menu lateral, não nos filtros: "Limpar filtros" a mantém. */
const KEEP = ['status'] as const;

/** Situação escolhida no menu lateral → parâmetros da API de escritórios (mesmos filtros da tela anterior). */
function statusQuery(status: string): Record<string, string> {
  switch (status) {
    case '':
      return {};
    case 'trialExpiring':
      return { trialExpiring: '1' };
    case 'delinquent':
      return { delinquent: '1' };
    case 'deleted':
      return { deleted: 'only' };
    default:
      return { status };
  }
}

/** Escritórios, separados por situação no menu lateral (com o total de cada uma), com filtros, busca e ações em lote. */
export function OfficesTab({ stats, onCreate }: { stats?: AccountsStats; onCreate: () => void }) {
  const list = useListParams(FILTERS, { defaultSort: { key: 'createdAt', dir: 'desc' }, keep: KEEP });
  const perms = useSaPerms();
  const navigate = useNavigate();
  const plans = usePlanOptions();
  const [selected, setSelected] = useState<string[]>([]);
  /** Ação aberta e os escritórios dela: os selecionados ou só o do botão direito. */
  const [bulk, setBulk] = useState<{ action: OfficeBulk; ids: string[] } | null>(null);
  const toast = useToast();
  const [impersonate, setImpersonate] = useState<{ id: string; name: string } | null>(null);
  const { status, ...rest } = list.filters;
  const query = useMemo(() => {
    const { status: _status, ...api_ } = list.apiQuery;
    return { ...api_, ...statusQuery(status) };
  }, [list.apiQuery, status]);
  const q = useQuery({
    queryKey: ['sa', 'tenants', query],
    queryFn: ({ signal }) => api.get<AdminPage<OfficeRow>>('/superadmin/tenants', query, { signal }),
    placeholderData: keepPreviousData,
  });
  const o = stats?.offices;
  const statusOptions = [
    { value: 'ACTIVE', label: 'Ativos', count: o?.active },
    { value: 'TRIAL', label: 'Em teste grátis', count: o?.trial },
    { value: 'trialExpiring', label: 'Teste termina em 7 dias', count: o?.trialExpiring7d },
    { value: 'PENDING_PAYMENT', label: 'Aguardando pagamento', count: o?.pendingPayment },
    { value: 'delinquent', label: 'Inadimplentes', count: o?.delinquent },
    { value: 'SUSPENDED', label: 'Suspensos', count: o?.suspended },
    { value: 'CANCELED', label: 'Cancelados', count: o?.canceled },
    { value: 'deleted', label: 'Excluídos', count: o?.deleted },
  ];
  const go = (row: OfficeRow, action?: string) =>
    navigate(officePath(row.id, undefined, action ? { action } : undefined));
  const menu = (row: OfficeRow): MenuItem[] => {
    const a = getTenantActions(row, perms);
    return [
      { label: 'Abrir detalhes', onClick: () => go(row) },
      { label: 'Editar cadastro', onClick: () => go(row, 'edit'), ...a.edit },
      {
        label: 'Acessar para atendimento',
        onClick: () => setImpersonate({ id: row.id, name: row.name }),
        hidden: !!row.deletedAt || !perms.canClients,
      },
      { separator: true },
      { label: 'Alterar plano', onClick: () => go(row, 'changePlan'), ...a.changePlan },
      { label: trialActionLabel(row), onClick: () => go(row, 'trial'), ...a.trial },
      { label: 'Suspender', onClick: () => go(row, 'suspend'), ...a.suspend },
      { label: 'Reativar', onClick: () => go(row, 'reactivate'), ...a.reactivate },
      { label: 'Exportar dados', onClick: () => go(row, 'export'), ...a.export },
      { separator: true },
      ...(row.deletedAt && !a.restore.disabled
        ? [{ label: 'Restaurar', onClick: () => go(row, 'restore'), ...a.restore }]
        : []),
      {
        label: row.deletedAt ? 'Concluir exclusão' : 'Excluir',
        danger: true,
        onClick: () => go(row, 'delete'),
        ...a.delete,
      },
    ];
  };
  /** Botão direito: as ações em lote que cabem no escritório clicado, só nele. */
  const contextMenu = (row: OfficeRow): MenuItem[] => {
    const a = getTenantActions(row, perms);
    const ids = [row.id];
    return [
      {
        label: trialActionLabel(row),
        hidden: !perms.canBilling || trialState(row) === null,
        onClick: () => setBulk({ action: 'trial-extension', ids }),
      },
      {
        label: 'Reativar',
        hidden: !perms.canBilling || a.reactivate.disabled,
        onClick: () => setBulk({ action: 'reactivate', ids }),
      },
      {
        label: 'Encerrar sessões',
        hidden: !perms.canWrite,
        onClick: () => setBulk({ action: 'revoke-sessions', ids }),
      },
      {
        label: 'Exportar CSV',
        onClick: () =>
          void toast
            .promise(
              api.download(
                '/superadmin/tenants/export.csv',
                { ids: row.id, includeDeleted: '1' },
                `orvya-escritorio-${row.slug}.csv`,
              ),
              { loading: 'Gerando CSV…', success: 'CSV exportado.' },
            )
            .catch(() => undefined),
      },
      { separator: true },
      {
        label: 'Suspender',
        danger: true,
        hidden: !perms.canWrite || a.suspend.disabled,
        onClick: () => setBulk({ action: 'suspend', ids }),
      },
    ];
  };
  const statusGroup: FilterGroup = {
    key: 'status',
    title: 'Situação',
    allLabel: 'Todas as situações',
    options: statusOptions,
  };
  const filterGroups: FilterGroup[] = [
    {
      key: 'plan',
      title: 'Plano',
      multiple: true,
      options: plans.options.map((p) => ({ value: p.value, label: p.label })),
    },
    { key: 'cycle', title: 'Ciclo', allLabel: 'Todos os ciclos', options: CYCLE_OPTIONS },
  ];
  const columns: Column<OfficeRow>[] = [
    {
      key: 'name',
      header: 'Escritório',
      sortKey: 'name',
      render: (t) => (
        <div className="flex items-center gap-3 lg:min-w-56">
          <EntityIcon active={!t.deletedAt}>
            <Building2Icon />
          </EntityIcon>
          <div className="min-w-0">
            <Link to={officePath(t.id)} className="font-medium text-foreground no-underline hover:underline">
              {t.name}
            </Link>
            <p className="m-0 truncate text-xs text-muted-foreground">
              {[t.slug, t.document].filter(Boolean).join(' · ')}
            </p>
          </div>
        </div>
      ),
    },
    {
      key: 'owner',
      header: 'Titular',
      width: COLUMN_WIDTH.person,
      hideBelow: 'xl',
      render: (t) =>
        t.owner ? (
          <div className="min-w-0 lg:min-w-40">
            <span>{t.owner.name}</span>
            <p className="m-0 truncate text-xs text-muted-foreground">{t.owner.email}</p>
          </div>
        ) : (
          <span className="text-muted-foreground">Pendente</span>
        ),
    },
    {
      key: 'plan',
      header: 'Plano',
      width: COLUMN_WIDTH.code,
      sortKey: 'plan',
      render: (t) =>
        t.plan ? (
          <span className="flex flex-wrap items-center gap-1">
            <Badge tone="info">{t.plan.name}</Badge>
            <span className="text-xs text-muted-foreground">{cycleLabel(t.plan.cycle).toLowerCase()}</span>
            {t.plan.isComplimentary && <Badge tone="neutral">Cortesia</Badge>}
          </span>
        ) : (
          <span className="text-muted-foreground">—</span>
        ),
    },
    {
      key: 'users',
      header: 'Usuários',
      width: COLUMN_WIDTH.number,
      align: 'right',
      render: (t) => (
        <span className={t.usage.users >= t.usage.maxUsers ? 'text-destructive' : undefined}>
          {t.usage.users}/{t.usage.maxUsers}
        </span>
      ),
    },
    {
      key: 'storage',
      header: 'Espaço',
      width: COLUMN_WIDTH.number,
      sortKey: 'storage',
      align: 'right',
      hideBelow: 'lg',
      render: (t) => <span className="whitespace-nowrap">{bytes(Number(t.usage.storageUsedBytes))}</span>,
    },
    {
      key: 'mrr',
      header: 'Receita/mês',
      width: COLUMN_WIDTH.money,
      sortKey: 'mrr',
      align: 'right',
      hideBelow: 'lg',
      render: (t) => money(t.mrr),
    },
    {
      key: 'status',
      header: 'Situação',
      width: COLUMN_WIDTH.status,
      sortKey: 'status',
      render: (t) => <TenantStatusBadge t={t} />,
    },
    {
      key: 'nextDate',
      header: 'Fim do teste',
      width: COLUMN_WIDTH.date,
      sortKey: 'nextDate',
      hideBelow: 'xl',
      render: (t) => <span className="whitespace-nowrap">{date(t.trialEndsAt) || '—'}</span>,
    },
    {
      key: 'createdAt',
      header: 'Desde',
      width: COLUMN_WIDTH.date,
      sortKey: 'createdAt',
      render: (t) => <span className="whitespace-nowrap">{date(t.createdAt)}</span>,
    },
  ];
  const canBulk = perms.canWrite || perms.canBilling;
  const rows = q.data?.data;
  const selectedRows = (rows ?? []).filter((row) => selected.includes(row.id));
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
            title="Filtros dos escritórios"
            groups={filterGroups}
            value={list.filters}
            onApply={(next) => {
              setSelected([]);
              list.setFilter(next);
            }}
          />
          <SearchBox
            autoComplete="off"
            inputLabel="Nome, CPF/CNPJ, identificador ou e-mail"
            placeholder="Nome, CPF/CNPJ, identificador ou e-mail"
            value={rest.q}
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
            <CsvButton path="/superadmin/tenants/export.csv" query={query} name="escritorios" />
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
        />
        <BulkBar count={selected.length} onClear={() => setSelected([])}>
          {perms.canBilling && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => setBulk({ action: 'trial-extension', ids: selected })}
              disabled={!selectedRows.some((row) => trialState(row) !== null)}
            >
              Estender teste grátis
            </Button>
          )}
          {perms.canWrite && (
            <Button size="sm" variant="outline" onClick={() => setBulk({ action: 'suspend', ids: selected })}>
              Suspender
            </Button>
          )}
          {perms.canBilling && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => setBulk({ action: 'reactivate', ids: selected })}
            >
              Reativar
            </Button>
          )}
          {perms.canWrite && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => setBulk({ action: 'revoke-sessions', ids: selected })}
            >
              Encerrar sessões
            </Button>
          )}
          <CsvButton
            path="/superadmin/tenants/export.csv"
            query={{ ids: selected.join(','), includeDeleted: '1' }}
            name="escritorios-selecionados"
          />
        </BulkBar>
        <Table
          caption="Escritórios"
          columns={columns}
          rows={rows ?? []}
          rowKey={(t) => t.id}
          loading={!rows && !q.isError}
          refreshing={q.isPlaceholderData}
          error={q.isError && !rows ? <ErrorCard error={q.error} onRetry={q.refetch} /> : undefined}
          sort={list.sort}
          onSort={list.setSort}
          selectable={canBulk}
          selected={selected}
          onSelectedChange={setSelected}
          contextMenu={canBulk ? contextMenu : undefined}
          isRowSelectable={(t) => !t.deletedAt}
          getRowLabel={(t) => t.name}
          rowMenu={menu}
          rowMenuLabel={(t) => `Ações para ${t.name}`}
          muted={(t) => !!t.deletedAt}
          // A situação do menu lateral não é filtro: sem busca nem filtros, o vazio diz só que não há escritório nela.
          empty={
            list.hasFilters ? (
              <EmptyState compact filtered title="Nenhum escritório encontrado" />
            ) : status ? (
              <EmptyState compact illustration="empty" title="Nenhum escritório nesta situação" />
            ) : (
              <EmptyState
                compact
                illustration="empty"
                title="Nenhum escritório cadastrado"
                action={
                  perms.canWrite ? <AddButton label="Adicionar escritório" onClick={onCreate} /> : undefined
                }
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
        <OfficeBulkModal
          action={bulk.action}
          ids={bulk.ids}
          onClose={() => setBulk(null)}
          onDone={() => setSelected(settleSelection(bulk.ids, []))}
        />
      )}
      {impersonate && <ImpersonateModal tenant={impersonate} onClose={() => setImpersonate(null)} />}
    </>
  );
}
