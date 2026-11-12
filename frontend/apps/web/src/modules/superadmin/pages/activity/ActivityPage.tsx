import { useMemo, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Autocomplete, Avatar, Badge, Button, Chip, Disclosure, EmptyState, Field, FilterButton, FilterChips, FilterPanel, FilterSection, Kpi, KpiRow, PageHeader, Pagination, RadioGroup, Table, TextInput, Toolbar, type Column, type FilterGroup } from '@orvya/ui';
import { api } from '@/lib/api';
import { dateTime, relative } from '@/lib/format';
import { CsvButton, ErrorCard, type AdminPage } from '../../ui';
import { AuditDetailModal, type AuditItem } from '../../components/shared';
import { loadTenants, loadUsers } from '../../components/lookups';
import { activityPath } from '../../paths';
import { useListParams } from '../../kit';

interface ActivityStats { today: number; last7d: number; people30d: number; deletions7d: number; impersonations30d: number }

const AREAS = [
  { value: 'tenant.', label: 'Escritórios' },
  { value: 'user.', label: 'Usuários' },
  { value: 'superadmin.', label: 'Equipe Superadmin' },
  { value: 'plan.', label: 'Planos' },
  { value: 'coupon.', label: 'Cupons' },
  { value: 'subscription.', label: 'Assinaturas' },
  { value: 'invoice.', label: 'Cobranças' },
  { value: 'billing.', label: 'Cobrança automática e notificações' },
  { value: 'setting.', label: 'Configurações' },
  { value: 'notice.', label: 'Avisos' },
  { value: 'integration.', label: 'Integrações' },
  { value: 'featureflag.', label: 'Funcionalidades' },
  { value: 'review.', label: 'Revisões por IA' },
  { value: 'git.', label: 'Operações de Git' },
  { value: 'export.', label: 'Exportações' },
  { value: 'auth.', label: 'Login e acessos' },
];
const PERIODS: { value: string; label: string; days: number }[] = [
  { value: 'today', label: 'Hoje', days: 0 },
  { value: '7d', label: 'Últimos 7 dias', days: 7 },
  { value: '30d', label: 'Últimos 30 dias', days: 30 },
  { value: '90d', label: 'Últimos 90 dias', days: 90 },
  { value: '365d', label: 'Último ano', days: 365 },
];
const iso = (date: Date) => date.toISOString().slice(0, 10);

/** Período escolhido → intervalo aceito pela API (dias inteiros, no máximo um ano). */
function periodRange(period: string) {
  const days = PERIODS.find((p) => p.value === period)?.days ?? 7;
  return { from: iso(new Date(Date.now() - days * 86400000)), to: iso(new Date()) };
}

const FILTERS = ['period', 'action', 'actorId', 'actorLabel', 'tenantId', 'tenantLabel', 'origin', 'entity', 'entityId'] as const;
type Filters = Record<(typeof FILTERS)[number], string>;

/** Grupos de escolha única do painel de filtros (o período padrão, 7 dias, não vai para a URL). */
const GROUPS: FilterGroup[] = [
  { key: 'period', title: 'Período', options: PERIODS.map((p) => ({ value: p.value === '7d' ? '' : p.value, label: p.label })) },
  { key: 'action', title: 'Área', allLabel: 'Todas as áreas', options: AREAS },
  { key: 'origin', title: 'Origem', allLabel: 'Todas as origens', options: [{ value: 'platform', label: 'Só do painel' }, { value: 'impersonation', label: 'Só acessos de atendimento' }] },
];

/** Painel único dos filtros das atividades: período, área, origem, pessoa e escritório, aplicados juntos. */
function ActivityFilters({ value, onApply, onCancel }: { value: Filters; onApply: (next: Partial<Record<keyof Filters, string | null>>) => void; onCancel: () => void }) {
  const [draft, setDraft] = useState(value);
  const set = (patch: Partial<Filters>) => setDraft((current) => ({ ...current, ...patch }));
  return (
    <FilterPanel onCancel={onCancel} onApply={() => onApply({ period: draft.period, action: draft.action, origin: draft.origin, actorId: draft.actorId, actorLabel: draft.actorLabel, tenantId: draft.tenantId, tenantLabel: draft.tenantLabel })}>
      {GROUPS.map((group) => {
        const options = group.options.some((option) => option.value === '') ? group.options : [{ value: '', label: group.allLabel ?? 'Todos' }, ...group.options];
        return (
          <FilterSection key={group.key} title={group.title}>
            <RadioGroup ariaLabel={group.title} vertical value={draft[group.key as keyof Filters] ?? ''} options={options} onChange={(next) => set({ [group.key]: next })} />
          </FilterSection>
        );
      })}
      <FilterSection title="Pessoa">
        <Autocomplete aria-label="Pessoa" placeholder="Digite ao menos 2 letras" minChars={2} value={draft.actorId ? { id: draft.actorId, label: draft.actorLabel || draft.actorId } : null} onChange={(o) => set({ actorId: o?.id ?? '', actorLabel: o?.label ?? '' })} load={loadUsers} />
      </FilterSection>
      <FilterSection title="Escritório">
        <Autocomplete aria-label="Escritório" placeholder="Digite ao menos 2 letras" minChars={2} value={draft.tenantId ? { id: draft.tenantId, label: draft.tenantLabel || draft.tenantId } : null} onChange={(o) => set({ tenantId: o?.id ?? '', tenantLabel: o?.label ?? '' })} load={loadTenants} />
      </FilterSection>
    </FilterPanel>
  );
}

/**
 * Atividades: histórico administrativo com autor, ação, alvo e data. O detalhe (antes e depois) abre sob demanda,
 * sem segredos: credenciais e tokens já chegam ocultos da API.
 */
export default function ActivityPage() {
  const list = useListParams(FILTERS);
  const [open, setOpen] = useState<string | null>(null);
  const [entity, setEntity] = useState(list.filters.entity);
  const [entityId, setEntityId] = useState(list.filters.entityId);
  const f = list.filters;
  const query = useMemo(() => {
    const out: Record<string, string> = { ...periodRange(f.period || '7d'), page: String(list.page), pageSize: String(list.pageSize) };
    if (f.action) out.action = f.action;
    if (f.actorId) out.actorId = f.actorId;
    if (f.tenantId) out.tenantId = f.tenantId;
    if (f.origin === 'platform') out.platformOnly = '1';
    if (f.origin === 'impersonation') out.impersonationOnly = '1';
    if (f.entity) out.entity = f.entity;
    if (f.entityId) out.entityId = f.entityId;
    return out;
  }, [f, list.page, list.pageSize]);
  const q = useQuery({ queryKey: ['sa', 'audit-logs', query], queryFn: ({ signal }) => api.get<AdminPage<AuditItem>>('/superadmin/audit-logs', query, { signal }), placeholderData: keepPreviousData });
  const stats = useQuery({ queryKey: ['sa', 'audit-logs', 'stats'], queryFn: ({ signal }) => api.get<ActivityStats>('/superadmin/audit-logs/stats', undefined, { signal }), staleTime: 30_000 });
  const s = stats.data;
  const columns: Column<AuditItem>[] = [
    { key: 'when', header: 'Quando', render: (r) => <span className="whitespace-nowrap">{relative(r.createdAt)}<span className="block text-xs text-muted-foreground">{dateTime(r.createdAt)}</span></span> },
    {
      key: 'actor', header: 'Quem',
      render: (r) => r.actor ? (
        <span className="flex items-center gap-3 lg:min-w-48">
          <Avatar name={r.actor.name} decorative />
          <span className="min-w-0"><span className="block">{r.actor.name}</span>{r.actor.email && <span className="block truncate text-xs text-muted-foreground">{r.actor.email}</span>}</span>
        </span>
      ) : <span className="text-muted-foreground">Sistema</span>,
    },
    {
      key: 'action', header: 'Ação',
      render: (r) => (
        <span className="flex flex-wrap items-center gap-1">
          <span>{r.summary ?? r.actionLabel ?? r.action}</span>
          {r.impersonator && <Badge tone="warning">acesso de atendimento</Badge>}
        </span>
      ),
    },
    { key: 'target', header: 'Alvo', render: (r) => <span><span className="text-muted-foreground">{r.entity ?? '—'}</span>{r.tenant && <span className="block text-xs">{r.tenant.name}</span>}</span> },
    { key: 'ip', header: 'IP', hideBelow: 'lg', render: (r) => <span className="font-mono text-xs">{r.ip ?? '—'}</span> },
  ];
  return (
    <>
      <PageHeader
        title="Atividades"
        subtitle="Quem fez o quê no painel e nos escritórios, com as alterações de cada registro."
        actions={<CsvButton path="/superadmin/audit-logs/export.csv" query={query} name="atividades" />}
      />
      <KpiRow label="Indicadores" className="mb-6">
        <Kpi label="Eventos hoje" loading={stats.isLoading} tone="accent" value={s?.today ?? '—'} hint={s ? `${s.last7d} nos últimos 7 dias` : undefined} to={activityPath({ period: 'today' })} />
        <Kpi label="Pessoas ativas" loading={stats.isLoading} value={s?.people30d ?? '—'} hint="com alterações nos últimos 30 dias" />
        <Kpi label="Exclusões em 7 dias" loading={stats.isLoading} tone={s?.deletions7d ? 'danger' : 'default'} value={s?.deletions7d ?? '—'} hint="registros excluídos" />
        <Kpi label="Acessos de atendimento em 30 dias" loading={stats.isLoading} tone={s?.impersonations30d ? 'warning' : 'default'} value={s?.impersonations30d ?? '—'} hint="entradas como escritório" to={activityPath({ period: '30d', action: 'tenant.impersonate' })} />
      </KpiRow>
      <Toolbar>
        <FilterButton title="Filtros das atividades" count={[f.period, f.action, f.origin, f.actorId, f.tenantId].filter(Boolean).length}>
          {(close) => <ActivityFilters value={f} onCancel={close} onApply={(next) => { list.setFilter(next); close(); }} />}
        </FilterButton>
        {list.hasFilters && <Button variant="link" size="sm" onClick={() => { setEntity(''); setEntityId(''); list.clear(); }}>Limpar filtros</Button>}
      </Toolbar>
      <FilterChips className="-mt-2 mb-4" groups={GROUPS} value={f} onRemove={(key) => list.setFilter({ [key]: null })}>
        {f.actorId && <Chip filter onRemove={() => list.setFilter({ actorId: null, actorLabel: null })}>{`Pessoa: ${f.actorLabel || f.actorId}`}</Chip>}
        {f.tenantId && <Chip filter onRemove={() => list.setFilter({ tenantId: null, tenantLabel: null })}>{`Escritório: ${f.tenantLabel || f.tenantId}`}</Chip>}
        {(f.entity || f.entityId) && <Chip filter onRemove={() => { setEntity(''); setEntityId(''); list.setFilter({ entity: null, entityId: null }); }}>{`Item: ${`${f.entity || '—'} ${f.entityId}`.trim()}`}</Chip>}
      </FilterChips>
      <Disclosure title="Localizar um item específico" defaultOpen={!!(f.entity || f.entityId)} className="mb-2">
        <form className="mt-2 flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); list.setFilter({ entity: entity.trim() || null, entityId: entityId.trim() || null }); }}>
          <Field label="Tipo do item" hint="Ex.: Tenant, User, Plan"><TextInput aria-label="Tipo do item" value={entity} onChange={(e) => setEntity(e.target.value)} className="w-48" /></Field>
          <Field label="Código do item"><TextInput aria-label="Código do item" value={entityId} onChange={(e) => setEntityId(e.target.value)} className="w-56" /></Field>
          <Button type="submit" variant="outline">Aplicar</Button>
        </form>
      </Disclosure>
      <Table
        caption="Atividades"
        columns={columns}
        rows={q.data?.data ?? []}
        rowKey={(r) => r.id}
        loading={!q.data && !q.isError}
        refreshing={q.isPlaceholderData}
        error={q.isError && !q.data ? <ErrorCard error={q.error} onRetry={q.refetch} /> : undefined}
        onRowClick={(r) => setOpen(r.id)}
        rowLabel={(r) => `Ver detalhes: ${r.summary ?? r.actionLabel ?? r.action}`}
        empty={list.hasFilters
          ? <EmptyState compact illustration="filter" title="Nenhuma atividade encontrada" description="Ajuste o período ou os filtros." />
          : <EmptyState compact illustration="history" title="Nenhuma atividade no período" description="As alterações feitas no painel e nos escritórios aparecem aqui." />}
      />
      {q.data && <Pagination page={q.data.page} pageSize={q.data.pageSize} total={q.data.total} onPage={list.setPage} onPageSize={list.setPageSize} />}
      <AuditDetailModal id={open} onClose={() => setOpen(null)} />
    </>
  );
}
