import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Autocomplete, Badge, Button, EmptyState, EntityIcon, Field, FilterButton, FormModal, Modal, PageHeader, SearchBox, Switch, Table, TextInput, Toolbar, useConfirm, useToast, type AcOption, type Column } from '@orvya/ui';
import { ShieldCheckIcon, SlidersHorizontalIcon } from '@orvya/ui/icons';
import { PLAN_FUNCTIONS } from '@orvya/shared';
import { api, errorMessage } from '@/lib/api';
import { ErrorCard, useSaPerms } from '../../ui';
import { loadTenants } from '../../components/lookups';
import { officePath, plansPath } from '../../paths';
import type { CatalogFeature, FeatureCatalog, UnknownFlag } from './types';

/** Exceções por escritório de uma funcionalidade controlada por chave: listar, incluir e remover. */
function OverridesDrawer({ feature, onClose }: { feature: CatalogFeature | null; onClose: () => void }) {
  const perms = useSaPerms();
  const toast = useToast();
  const qc = useQueryClient();
  const [tenant, setTenant] = useState<AcOption | null>(null);
  const save = useMutation({
    mutationFn: ({ tenantId, enabled }: { tenantId: string; enabled: boolean | null }) => api.put(`/superadmin/feature-flags/${encodeURIComponent(feature!.key)}/tenants/${tenantId}`, { enabled }),
    onMutate: () => toast.loading('Salvando exceção…'),
    onSuccess: (_r, v, id) => { toast.success(v.enabled === null ? 'Exceção removida.' : 'Exceção salva.', { id }); setTenant(null); void qc.invalidateQueries({ queryKey: ['sa', 'features'] }); },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const current = feature;
  return (
    <Modal open={!!feature} onClose={onClose} placement="drawer" size="narrow" title={current ? `Exceções · ${current.label}` : 'Exceções'} description="Escritórios com regra própria, acima do plano e do padrão global.">
      {current && (
        <div className="space-y-5 text-sm">
          {current.overrides.length === 0 ? <EmptyState compact illustration="settings" title="Nenhuma exceção" description="Nenhum escritório tem regra própria para esta funcionalidade." /> : (
            <ul className="m-0 list-none divide-y divide-border rounded-md border border-border p-0">
              {current.overrides.map((o) => (
                <li key={o.tenantId} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                  <Link to={officePath(o.tenantId, 'plan')} className="text-foreground">{o.tenantName}</Link>
                  <span className="flex items-center gap-2">
                    <Badge tone={o.enabled ? 'success' : 'neutral'}>{o.enabled ? 'Ligada só aqui' : 'Desligada só aqui'}</Badge>
                    {perms.canWrite && <Button size="sm" variant="ghost" disabled={save.isPending} onClick={() => save.mutate({ tenantId: o.tenantId, enabled: null })}>Remover</Button>}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {perms.canWrite && (
            <fieldset className="m-0 space-y-3 border-0 border-t border-border p-0 pt-4">
              <legend className="mb-2 text-sm font-normal">Nova exceção</legend>
              <Field label="Escritório">
                <Autocomplete aria-label="Escritório" value={tenant} onChange={setTenant} load={loadTenants} placeholder="Digite ao menos 2 letras" />
              </Field>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" disabled={!tenant || save.isPending} onClick={() => tenant && save.mutate({ tenantId: tenant.id, enabled: true })}>Ligar só neste escritório</Button>
                <Button size="sm" variant="outline" disabled={!tenant || save.isPending} onClick={() => tenant && save.mutate({ tenantId: tenant.id, enabled: false })}>Desligar só neste escritório</Button>
              </div>
            </fieldset>
          )}
        </div>
      )}
    </Modal>
  );
}

/** Chave criada no painel que nenhum código do Orvya lê (sem efeito até um módulo passar a usá-la). */
function UnknownFlags({ flags }: { flags: UnknownFlag[] }) {
  const perms = useSaPerms();
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const remove = useMutation({
    mutationFn: (key: string) => api.del(`/superadmin/feature-flags/${encodeURIComponent(key)}`),
    onMutate: () => toast.loading('Excluindo chave…'),
    onSuccess: (_r, _v, id) => { toast.success('Chave excluída.', { id }); void qc.invalidateQueries({ queryKey: ['sa', 'features'] }); },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  if (!flags.length) return null;
  return (
    <section aria-label="Chaves sem uso no código" className="mt-8">
      <h2 className="mt-0 mb-1 font-heading text-base font-normal">Chaves sem uso no código</h2>
      <p className="mt-0 mb-3 text-sm text-muted-foreground">Cadastradas no painel, mas nenhum módulo do Orvya as consulta: ligar ou desligar não muda o aplicativo.</p>
      <ul className="m-0 list-none divide-y divide-border rounded-md border border-border p-0">
        {flags.map((f) => (
          <li key={f.key} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-sm">
            <span className="min-w-0 [overflow-wrap:anywhere]"><code className="text-xs">{f.key}</code>{f.description && <span className="ml-2 text-muted-foreground">{f.description}</span>}</span>
            <span className="flex items-center gap-2">
              <span className="text-xs text-muted-foreground">{f.overrides} exceção(ões)</span>
              {perms.canWrite && <Button size="sm" variant="ghost" onClick={async () => { if (await confirm({ title: `Excluir a chave ${f.key}?`, message: 'A chave e as exceções dela deixam de existir. Os planos que a citam também perdem a referência.', confirmLabel: 'Excluir', danger: true })) remove.mutate(f.key); }}>Excluir</Button>}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function CreateFlagModal({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [key, setKey] = useState('');
  const [description, setDescription] = useState('');
  const create = useMutation({
    mutationFn: () => api.post('/superadmin/feature-flags', { key, description: description || undefined, enabledGlobal: false }),
    onMutate: () => toast.loading('Criando chave…'),
    onSuccess: (_r, _v, id) => { toast.success('Chave criada (desligada).', { id }); void qc.invalidateQueries({ queryKey: ['sa', 'features'] }); onClose(); },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  return (
    <FormModal open onClose={onClose} title="Nova chave de funcionalidade" confirmLabel="Criar chave" loading={create.isPending} disabled={!/^[a-zA-Z0-9]+(\.[a-zA-Z0-9_]+)*$/.test(key)} onConfirm={() => create.mutate()}>
      <p className="m-0 text-sm text-muted-foreground">Use quando um módulo novo passar a consultar esta chave. A chave nasce desligada no padrão global.</p>
      <Field label="Chave" required htmlFor="ff-key" hint="Letras, números e pontos (ex.: relatorios.novos)."><TextInput id="ff-key" value={key} onChange={(e) => setKey(e.target.value)} maxLength={80} /></Field>
      <Field label="Descrição" htmlFor="ff-desc"><TextInput id="ff-desc" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={200} /></Field>
    </FormModal>
  );
}

/**
 * Funcionalidades: o que o Orvya oferece aos escritórios e como cada uma é decidida (padrão global, plano ou exceção do
 * escritório). Ligar uma funcionalidade não concede acesso a ninguém: o acesso continua nas permissões de cada pessoa.
 */
export default function FeaturesPage() {
  const perms = useSaPerms();
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const [overrides, setOverrides] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [q, setQ] = useState('');
  const [situation, setSituation] = useState('');
  const catalog = useQuery({ queryKey: ['sa', 'features', 'catalog'], queryFn: ({ signal }) => api.get<FeatureCatalog>('/superadmin/features', undefined, { signal }) });
  const toggle = useMutation({
    mutationFn: ({ key, enabledGlobal }: { key: string; enabledGlobal: boolean }) => api.patch(`/superadmin/feature-flags/${encodeURIComponent(key)}`, { enabledGlobal }),
    onMutate: (v) => toast.loading(v.enabledGlobal ? 'Ligando no padrão global…' : 'Desligando no padrão global…'),
    onSuccess: (_r, v, id) => { toast.success(v.enabledGlobal ? 'Ligada no padrão global.' : 'Desligada no padrão global.', { id }); void qc.invalidateQueries({ queryKey: ['sa', 'features'] }); },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const items = catalog.data?.items ?? [];
  const filtered = useMemo(() => {
    const term = q.trim().toLocaleLowerCase('pt-BR');
    return items.filter((f) => (!term || `${f.label} ${f.key} ${f.description}`.toLocaleLowerCase('pt-BR').includes(term))
      && (!situation || (situation === 'overrides' ? f.overrides.length > 0 : situation === 'on' ? f.enabledGlobal !== false : f.enabledGlobal === false)));
  }, [items, q, situation]);
  const columns: Column<CatalogFeature>[] = [
    {
      key: 'feature', header: 'Funcionalidade',
      render: (f) => (
        <div className="flex items-start gap-3 lg:min-w-64">
          <EntityIcon active={f.enabledGlobal !== false}>{f.control === 'plan' ? <ShieldCheckIcon /> : <SlidersHorizontalIcon />}</EntityIcon>
          <div className="min-w-0">
            <p className="m-0">{f.label}</p>
            <p className="m-0 font-mono text-xs text-muted-foreground">{f.key}</p>
            <p className="m-0 mt-0.5 max-w-md text-xs text-muted-foreground">{f.description}</p>
          </div>
        </div>
      ),
    },
    {
      key: 'rule', header: 'Como é decidida',
      render: (f) => (
        <div className="max-w-xs">
          <p className="m-0 text-sm">{f.rule}</p>
          <Badge tone={f.enforcement === 'server' ? 'info' : f.enforcement === 'none' ? 'warning' : 'neutral'}>{f.enforcement === 'server' ? 'Aplicada no servidor' : f.enforcement === 'none' ? 'Sem efeito hoje' : 'Só na interface'}</Badge>
        </div>
      ),
    },
    {
      key: 'global', header: 'Padrão global',
      render: (f) => f.control === 'flag' ? (
        <Switch
          checked={!!f.enabledGlobal}
          disabled={!perms.canWrite || toggle.isPending}
          label={f.enabledGlobal ? 'Ligada' : 'Desligada'}
          onChange={async (value) => {
            if (await confirm({ title: `${value ? 'Ligar' : 'Desligar'} ${f.label} para todos?`, message: 'Vale para os escritórios sem exceção própria. O que cada pessoa pode fazer continua nas permissões do escritório.', confirmLabel: value ? 'Ligar' : 'Desligar' })) toggle.mutate({ key: f.key, enabledGlobal: value });
          }}
        />
      ) : <span className="text-muted-foreground">Definida pelo plano</span>,
    },
    {
      key: 'plans', header: 'Planos',
      render: (f) => {
        // Onboarding, portal do cliente e faturamento não são funções vendidas por plano: a marcação não muda nada.
        if (!PLAN_FUNCTIONS.some((fn) => fn.key === f.key)) return <span className="text-muted-foreground">Não depende do plano</span>;
        const included = f.plans.filter((p) => p.included === true).length;
        const excluded = f.plans.filter((p) => p.included === false).length;
        if (!included && !excluded) return <span className="text-muted-foreground">Nenhum plano define</span>;
        return (
          <Link to={plansPath('functions')} className="text-sm text-foreground no-underline hover:underline">
            Incluída em {included} de {catalog.data?.plansTotal ?? f.plans.length}
            {excluded > 0 && <span className="block text-xs text-muted-foreground">{excluded} plano(s) não incluem</span>}
          </Link>
        );
      },
    },
    {
      key: 'overrides', header: 'Exceções', align: 'right',
      render: (f) => f.control === 'flag'
        ? <Button variant="link" size="inline" onClick={() => setOverrides(f.key)}>{f.overrides.length} escritório(s)</Button>
        : <span className="text-muted-foreground">—</span>,
    },
  ];
  const overridesFeature = items.find((f) => f.key === overrides) ?? null;
  return (
    <>
      <PageHeader
        title="Funcionalidades"
        subtitle="O que cada escritório recebe e por quê. Funcionalidade ligada não dá acesso: o acesso continua nas permissões de cada pessoa."
        actions={perms.canWrite ? <Button variant="outline" onClick={() => setCreating(true)}>Nova chave</Button> : undefined}
      />
      <Toolbar>
        <FilterButton
          title="Filtros do catálogo"
          groups={[{ key: 'situation', title: 'Situação', allLabel: 'Todas', options: [{ value: 'on', label: 'Ligadas no padrão' }, { value: 'off', label: 'Desligadas no padrão' }, { value: 'overrides', label: 'Com exceções' }] }]}
          value={{ situation }}
          onApply={(next) => setSituation(next.situation ?? '')}
        />
        <SearchBox autoComplete="off" inputLabel="Nome ou chave" placeholder="Nome ou chave" value={q} onCommit={setQ} minLength={1} />
        {(!!q || !!situation) && <Button variant="link" size="sm" onClick={() => { setQ(''); setSituation(''); }}>Limpar filtros</Button>}
      </Toolbar>
      <Table
        caption="Catálogo de funcionalidades"
        columns={columns}
        rows={filtered}
        rowKey={(f) => f.key}
        loading={catalog.isLoading}
        error={catalog.isError && !catalog.data ? <ErrorCard error={catalog.error} onRetry={catalog.refetch} /> : undefined}
        empty={<EmptyState compact illustration="filter" title="Nenhuma funcionalidade encontrada" description="Verifique os filtros selecionados." />}
      />
      {catalog.data && <UnknownFlags flags={catalog.data.unknown} />}
      <OverridesDrawer feature={overridesFeature} onClose={() => setOverrides(null)} />
      {creating && <CreateFlagModal onClose={() => setCreating(false)} />}
    </>
  );
}
