import { SearchBox } from '@orvya/ui';
import { collectCursorResults, runIdBatches, settleSelection } from '@/lib/bulkSelection';
import { useAllResultsSelection } from '@/lib/useAllResultsSelection';
import { Tooltip, COLUMN_WIDTH } from '@orvya/ui';
import { usePerms } from '@/lib/auth';
import { ErrorCard } from '@/components/ErrorCard';
import { useDebounced } from '@/lib/useDebounced';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { SavedViewTabs } from '@/modules/views/SavedViewTabs';
import { hideColumns } from '@/modules/views/ColumnsMenu';
import { useHiddenColumns } from '@/modules/views/useListViews';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { usePagedQuery } from '@/lib/usePagedQuery';
import {
  RowMenu,
  Icon,
  BulkBar,
  Button,
  Dropdown,
  EmptyState,
  EntityIcon,
  FilterButton,
  FilterChips,
  IconSetProvider,
  PageHeader,
  Pagination,
  Table,
  TableCount,
  useConfirm,
  useToast,
  type FilterGroup,
  type MenuItem,
} from '@orvya/ui';
import {
  CONTACT_NOTIFICATION_TYPE_LABEL,
  CONTACT_PHONE_TYPE_LABEL,
  type ContactBatchInput,
} from '@orvya/shared';
import { api, errorMessage } from '@/lib/api';
import { ImportModal } from './ImportModal';
import type { ContactListItem, ContactsPage, Phone } from './types';

import { AddActionButton } from '@/components/AddButton';
import { tagFilterGroup, useTags } from '../tags/api';
import { TagChips } from '../tags/TagChips';
import { BulkTagModal } from '../tags/BulkTagModal';
import { CONTACT_KIND_ICONS } from './kindIcons';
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
const NOTIF_TYPE_OPTS = [
  { value: '', label: 'Todas' },
  ...Object.entries(CONTACT_NOTIFICATION_TYPE_LABEL).map(([value, label]) => ({ value, label })),
];
/** Aviso único da ação em lote: do envio ao resultado agregado. */
const BATCH_TOAST = 'contacts-batch';
const contactsCount = (n: number) => `${n} ${n === 1 ? 'contato' : 'contatos'}`;
const BATCH_RUNNING: Record<ContactBatchInput['action'], (n: number) => string> = {
  DELETE: (n) => `Excluindo ${contactsCount(n)}`,

  SET_CLIENT: (n) => `Definindo ${contactsCount(n)} como ${n === 1 ? 'cliente' : 'clientes'}`,
  SET_CONTACT: (n) => `Definindo ${contactsCount(n)} como ${n === 1 ? 'contato' : 'contatos'}`,
};

/** Filtros da lista num único botão (`FilterButton`), como em Processos: um painel com as seções, aplicadas juntas. */
/** Parâmetros da URL que as visões salvas guardam (filtros e busca). */
const CONTACT_VIEW_KEYS = ['q', 'isClient', 'notifications', 'notificationType', 'tagIds', 'mine'];
/** Colunas que a visão pode esconder (o nome fica sempre). */
const CONTACT_COLUMNS = [
  { key: 'kind', label: 'Tipo' },
  { key: 'tags', label: 'Etiquetas' },
  { key: 'phone', label: 'Telefone' },
  { key: 'email', label: 'Email' },
];
const FILTERS: FilterGroup[] = [
  { key: 'isClient', title: 'Tipo', options: CLIENT_OPTS },
  { key: 'notifications', title: 'Notificações', options: NOTIF_OPTS },
  { key: 'notificationType', title: 'Tipo de notificação', options: NOTIF_TYPE_OPTS },
];
type FilterValues = Record<'isClient' | 'notifications' | 'notificationType' | 'tagIds', string>;
/** Só o número, numa linha: o tipo (celular, fixo…) fica na dica, para a linha da lista não crescer. */
const PhoneCell = ({ phone }: { phone?: Phone }) =>
  phone ? (
    <span
      className="whitespace-nowrap"
      title={
        phone.type
          ? (CONTACT_PHONE_TYPE_LABEL[phone.type as keyof typeof CONTACT_PHONE_TYPE_LABEL] ?? phone.type)
          : undefined
      }
    >
      {phone.number}
    </span>
  ) : (
    <>—</>
  );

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
  useEffect(() => {
    if (dq !== (sp.get('q') ?? ''))
      setSp(
        (previous) => {
          const next = new URLSearchParams(previous);
          next.delete('contacts.page');
          if (dq) next.set('q', dq);
          else next.delete('q');
          return next;
        },
        { replace: true },
      );
  }, [dq]);
  const [selected, setSelected] = useState<string[]>([]);
  const [importOpen, setImportOpen] = useState(false);
  /** Contatos que recebem as etiquetas: os selecionados ou só o do botão direito. */
  const [tagging, setTagging] = useState<string[] | null>(null);
  const tags = useTags();
  const tagGroup = tagFilterGroup(tags.data);
  const filterGroups = tagGroup ? [...FILTERS, tagGroup] : FILTERS;

  const isClient = sp.get('isClient') ?? '';
  const notifications = sp.get('notifications') ?? '';
  const notificationType = sp.get('notificationType') ?? '';
  const tagIds = sp.get('tagIds') ?? '';
  // Aba "Meus" das visões: contatos cadastrados por mim.
  const mine = sp.get('mine') === 'true';
  const { hidden } = useHiddenColumns();
  const filterValues: FilterValues = { isClient, notifications, notificationType, tagIds };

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
  useEffect(() => setSelected([]), [dq, isClient, notifications, notificationType, tagIds, mine]);
  const filters = {
    q: urlQuery || undefined,
    isClient: isClient || undefined,
    notifications: notifications || undefined,
    notificationType: notificationType || undefined,
    tagIds: tagIds || undefined,
    mine: mine || undefined,
  };
  const { query, rows, total, data, pagination } = usePagedQuery({
    queryKey: ['contacts', filters],
    queryFn: (page, signal) => api.get<ContactsPage>('/contacts', { ...filters, ...page }, { signal }),
  });
  const allResults = useAllResultsSelection({
    scope: filters,
    selected,
    onChange: setSelected,
    loadAll: (signal) =>
      collectCursorResults(
        (cursor) => api.get<ContactsPage>('/contacts', { ...filters, limit: 50, cursor }, { signal }),
        signal,
      ),
  });
  const totalAll = data?.totalAll ?? 0;
  const hasFilters = !!(dq || isClient || notifications || notificationType || tagIds);

  const batch = useMutation({
    mutationFn: async ({ action, ids }: { action: ContactBatchInput['action']; ids: string[] }) => {
      if (perms.readOnly) throw new Error('Escritório em modo somente leitura.');
      const scope = JSON.stringify(filters);
      const result = await runIdBatches(
        ids,
        100,
        (batchIds) =>
          api.post<{ updated: string[]; failed: { id: string; message: string }[] }>('/contacts/batch', {
            ids: batchIds,
            action,
          }),
        (done, total) => {
          if (done < total)
            toast.loading(`${BATCH_RUNNING[action](total)}… ${done} de ${total}`, { id: BATCH_TOAST });
        },
      );
      return {
        scope,
        total: ids.length,
        updated: result.results.flatMap((item) => item.updated),
        failed: [
          ...result.failed.map((id) => ({ id, message: 'Não foi possível processar este contato.' })),
          ...result.results.flatMap((item) => item.failed),
        ],
      };
    },
    onMutate: ({ action, ids }) =>
      toast.loading(`${BATCH_RUNNING[action](ids.length)}…`, { id: BATCH_TOAST }),
    onSuccess: (result, { action, ids }, id) => {
      if (result.scope === JSON.stringify(filters))
        setSelected(
          settleSelection(
            ids,
            result.failed.map((item) => item.id),
          ),
        );

      qc.invalidateQueries({ queryKey: ['contacts'] });
      const ok = result.updated.length,
        failed = result.failed.length;
      const [one, many, verb] =
        action === 'DELETE'
          ? ['excluído', 'excluídos', 'excluído']
          : ['atualizado', 'atualizados', 'alterado'];
      const description = result.failed[0]?.message;
      if (!failed)
        toast.success(`${ok} ${ok === 1 ? `contato ${one}` : `contatos ${many}`} com sucesso.`, { id });
      else if (ok)
        toast.warning(
          `${ok} de ${result.total} contatos ${many}. ${failed} não ${failed === 1 ? `pôde ser ${verb}` : `puderam ser ${verb}s`}.`,
          { id, description },
        );
      else
        toast.error(
          failed === 1 ? `O contato não foi ${verb}.` : `Nenhum dos ${failed} contatos foi ${verb}.`,
          { id, description },
        );
    },
    onError: (error, _a, id) => toast.error(errorMessage(error), { id }),
  });

  /** Ações em lote; com `row` (botão direito), só as que cabem naquele contato e só nele. */
  const contactActions = (ids: string[], row?: ContactListItem): MenuItem[] => {
    const locked = !!row && row.canEdit === false;
    return [
      {
        label: row ? 'Definir como cliente' : 'Definir como clientes',
        icon: <Icon name="user" />,
        hidden: !!row && (row.isClient || locked),
        onClick: () => batch.mutate({ action: 'SET_CLIENT', ids }),
      },
      {
        label: row ? 'Definir como contato' : 'Definir como contatos',
        icon: <Icon name="user" />,
        hidden: !!row && (!row.isClient || locked),
        onClick: () => batch.mutate({ action: 'SET_CONTACT', ids }),
      },
      { label: 'Etiquetar', icon: <Icon name="tag" />, hidden: locked, onClick: () => setTagging(ids) },
      { separator: true },
      {
        label:
          ids.length > 10
            ? 'Mesclar contatos (no máximo 10)'
            : ids.length < 2
              ? 'Mesclar contatos (ao menos 2)'
              : 'Mesclar contatos',
        icon: <Icon name="code-merge" />,
        hidden: !!row,
        disabled: ids.length < 2 || ids.length > 10 || perms.readOnly,
        onClick: () => navigate(`/app/contacts/merge?ids=${ids.join(',')}`),
      },
      { separator: true },
      {
        label: row ? 'Excluir' : 'Excluir selecionados',
        icon: <Icon name="trash-alt" />,
        danger: true,
        hidden: !!row && row.canDelete === false,
        onClick: async () => {
          if (
            await confirm({
              title: row ? `Excluir ${row.name}?` : `Excluir ${contactsCount(ids.length)}?`,
              message: row
                ? 'Se estiver vinculado a processos ativos, o contato não será excluído.'
                : 'Contatos vinculados a processos ativos não serão excluídos e continuarão selecionados.',
              confirmLabel: 'Excluir',
              danger: true,
            })
          )
            batch.mutate({ action: 'DELETE', ids });
        },
      },
    ];
  };

  return (
    <>
      <PageHeader title="Contatos" />
      <div className="page-toolbar mb-4">
        <FilterButton
          title="Filtros dos contatos"
          groups={filterGroups}
          value={filterValues}
          onApply={setParams}
        />
        <SearchBox
          inputLabel="Buscar contatos"
          value={q}
          onChange={(value) => {
            setQ(value);
            setSelected([]);
          }}
        />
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
        <SavedViewTabs
          inline
          // "+" primeiro no grupo da direita, na linha da pesquisa (16/12/2026; antes, no cabeçalho da página).
          primaryAction={
            <Dropdown
              align="end"
              trigger={(p) => (
                <AddActionButton
                  text="Adicionar"
                  label="Adicionar contato"
                  disabled={perms.readOnly}
                  title={perms.readOnly ? 'Escritório em modo somente leitura' : undefined}
                  {...p}
                />
              )}
              items={[
                {
                  label: 'Adicionar contato',
                  icon: <Icon name="user-plus" />,
                  onClick: () => navigate('/app/contacts/new'),
                },
                {
                  label: 'Importar planilha',
                  icon: <Icon name="file-upload" />,
                  onClick: () => setImportOpen(true),
                },
              ]}
            />
          }
          // "Mais ações" ao lado do "Colunas" (16/12/2026; antes, no cabeçalho e, depois, logo após a pesquisa).
          extraActions={
            <RowMenu
              label="Mais ações dos contatos"
              items={[
                {
                  label: 'Possíveis duplicados',
                  icon: <Icon name="clone" />,
                  onClick: () => navigate('/app/contacts/duplicates'),
                },
                {
                  label: 'Lixeira',
                  icon: <Icon name="trash-alt" />,
                  onClick: () => navigate('/app/trash?type=CONTACT'),
                },
              ]}
            />
          }
          module="CONTACTS"
          keys={CONTACT_VIEW_KEYS}
          pageKey="contacts.page"
          columns={CONTACT_COLUMNS}
          defaults={[
            { id: 'all', label: 'Todos os contatos', params: {} },
            { id: 'mine', label: 'Meus contatos', params: { mine: 'true' } },
          ]}
        />
      </div>
      <FilterChips
        className="-mt-2 mb-4"
        groups={filterGroups}
        value={filterValues}
        onRemove={(key) => setParams({ [key]: '' })}
      />
      {!query.isLoading && !query.isError && hasFilters && <TableCount>{contactsCount(total)}</TableCount>}
      <BulkBar
        count={selected.length}
        onClear={() => setSelected([])}
        total={total}
        onSelectAll={allResults.selectAll}
        selectingAll={allResults.loading}
        disabled={batch.isPending || perms.readOnly || query.isLoading || q !== urlQuery}
        actions={contactActions(selected)}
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
              <Button
                variant="outline"
                icon={<Icon name="file-upload" />}
                onClick={() => setImportOpen(true)}
              >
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
          linkColumnKey="name"
          rowHref={(r) => `/app/contacts/${r.id}/data`}
          loading={query.isLoading || q !== urlQuery}
          error={
            query.isError ? <ErrorCard error={query.error} onRetry={() => query.refetch()} /> : undefined
          }
          selectable={!perms.readOnly && q === urlQuery && !query.isLoading}
          selected={selected}
          onSelectedChange={setSelected}
          selectingAllResults={allResults.loading}
          contextMenu={
            !perms.readOnly && q === urlQuery && !query.isLoading
              ? (r) => (batch.isPending ? [] : contactActions([r.id], r))
              : undefined
          }
          onRowClick={(r) => navigate(`/app/contacts/${r.id}/data`)}
          columns={hideColumns(
            [
              {
                key: 'kind',
                header: 'Tipo',
                width: 64,
                render: (r) => (
                  <Tooltip
                    content={`${r.kind === 'PERSON' ? 'Pessoa física' : 'Pessoa jurídica'} · ${r.isClient ? 'Cliente' : 'Contato'}`}
                  >
                    <span className="inline-flex">
                      {/* Ícones preenchidos ("fill") em cinza escuro no tipo do contato; cliente ou contato fica na dica. */}
                      <IconSetProvider value={CONTACT_KIND_ICONS}>
                        <EntityIcon size="sm" className="text-ink-neutral/75">
                          {r.kind === 'PERSON' ? (
                            <Icon name="user" className="size-3.5!" />
                          ) : (
                            <Icon name="building" className="size-3.5!" />
                          )}
                        </EntityIcon>
                      </IconSetProvider>
                      <span className="sr-only">
                        {r.kind === 'PERSON' ? 'Pessoa física' : 'Pessoa jurídica'},{' '}
                        {r.isClient ? 'cliente' : 'contato'}
                      </span>
                    </span>
                  </Tooltip>
                ),
              },
              {
                key: 'name',
                header: 'Nome',
                render: (r) => (
                  // Nome e apelido na mesma linha, para a lista ficar compacta.
                  <div className="flex min-w-0 items-baseline gap-2">
                    <span className="truncate font-medium text-foreground">{r.name}</span>
                    {r.nickname && (
                      <span className="truncate text-sm text-muted-foreground">{r.nickname}</span>
                    )}
                  </div>
                ),
              },
              {
                key: 'tags',
                header: 'Etiquetas',
                width: COLUMN_WIDTH.secondary,
                hideBelow: 'lg',
                render: (r) => <TagChips tags={r.tags} max={2} />,
              },
              {
                key: 'phone',
                header: 'Telefone',
                width: COLUMN_WIDTH.code,
                render: (r) => <PhoneCell phone={r.phones[0]} />,
              },
              {
                key: 'email',
                width: '26%',
                header: 'Email',
                // Sem quebra no meio do endereço (a célula da tabela quebra em qualquer ponto): trunca com
                // reticências e o endereço completo fica na dica, para ler e conferir sem abrir o contato.
                render: (r) => {
                  const address = r.emails[0]?.address;
                  return address ? (
                    <span className="block truncate" title={address}>
                      {address}
                    </span>
                  ) : (
                    '—'
                  );
                },
              },
            ],
            hidden,
          )}
          empty={<EmptyState compact filtered title="Nenhum contato encontrado" />}
        />
      )}
      <Pagination {...pagination} />
      {importOpen && <ImportModal onClose={() => setImportOpen(false)} />}
      {tagging && (
        <BulkTagModal
          entity="CONTACT"
          ids={tagging}
          tagsOf={(id) => [...rows, ...allResults.rows].find((row) => row.id === id)?.tags}
          onClose={() => setTagging(null)}
          onDone={(failed) => setSelected(settleSelection(tagging, failed))}
        />
      )}
    </>
  );
}
