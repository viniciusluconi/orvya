import { AcquisitionReport } from '../components/AcquisitionReport';
import { ExpandableSearch } from '@orvya/ui';
import { getTenantActions } from '../components/tenantActions';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Icon, Button, Checkbox, DateInput, DescriptionList, Disclosure, Dropdown, IconButton, PageHeader, Toolbar, useToast, type Column, COLUMN_WIDTH } from '@orvya/ui';
import { AddButton } from '@/components/AddButton';
import { formatCpfCnpj, TENANT_STATUS_LABEL } from '@orvya/shared';
import { api } from '@/lib/api';
import { date, money } from '@/lib/format';
import { AdminTable, apiQuery, CsvButton, sortState, StatusBadge, UsageBar, useQueryFilters, useSaPerms, type AdminPage } from '../ui';
import { fmtLimit, ImpersonateModal } from '../components/shared';
import { MultiFilter } from '../components/MultiFilter';
import { TenantStatusBadge, usePlanOptions } from '../components/tenant';
import { CYCLE_OPTIONS, cycleLabel } from '../format';

interface TenantListItem {
  acquisitionSource?: string; acquisitionCampaign?: string; activatedAt?: string; firstPurchaseAt?: string;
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
  usage: { users: number; maxUsers: number; storageUsedBytes: string | number; storageBytes: string | number };
  mrr: string;
  deletedAt: string | null;
  purgeScheduledAt: string | null;
  createdAt: string;
}

const DEFAULTS = { acquisitionSource: '', acquisitionCampaign: '', q: '', status: '', plan: '', cycle: '', trialExpiring: '', delinquent: '', includeDeleted: '', createdFrom: '', createdTo: '' };

export default function TenantsPage() {
  const f = useQueryFilters(DEFAULTS);
  const perms = useSaPerms();
  const navigate = useNavigate();
  const toast = useToast();
  const plans = usePlanOptions();
  const [search, setSearch] = useState(f.values.q);
  useEffect(() => setSearch(f.values.q), [f.values.q]);
  const [imp, setImp] = useState<{ id: string; name: string } | null>(null);
  const [detailed, setDetailed] = useState(false);
  const query = useMemo(() => apiQuery({ ...f.values }), [f.values]);
  const q = useQuery({ queryKey: ['sa', 'tenants', query], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<AdminPage<TenantListItem>>('/superadmin/tenants', query, { signal }), placeholderData: keepPreviousData });
  const sort = sortState(f.values.sort) ?? { key: 'createdAt', dir: 'desc' as const };

  const columns: Column<TenantListItem>[] = [
    {
      key: 'name',
      header: 'Escritório',
      sortable: true,
      render: (t) => (
        <div>
          <Link to={`/superadmin/tenants/${t.id}`} onClick={(e) => e.stopPropagation()}>
            {t.name}
          </Link>
          <div className="muted" >
            {t.slug}
          </div>
        </div>
      ),
    },
    { key: 'acquisition', header: 'Origem capturada pelo Orvya', render: t => <span>{t.acquisitionSource ?? 'Desconhecida'}{t.acquisitionCampaign && <small className="block">{t.acquisitionCampaign}</small>}<small className="block">{t.activatedAt ? 'Ativado' : 'Sem ativação'} · {t.firstPurchaseAt ? 'Primeira contratação paga' : 'Sem contratação paga'}</small></span> },
    { key: 'document', header: 'CPF/CNPJ', width: COLUMN_WIDTH.code, render: (t) => (t.document ? formatCpfCnpj(t.document) : '—') },
    {
      key: 'owner',
      header: 'Titular', width: COLUMN_WIDTH.person,
      render: (t) =>
        t.owner ? (
          <div>
            {t.owner.name}
            <div className="muted" >
              {t.owner.email}
            </div>
          </div>
        ) : (
          '—'
        ),
    },
    {
      key: 'plan',
      header: 'Plano', width: COLUMN_WIDTH.short,
      sortable: true,
      render: (t) =>
        t.plan ? (
          <span>
            {t.plan.code} · {cycleLabel(t.plan.cycle).toLowerCase()}
            {t.plan.isComplimentary && (
              <span className="ml-2">
                <StatusBadge status="TRIAL" label="Cortesia" />
              </span>
            )}
          </span>
        ) : (
          '—'
        ),
    },
    { key: 'status', header: 'Status', width: COLUMN_WIDTH.status, sortable: true, render: (t) => <TenantStatusBadge t={t} /> },
    {
      key: 'users',
      header: 'Usuários', width: COLUMN_WIDTH.number,
      render: (t) => <span className={t.usage.users >= t.usage.maxUsers ? 'text-destructive' : undefined}>{`${t.usage.users}/${t.usage.maxUsers}`}</span>,
    },
    {
      key: 'storage',
      header: 'Armazenamento', width: COLUMN_WIDTH.number,
      sortable: true,
      render: (t) => <UsageBar used={Number(t.usage.storageUsedBytes)} max={Number(t.usage.storageBytes)} label={`${fmtLimit('storageBytes', t.usage.storageUsedBytes)} de ${fmtLimit('storageBytes', t.usage.storageBytes)}`} />,
    },
    { key: 'nextDate', header: 'Fim do teste', width: COLUMN_WIDTH.date, sortable: true, render: (t) => date(t.trialEndsAt) || '—' },
    { key: 'currentPeriodEnd', header: 'Próximo vencimento', width: COLUMN_WIDTH.date, render: (t) => date(t.currentPeriodEnd) || '—' },
    { key: 'mrr', header: 'Receita mensal', width: COLUMN_WIDTH.money, sortable: true, align: 'right', render: (t) => money(t.mrr) },
    { key: 'createdAt', header: 'Criado em', width: COLUMN_WIDTH.date, sortable: true, render: (t) => date(t.createdAt) },
  ];

  const go = (t: TenantListItem, action?: string) => navigate(`/superadmin/tenants/${t.id}${action ? `?action=${action}` : ''}`);
  const essential = new Set(['name', 'plan', 'status', 'nextDate', 'createdAt', sort.key]);
  const visibleColumns = detailed ? columns : [
    ...columns.filter(column => essential.has(column.key)),
    { key: 'details', header: 'Detalhes', render: (tenant: TenantListItem) => (
      <Disclosure title={`Mais detalhes de ${tenant.name}`}>
        <DescriptionList items={columns.filter(column => !essential.has(column.key)).map((column): [React.ReactNode, React.ReactNode] => [column.header, column.render(tenant)])} />
      </Disclosure>
    ) },
  ];

  return (
    <>
      <PageHeader
        title="Escritórios"
        actions={
          <>
            <CsvButton path="/superadmin/tenants/export.csv" query={query} name="escritorios" />
            {perms.canWrite && (
              <AddButton label="Adicionar escritório" onClick={() => navigate('/superadmin/tenants/new')} />
            )}
          </>
        }
      />
      {perms.canBillingRead && <AcquisitionReport />}
      <Toolbar><label>Origem capturada pelo Orvya<input className="rounded border p-2" aria-label="Filtrar origem capturada" value={f.values.acquisitionSource} onChange={e => f.set({ acquisitionSource: e.target.value })} /></label><label>Última campanha<input className="rounded border p-2" aria-label="Filtrar campanha capturada" value={f.values.acquisitionCampaign} onChange={e => f.set({ acquisitionCampaign: e.target.value })} /></label>
        <MultiFilter label="Status" value={f.values.status} onChange={(v) => f.set({ status: v })} options={Object.entries(TENANT_STATUS_LABEL).map(([value, label]) => ({ value, label }))} />
        <MultiFilter label="Plano" value={f.values.plan} onChange={(v) => f.set({ plan: v })} options={plans.options} />
        <MultiFilter label="Ciclo" value={f.values.cycle} onChange={(v) => f.set({ cycle: v })} options={CYCLE_OPTIONS} />
        <Checkbox label="Avaliação termina em 7 dias" checked={f.values.trialExpiring === '1'} onCheckedChange={(checked) => f.set({ trialExpiring: (checked === true) ? '1' : null })} />
        <Checkbox label="Somente inadimplentes" checked={f.values.delinquent === '1'} onCheckedChange={(checked) => f.set({ delinquent: (checked === true) ? '1' : null })} />
        <Checkbox label="Incluir excluídos" checked={f.values.includeDeleted === '1'} onCheckedChange={(checked) => f.set({ includeDeleted: (checked === true) ? '1' : null })} />
        <Checkbox label="Exibir todas as colunas" checked={detailed} onCheckedChange={(checked) => setDetailed((checked === true))} />
        <div className="row gap-2">
          <span className="muted">Criado entre</span>
          <div className="w-38">
            <DateInput value={f.values.createdFrom || null} onChange={(v) => f.set({ createdFrom: v })} placeholder="De" aria-label="Criado a partir de" />
          </div>
          <div className="w-38">
            <DateInput value={f.values.createdTo || null} onChange={(v) => f.set({ createdTo: v })} placeholder="Até" aria-label="Criado até" />
          </div>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const term = search.trim();
            if (term.length === 1) toast.info('Digite ao menos 2 caracteres para buscar.');
            f.set({ q: term.length >= 2 ? term : null });
          }}
          className="max-w-full shrink-0"
        >
          <ExpandableSearch inputLabel="Buscar escritório" value={search} onChange={(value) => setSearch(value)} onClear={() => { setSearch(''); f.set({ q: null }); }} />
        </form>
        {f.hasFilters && (
          <Button
            variant="link"
            onClick={() => {
              setSearch('');
              f.clear();
            }}
          >
            Limpar filtros
          </Button>
        )}
      </Toolbar>
      <AdminTable
        caption="Escritórios"
        query={q}
        columns={visibleColumns}
        rowKey={(t) => t.id}
        onRowClick={(t) => go(t)}
        filters={f}
        sort={sort}
        onSort={(s) => f.set({ sort: `${s.key}:${s.dir}` }, false)}
        emptyText="Nenhum escritório cadastrado ainda."
        emptyAction={perms.canWrite ? <AddButton label="Adicionar escritório" onClick={() => navigate('/superadmin/tenants/new')} /> : undefined}
        actions={(t) => (
          <>
            {!t.deletedAt && (
              <IconButton label="Entrar como escritório" onClick={() => setImp({ id: t.id, name: t.name })}>
                <Icon name="login" size={16} />
              </IconButton>
            )}
            <IconButton label="Abrir" onClick={() => go(t)}>
              <Icon name="open_in_new" size={16} />
            </IconButton>
            {perms.canWrite && (
              <Dropdown
                align="end"
                trigger={(p) => (
                  <Button variant="ghost" aria-label="Mais ações" title="Mais ações" {...p} size="icon">
                    <Icon name="more_vert" size={16} />
                  </Button>
                )}
                items={[
                  { label: 'Alterar plano', onClick: () => go(t, 'changePlan'), ...getTenantActions(t, perms).changePlan},
                  { label: 'Prorrogar avaliação', onClick: () => go(t, 'trial'), ...getTenantActions(t, perms).trial},
                  { label: 'Suspender', onClick: () => go(t, 'suspend'), ...getTenantActions(t, perms).suspend},
                  { label: 'Reativar', onClick: () => go(t, 'reactivate'), ...getTenantActions(t, perms).reactivate},
                  { label: 'Exportar dados', onClick: () => go(t, 'export'), ...getTenantActions(t, perms).export },
                  { separator: true },
                  { label: t.deletedAt ? 'Concluir exclusão' : 'Excluir', danger: true, onClick: () => go(t, 'delete'), ...getTenantActions(t, perms).delete },
                  ...(t.deletedAt && !getTenantActions(t, perms).restore.disabled ? [{ label: 'Restaurar', onClick: () => go(t, 'restore'), ...getTenantActions(t, perms).restore }] : []),
                ]}
              />
            )}
          </>
        )}
      />
      {imp && <ImpersonateModal tenant={imp} onClose={() => setImp(null)} />}
    </>
  );
}
