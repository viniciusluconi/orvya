import { SearchBox } from '@orvya/ui';
import { collectCursorResults, runIdBatches } from '@/lib/bulkSelection';
import { useAllResultsSelection } from '@/lib/useAllResultsSelection';
import { usePerms } from '@/lib/auth';
import { ErrorCard } from '@/components/ErrorCard';
import { useDebounced } from '@/lib/useDebounced';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { usePagedQuery } from '@/lib/usePagedQuery';
import { Icon, Avatar, Badge, BulkBar, Button, Checkbox, Dropdown, EmptyState, FilterButton, FilterChips, IconButton, PageTitle, Pagination, Skeleton, useConfirm, useToast, type FilterGroup } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { CONTACT_NOTIFICATION_TYPE_LABEL, CONTACT_PHONE_TYPE_LABEL, type ContactBatchInput } from '@orvya/shared';
import { api, errorMessage } from '@/lib/api';
import { ImportModal } from './ImportModal';
import { date } from '@/lib/format';
import { docLabel, emailTypeLabel, phoneLabel, type ContactListItem, type ContactsPage, type Phone } from './types';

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

/** Filtros da lista num único botão (`FilterButton`), como em Processos: um painel com as seções, aplicadas juntas. */
const FILTERS: FilterGroup[] = [
  { key: 'isClient', title: 'Tipo', options: CLIENT_OPTS },
  { key: 'notifications', title: 'Notificações', options: NOTIF_OPTS },
  { key: 'notificationType', title: 'Tipo de notificação', options: NOTIF_TYPE_OPTS },
];
type FilterValues = Record<'isClient' | 'notifications' | 'notificationType', string>;
/** Telefone principal com o tipo ("(11) 98765-4321 · Celular"), como na linha de dados do cartão. */
const phoneShort = (phone?: Phone) =>
  phone ? `${phone.number}${phone.type ? ` · ${CONTACT_PHONE_TYPE_LABEL[phone.type as keyof typeof CONTACT_PHONE_TYPE_LABEL] ?? phone.type}` : ''}` : null;

/** Traço vertical entre os dados da segunda linha do cartão. */
const Sep = () => <span aria-hidden className="h-3 w-px shrink-0 bg-border" />;

/**
 * Cartão do contato (padrão do módulo Contatos do Chatwoot): avatar com a seleção por cima, nome com o perfil e o
 * apelido, uma linha de dados separados por traços e o link "Ver detalhes". A seta abre os dados do cadastro e as ações.
 */
function ContactCard({
  c, selectable, selected, onSelect, expanded, onToggle, readOnly, onDelete,
}: {
  c: ContactListItem;
  selectable: boolean;
  selected: boolean;
  onSelect: (value: boolean) => void;
  expanded: boolean;
  onToggle: () => void;
  readOnly: boolean;
  onDelete: () => void;
}) {
  const href = `/app/contacts/${c.id}/data`;
  const kind = c.kind === 'PERSON' ? 'Pessoa física' : 'Pessoa jurídica';
  const doc = docLabel(c.documents);
  const meta = [c.emails[0]?.address, phoneShort(c.phones[0]), kind].filter(Boolean) as string[];
  const panel = `contact-card-${c.id}`;
  return (
    <li
      data-slot="contact-card"
      aria-label={c.name}
      className={cn('group/card overflow-hidden rounded-xl border border-border bg-card dark:border-ink-neutral/10', selected && 'bg-list-selected')}
    >
      <div className="flex items-center gap-3 px-4 py-4 sm:gap-4 sm:px-6 sm:py-5">
        <div className="relative shrink-0">
          <Avatar name={c.name} decorative tooltip={false} size="lg" className="size-[42px] data-[size=lg]:size-[42px]" />
          {selectable && (
            <div
              className={cn(
                'absolute inset-0 flex items-center justify-center rounded-full border border-border bg-card/70 backdrop-blur-[2px] transition-opacity',
                selected ? 'opacity-100' : 'opacity-0 group-hover/card:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100',
              )}
            >
              <Checkbox aria-label={`Selecionar ${c.name}`} checked={selected} onCheckedChange={(value) => onSelect(value === true)} />
            </div>
          )}
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <Link to={href} className="min-w-0 truncate text-base font-medium text-foreground no-underline hover:underline">{c.name}</Link>
            <Badge tone={c.isClient ? 'info' : 'neutral'}>{c.isClient ? 'Cliente' : 'Contato'}</Badge>
            {c.nickname && (
              <span className="inline-flex min-w-0 items-center gap-1 text-sm text-muted-foreground">
                <Icon name={c.kind === 'PERSON' ? 'user' : 'building'} className="size-3.5 shrink-0" />
                <span className="truncate">{c.nickname}</span>
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
            {meta.map((item, index) => (
              <span key={index} className="contents">
                {index > 0 && <Sep />}
                <span className="max-w-72 truncate" title={item}>{item}</span>
              </span>
            ))}
            {c.notificationsCount > 0 && (
              <>
                <Sep />
                <span className="inline-flex items-center gap-1">
                  <Icon name="bell" className="size-3.5" />
                  {c.notificationsCount} {c.notificationsCount === 1 ? 'notificação' : 'notificações'}
                </span>
              </>
            )}
            <Sep />
            <Link to={href} className="text-xs font-medium text-primary-text no-underline hover:text-primary-text-hover hover:underline" aria-label={`Ver detalhes de ${c.name}`}>
              Ver detalhes
            </Link>
          </div>
        </div>
        <IconButton
          label={expanded ? `Recolher ${c.name}` : `Expandir ${c.name}`}
          variant="ghost"
          size="icon-sm"
          aria-expanded={expanded}
          aria-controls={panel}
          onClick={onToggle}
        >
          <Icon name="angle-down" className={cn('transition-transform duration-200', expanded && 'rotate-180')} />
        </IconButton>
      </div>
      {expanded && (
        <div id={panel}>
          <div className="flex flex-col gap-5 border-t border-border px-4 py-5 sm:px-6">
            <dl className="m-0 grid grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-x-6 gap-y-4">
              <div className="flex flex-col gap-0.5"><dt className="text-[13px] text-muted-foreground">{c.kind === 'PERSON' ? 'CPF' : 'CNPJ'}</dt><dd className="m-0 text-sm text-foreground">{doc || '—'}</dd></div>
              <div className="flex flex-col gap-0.5">
                <dt className="text-[13px] text-muted-foreground">Telefone</dt>
                <dd className="m-0 flex flex-col text-sm text-foreground">{c.phones.length ? c.phones.map((p, i) => <span key={i}>{phoneLabel(p)}</span>) : '—'}</dd>
              </div>
              <div className="flex flex-col gap-0.5">
                <dt className="text-[13px] text-muted-foreground">Email</dt>
                <dd className="m-0 flex min-w-0 flex-col text-sm text-foreground">
                  {c.emails.length ? c.emails.map((e, i) => <span key={i} className="truncate"><a href={`mailto:${e.address}`}>{e.address}</a> <span className="text-muted-foreground">{emailTypeLabel(e.type)}</span></span>) : '—'}
                </dd>
              </div>
              <div className="flex flex-col gap-0.5"><dt className="text-[13px] text-muted-foreground">Criado em</dt><dd className="m-0 text-sm text-foreground">{date(c.createdAt) || '—'}</dd></div>
            </dl>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" asChild><Link to={href} className="no-underline">Abrir cadastro</Link></Button>
              {!readOnly && c.canEdit !== false && <Button size="sm" variant="secondary" asChild><Link to={`/app/contacts/${c.id}/edit`} className="no-underline">Editar</Link></Button>}
              <Button size="sm" variant="secondary" asChild>
                <Link to={`/app/contacts/${c.id}/notifications`} className="no-underline">
                  Notificações{c.notificationsCount ? ` (${c.notificationsCount})` : ''}
                </Link>
              </Button>
            </div>
          </div>
          {!readOnly && c.canDelete !== false && (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-4 sm:px-6">
              <div className="flex min-w-0 flex-col gap-1">
                <span className="text-sm font-medium text-foreground">Excluir contato</span>
                <span className="text-[13px] text-muted-foreground">Contatos vinculados a processos ativos não podem ser excluídos.</span>
              </div>
              <Button size="sm" variant="destructive" onClick={onDelete}>Excluir</Button>
            </div>
          )}
        </div>
      )}
    </li>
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
  const [expanded, setExpanded] = useState<string | null>(null);

  const isClient = sp.get('isClient') ?? '';
  const notifications = sp.get('notifications') ?? '';
  const notificationType = sp.get('notificationType') ?? '';
  const filterValues: FilterValues = { isClient, notifications, notificationType };

  const setParams = (patch: Partial<Record<string, string>>) => {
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

  const selectable = !perms.readOnly && q === urlQuery && !query.isLoading;
  const pageIds = rows.map((r) => r.id);
  const pageSelected = pageIds.filter((rowId) => selected.includes(rowId)).length;
  const togglePage = (value: boolean) =>
    setSelected(value ? [...new Set([...selected, ...pageIds])] : selected.filter((rowId) => !pageIds.includes(rowId)));
  const loading = query.isLoading || q !== urlQuery;
  const addMenu = (
    <Dropdown
      align="end"
      trigger={(p) => (
        <AddActionButton text="Adicionar" label="Adicionar contato" disabled={perms.readOnly} title={perms.readOnly ? 'Escritório em modo somente leitura' : undefined} {...p} />
      )}
      items={[
        { label: 'Adicionar contato', icon: <Icon name="user-plus" />, onClick: () => navigate('/app/contacts/new') },
        { label: 'Importar planilha', icon: <Icon name="file-upload" />, onClick: () => setImportOpen(true) },
      ]}
    />
  );

  return (
    <div className="mx-auto w-full max-w-5xl">
      {/* Cabeçalho no padrão do Chatwoot: título à esquerda; busca, filtros e a ação principal à direita. */}
      <div data-slot="page-header" className="mb-6 flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <PageTitle className="text-xl leading-7 font-medium">Contatos</PageTitle>
        <div className="page-toolbar ml-auto justify-end gap-2 sm:gap-4">
          <SearchBox
            className="w-60 max-sm:flex-1"
            inputLabel="Buscar contatos"
            value={q}
            onChange={(value) => {
              setQ(value);
              setSelected([]);
            }}
          />
          <FilterButton title="Filtros dos contatos" groups={FILTERS} value={filterValues} onApply={setParams} />
          <span aria-hidden className="h-4 w-px bg-border max-sm:hidden" />
          {addMenu}
        </div>
      </div>
      {hasFilters && (
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <FilterChips groups={FILTERS} value={filterValues} onRemove={(key) => setParams({ [key]: '' })} />
          {(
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
      )}
      <BulkBar
        count={selected.length}
        onClear={() => setSelected([])}
        total={total}
        onSelectAll={allResults.selectAll}
        selectingAll={allResults.loading}
        disabled={batch.isPending || perms.readOnly || query.isLoading || q !== urlQuery}
        actions={[

          { label: 'Definir como clientes', icon: <Icon name="user" />, onClick: () => batch.mutate('SET_CLIENT') },
          { label: 'Definir como contatos', icon: <Icon name="user" />, onClick: () => batch.mutate('SET_CONTACT') },
          { separator: true },
          {
            label: selected.length > 10 ? 'Mesclar contatos (no máximo 10)' : selected.length < 2 ? 'Mesclar contatos (ao menos 2)' : 'Mesclar contatos',
            icon: <Icon name="code-merge" />,
            disabled: selected.length < 2 || selected.length > 10 || perms.readOnly,
            onClick: () => navigate(`/app/contacts/merge?ids=${selected.join(',')}`),
          },
          { separator: true },
          { label: 'Excluir selecionados', icon: <Icon name="trash-alt" />, danger: true, onClick: async () => {
            if (await confirm({ title: `Excluir ${contactsCount(selected.length)}?`, message: 'Contatos vinculados a processos ativos não serão excluídos e continuarão selecionados.', confirmLabel: 'Excluir', danger: true })) batch.mutate('DELETE');
          } },
        ]}
      />
      {!query.isLoading && !query.isError && totalAll === 0 && !hasFilters ? (
        <EmptyState
          illustration="contacts"
          title="Organize seus clientes e contatos"
          description="Cadastre clientes, partes contrárias e parceiros."
          action={
            <div className="row" style={{ justifyContent: 'center' }}>
              <Button icon={<Icon name="plus" />} onClick={() => navigate('/app/contacts/new')}>
                Adicionar contato
              </Button>
              <Button variant="outline" icon={<Icon name="file-upload" />} onClick={() => setImportOpen(true)}>
                Importar planilha
              </Button>
            </div>
          }
        />
      ) : query.isError ? (
        <ErrorCard error={query.error} onRetry={() => query.refetch()} />
      ) : loading ? (
        <div className="flex flex-col gap-4" role="status" aria-label="Carregando contatos">
          <Skeleton height={84} count={5} />
        </div>
      ) : rows.length === 0 ? (
        <EmptyState compact filtered title="Nenhum contato encontrado" />
      ) : (
        <>
          <div className="mb-3 flex min-h-8 items-center gap-3 px-1 text-sm text-muted-foreground">
            {selectable && (
              <Checkbox
                aria-label="Selecionar todos os contatos desta página"
                checked={pageSelected > 0 && pageSelected === pageIds.length}
                indeterminate={pageSelected > 0 && pageSelected < pageIds.length}
                onCheckedChange={(value) => togglePage(value === true)}
              />
            )}
            <span>{contactsCount(total)}</span>
          </div>
          <ul aria-label="Contatos do escritório" className="m-0 flex list-none flex-col gap-4 p-0">
            {rows.map((r) => (
              <ContactCard
                key={r.id}
                c={r}
                selectable={selectable}
                selected={selected.includes(r.id)}
                onSelect={(value) => setSelected(value ? [...selected, r.id] : selected.filter((rowId) => rowId !== r.id))}
                expanded={expanded === r.id}
                onToggle={() => setExpanded(expanded === r.id ? null : r.id)}
                readOnly={perms.readOnly}
                onDelete={() => void remove(r)}
              />
            ))}
          </ul>
        </>
      )}
      <div className="mt-4">
        <Pagination {...pagination} />
      </div>
      {importOpen && <ImportModal onClose={() => setImportOpen(false)} />}
    </div>
  );
}
