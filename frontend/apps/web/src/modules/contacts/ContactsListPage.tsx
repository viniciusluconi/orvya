import { SearchBox } from '@orvya/ui';
import { collectCursorResults, runIdBatches } from '@/lib/bulkSelection';
import { useAllResultsSelection } from '@/lib/useAllResultsSelection';
import { Tooltip, COLUMN_WIDTH } from '@orvya/ui';
import { usePerms } from '@/lib/auth';
import { ErrorCard } from '@/components/ErrorCard';
import { useDebounced } from '@/lib/useDebounced';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { usePagedQuery } from '@/lib/usePagedQuery';
import { Icon, BulkBar, Button, Chip, Dropdown, EmptyState, FilterPanel, FilterSection, IconButton, PageHeader, Pagination, Popover, RadioGroup, Sub, Table, TableCount, useConfirm, useToast } from '@orvya/ui';
import { CONTACT_NOTIFICATION_TYPE_LABEL, type ContactBatchInput } from '@orvya/shared';
import { api, errorMessage } from '@/lib/api';
import { ImportModal } from './ImportModal';
import { phoneLabel, type ContactListItem, type ContactsPage } from './types';
import { cn } from '@orvya/ui/lib/utils';

import { AddActionButton } from '@/components/AddButton';
const CLIENT_OPTS = [
  { value: '', label: 'Todos' },
  { value: 'true', label: 'Cliente' },
  { value: 'false', label: 'Contato' },
];
const NOTIF_OPTS = [
  { value: '', label: 'Todos' },
  { value: 'WITH', label: 'Com notificação' },
  { value: 'WITHOUT', label: 'Sem notificação' },
];
const NOTIF_TYPE_OPTS = [{ value: '', label: 'Todas' }, ...Object.entries(CONTACT_NOTIFICATION_TYPE_LABEL).map(([value, label]) => ({ value, label }))];
/** Aviso único da ação em lote: do envio ao resultado agregado. */
const BATCH_TOAST = 'contacts-batch';
const contactsCount = (n: number) => `${n} ${n === 1 ? 'contato' : 'contatos'}`;
const BATCH_RUNNING: Record<ContactBatchInput['action'], (n: number) => string> = {
  DELETE: (n) => `Excluindo ${contactsCount(n)}`,

  SET_CLIENT: (n) => `Definindo ${contactsCount(n)} como ${n === 1 ? 'cliente' : 'clientes'}`,
  SET_CONTACT: (n) => `Definindo ${contactsCount(n)} como ${n === 1 ? 'contato' : 'contatos'}`,
};

/** Filtros da lista num único botão, como em Processos: um painel com as seções, aplicadas juntas. */
const FILTERS = [
  { key: 'isClient', title: 'Tipo', options: CLIENT_OPTS },
  { key: 'notifications', title: 'Notificações', options: NOTIF_OPTS },
  { key: 'notificationType', title: 'Tipo de notificação', options: NOTIF_TYPE_OPTS },
] as const;
type FilterKey = (typeof FILTERS)[number]['key'];
type FilterValues = Record<FilterKey, string>;

function ContactFilters({ value, onCancel, onApply }: { value: FilterValues; onCancel: () => void; onApply: (next: FilterValues) => void }) {
  const [draft, setDraft] = useState(value);
  return (
    <FilterPanel onCancel={onCancel} onApply={() => onApply(draft)}>
      {FILTERS.map((filter) => (
        <FilterSection key={filter.key} title={filter.title}>
          <RadioGroup
            ariaLabel={filter.title}
            value={draft[filter.key]}
            options={[...filter.options]}
            onChange={(v) => setDraft({ ...draft, [filter.key]: v })}
          />
        </FilterSection>
      ))}
    </FilterPanel>
  );
}

/** Lista de contatos (doc 01 §3.7). */
export default function ContactsListPage() {
  const navigate = useNavigate();
  const perms = usePerms();
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const [sp, setSp] = useSearchParams();
  const [q, setQ] = useState(sp.get('q') ?? '');
  const dq = useDebounced(q);
  const urlQuery = sp.get('q') ?? '';
  useEffect(() => setQ(urlQuery), [urlQuery]);
  useEffect(() => { if (dq !== (sp.get('q') ?? '')) setSp((previous) => { const next = new URLSearchParams(previous); next.delete('contacts.page'); if (dq) next.set('q', dq); else next.delete('q'); return next; }, { replace: true }); }, [dq]);
  const [selected, setSelected] = useState<string[]>([]);
  const [importOpen, setImportOpen] = useState(false);

  const isClient = sp.get('isClient') ?? '';
  const notifications = sp.get('notifications') ?? '';
  const notificationType = sp.get('notificationType') ?? '';
  const filterValues: FilterValues = { isClient, notifications, notificationType };
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filtersRef = useRef<HTMLButtonElement>(null);

  const setParams = (patch: Partial<FilterValues>) => {
    const n = new URLSearchParams(sp);
    n.delete('contacts.page');
    // Leva junto a busca ainda em espera: o envio atrasado dela partiria da URL antiga e apagaria este filtro.
    if (q) n.set('q', q);
    else n.delete('q');
    for (const [k, v] of Object.entries(patch)) {
      if (v) n.set(k, v);
      else n.delete(k);
    }
    setSp(n, { replace: true });
    setSelected([]);
  };
  // Filtros aplicados: contam no botão e viram etiquetas removíveis abaixo da busca.
  const activeFilters = FILTERS.flatMap((filter) => {
    const option = filter.options.find((o) => o.value === filterValues[filter.key]);
    return filterValues[filter.key] && option ? [{ key: filter.key, label: `${filter.title}: ${option.label}` }] : [];
  });

  useEffect(() => setSelected([]), [dq, isClient, notifications, notificationType]);
  const filters = { q: urlQuery || undefined, isClient: isClient || undefined, notifications: notifications || undefined, notificationType: notificationType || undefined };
  const { query, rows, total, data, pagination } = usePagedQuery({
    queryKey: ['contacts', filters],
    queryFn: (page, signal) => api.get<ContactsPage>('/contacts', { ...filters, ...page }, { signal }),
  });
  const allResults = useAllResultsSelection({
    scope: filters, selected, onChange: setSelected,
    loadAll: (signal) => collectCursorResults((cursor) => api.get<ContactsPage>('/contacts', { ...filters, limit: 50, cursor }, { signal }), signal),
  });
  const totalAll = data?.totalAll ?? 0;
  const hasFilters = !!(dq || isClient || notifications || notificationType);

  const del = useMutation({
    mutationFn: (id: string) => api.del(`/contacts/${id}`),
    onMutate: () => toast.loading('Excluindo contato…'),
    onSuccess: (_r, _v, id) => {
      toast.success('O contato foi excluído.', { id });
      qc.invalidateQueries({ queryKey: ['contacts'] });
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });

  const batch = useMutation({
    mutationFn: async (action: ContactBatchInput['action']) => {
      if (perms.readOnly) throw new Error('Escritório em modo somente leitura.');
      const scope = JSON.stringify(filters);
      const ids = [...selected];
      const result = await runIdBatches(ids, 100, batchIds => api.post<{ updated: string[]; failed: { id: string; message: string }[] }>('/contacts/batch', { ids: batchIds, action }),
        (done, total) => { if (done < total) toast.loading(`${BATCH_RUNNING[action](total)}… ${done} de ${total}`, { id: BATCH_TOAST }); });
      return { scope, total: ids.length, updated: result.results.flatMap(item => item.updated), failed: [...result.failed.map(id => ({ id, message: 'Não foi possível processar este contato.' })), ...result.results.flatMap(item => item.failed)] };
    },
    onMutate: action => toast.loading(`${BATCH_RUNNING[action](selected.length)}…`, { id: BATCH_TOAST }),
    onSuccess: (result, action, id) => {
      if (result.scope === JSON.stringify(filters)) setSelected(result.failed.map(item => item.id));

      qc.invalidateQueries({ queryKey: ['contacts'] });
      const ok = result.updated.length, failed = result.failed.length;
      const [one, many, verb] = action === 'DELETE' ? ['excluído', 'excluídos', 'excluído'] : ['atualizado', 'atualizados', 'alterado'];
      const description = result.failed[0]?.message;
      if (!failed) toast.success(`${ok} ${ok === 1 ? `contato ${one}` : `contatos ${many}`} com sucesso.`, { id });
      else if (ok) toast.warning(`${ok} de ${result.total} contatos ${many}. ${failed} não ${failed === 1 ? `pôde ser ${verb}` : `puderam ser ${verb}s`}.`, { id, description });
      else toast.error(failed === 1 ? `O contato não foi ${verb}.` : `Nenhum dos ${failed} contatos foi ${verb}.`, { id, description });
    },
    onError: (error, _a, id) => toast.error(errorMessage(error), { id }),
  });

  const remove = async (c: ContactListItem) => {
    if (await confirm({ title: 'Excluir contato', message: `Confirma a exclusão do contato ${c.name}?`, confirmLabel: 'Excluir', danger: true })) del.mutate(c.id);
  };

  return (
    <>
      <PageHeader
        title="Contatos"
        actions={
          <Dropdown
            align="end"
            trigger={(p) => (
              <AddActionButton text="Adicionar" label="Adicionar contato" disabled={perms.readOnly} title={perms.readOnly ? 'Escritório em modo somente leitura' : undefined} {...p} />
            )}
            items={[
              { label: 'Adicionar contato', icon: <Icon name="person_add" size={16} />, onClick: () => navigate('/app/contacts/new') },
              { label: 'Importar planilha', icon: <Icon name="upload_file" size={16} />, onClick: () => setImportOpen(true) },
            ]}
          />
        }
      />
      <div className="page-toolbar mb-4">
        <Button
          variant="filter"
          ref={filtersRef}
          aria-expanded={filtersOpen}
          onClick={() => setFiltersOpen((open) => !open)}
        >
          {activeFilters.length ? `Filtrar (${activeFilters.length})` : 'Filtrar'}
          <Icon name="keyboard_arrow_down" size={14} />
        </Button>
        <Popover variant="filter" anchor={filtersRef} open={filtersOpen} onClose={() => setFiltersOpen(false)}>
          <ContactFilters
            value={filterValues}
            onCancel={() => setFiltersOpen(false)}
            onApply={(next) => {
              setParams(next);
              setFiltersOpen(false);
            }}
          />
        </Popover>
        <SearchBox inputLabel="Buscar contatos" value={q} onChange={(value) => {
              setQ(value);
              setSelected([]);
            }} />
        {hasFilters && (
          <Button
            variant="link"
            size="sm"
            onClick={() => {
              setQ('');
              setSp(new URLSearchParams(), { replace: true });
            }}
          >
            Limpar filtros
          </Button>
        )}
      </div>
      {activeFilters.length > 0 && (
        <div className="-mt-2 mb-4 flex flex-wrap gap-2">
          {activeFilters.map((filter) => (
            <Chip key={filter.key} filter onRemove={() => setParams({ [filter.key]: '' })}>
              {filter.label}
            </Chip>
          ))}
        </div>
      )}
      {!query.isLoading && !query.isError && hasFilters && <TableCount>{total} contato(s)</TableCount>}
      <BulkBar
        count={selected.length}
        onClear={() => setSelected([])}
        total={total}
        onSelectAll={allResults.selectAll}
        selectingAll={allResults.loading}
        disabled={batch.isPending || perms.readOnly || query.isLoading || q !== urlQuery}
        actions={[

          { label: 'Definir como clientes', icon: <Icon name="person" size={16} />, onClick: () => batch.mutate('SET_CLIENT') },
          { label: 'Definir como contatos', icon: <Icon name="person" size={16} />, onClick: () => batch.mutate('SET_CONTACT') },
          { separator: true },
          {
            label: selected.length > 10 ? 'Mesclar contatos (no máximo 10)' : selected.length < 2 ? 'Mesclar contatos (ao menos 2)' : 'Mesclar contatos',
            icon: <Icon name="merge" size={16} />,
            disabled: selected.length < 2 || selected.length > 10 || perms.readOnly,
            onClick: () => navigate(`/app/contacts/merge?ids=${selected.join(',')}`),
          },
          { separator: true },
          { label: 'Excluir selecionados', icon: <Icon name="delete" size={16} />, danger: true, onClick: async () => {
            if (await confirm({ title: `Excluir ${selected.length} contato(s)?`, message: 'Contatos vinculados a processos ativos não serão excluídos e continuarão selecionados.', confirmLabel: 'Excluir', danger: true })) batch.mutate('DELETE');
          } },
        ]}
      />
      {!query.isLoading && !query.isError && totalAll === 0 && !hasFilters ? (
        <EmptyState
          illustration="contacts"
          title="Organize seus clientes e contatos"
          description="Cadastre clientes, partes contrárias e parceiros para vinculá-los aos processos, atendimentos e ao financeiro."
          action={
            <div className="row" style={{ justifyContent: 'center' }}>
              <Button icon={<Icon name="add" size={16} />} onClick={() => navigate('/app/contacts/new')}>
                Adicionar contato
              </Button>
              <Button variant="outline" icon={<Icon name="upload_file" size={16} />} onClick={() => setImportOpen(true)}>
                Importar planilha
              </Button>
            </div>
          }
        />
      ) : (
        <Table<ContactListItem>
          rows={rows}
          rowKey={(r) => r.id}
          getRowLabel={(r) => r.name}
          caption="Contatos do escritório"
          renderRowLink={(row, children) => <Link to={`/app/contacts/${row.id}/data`}>{children}</Link>}
          linkColumnKey="name" rowHref={(r) => `/app/contacts/${r.id}/data`}
          loading={query.isLoading || q !== urlQuery} error={query.isError ? <ErrorCard error={query.error} onRetry={() => query.refetch()} /> : undefined}
          selectable={!perms.readOnly && q === urlQuery && !query.isLoading}
          selected={selected}
          onSelectedChange={setSelected}
          selectingAllResults={allResults.loading}
          onRowClick={(r) => navigate(`/app/contacts/${r.id}/data`)}
          columns={[
            {
              key: 'kind',
              header: 'Tipo',
              width: 64,
              render: (r) => (
                <Tooltip content={`${r.kind === 'PERSON' ? 'Pessoa física' : 'Pessoa jurídica'} · ${r.isClient ? 'Cliente' : 'Contato'}`}><span className={cn('inline-flex size-7 items-center justify-center rounded-full', r.isClient ? 'bg-accent text-primary-text' : 'bg-muted text-muted-foreground')}>
                  {r.kind === 'PERSON' ? <Icon name="person" size={14} /> : <Icon name="apartment" size={14} />}
                  <span className="sr-only">{r.isClient ? 'Cliente' : 'Contato'}</span>
                </span></Tooltip>
              ),
            },
            {
              key: 'name',
              header: 'Nome',
              render: (r) => (
                <div>
                  <div className="font-normal text-foreground">{r.name}</div>
                  {r.nickname && <Sub>{r.nickname}</Sub>}
                </div>
              ),
            },
            { key: 'phone', header: 'Telefone', width: COLUMN_WIDTH.code, render: (r) => (r.phones[0] ? phoneLabel(r.phones[0]) : <span className="muted">Nenhum telefone</span>) },
            { key: 'email', header: 'Email', render: (r) => r.emails[0]?.address ?? <span className="muted">Nenhum email</span> },

          ]}
          actions={(r) => (
            <>
              <IconButton label={r.notificationsCount ? `Notificações (${r.notificationsCount})` : 'Notificações'} variant="ghost" onClick={() => navigate(`/app/contacts/${r.id}/notifications`)} size="icon-sm">
                <Icon name="notifications" size={16} color={r.notificationsCount ? 'var(--primary-text)' : undefined} />
              </IconButton>
              <IconButton disabled={perms.readOnly || !r.canEdit} label="Editar" variant="ghost" onClick={() => navigate(`/app/contacts/${r.id}/edit`)} size="icon-sm">
                <Icon name="edit" size={16} />
              </IconButton>
              <IconButton disabled={perms.readOnly || !r.canDelete} label="Excluir" variant="ghost" onClick={() => remove(r)} size="icon-sm">
                <Icon name="delete" size={16} />
              </IconButton>
            </>
          )}
          empty={<EmptyState compact illustration="filter" title="Nenhum contato encontrado" description="Verifique os filtros selecionados." />}
        />
      )}
      <Pagination {...pagination} />
      {importOpen && <ImportModal onClose={() => setImportOpen(false)} />}

    </>
  );
}
