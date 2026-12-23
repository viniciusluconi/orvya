import { openDocument, viewDocument } from './openDocument';
import { collectCursorResults, runBulkItems, runIdBatches, settleSelection } from '@/lib/bulkSelection';
import { useAllResultsSelection } from '@/lib/useAllResultsSelection';
import { ErrorCard } from '@/components/ErrorCard';
import { DocumentList } from './DocumentList';
import { useDebounced } from '@/lib/useDebounced';
import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { usePagedQuery } from '@/lib/usePagedQuery';
import {
  Icon,
  Autocomplete,
  BulkBar,
  Button,
  Chip,
  DateInput,
  Dropdown,
  EmptyState,
  FilterButton,
  FilterChips,
  FilterPanel,
  FilterSection,
  Modal,
  PageHeader,
  Pagination,
  RowMenu,
  SearchField,
  Select,
  TableCount,
  useConfirm,
  useToast,
  type AcOption,
  ModalActions,
  type MenuItem,
} from '@orvya/ui';
import { DOCUMENT_KIND_LABEL, type DocumentBatchInput } from '@orvya/shared';
import { usePerms } from '@/lib/auth';
import { useQuickAdd } from '@/app/quickAdd';
import { api, errorMessage } from '@/lib/api';
import { date, plural } from '@/lib/format';
import { suggest, useMembers } from '@/lib/lookups';
import type { DocumentItem } from './types';

import { AddActionButton } from '@/components/AddButton';
/** Aviso único da ação em lote: do envio ao resultado agregado. */
const BATCH_TOAST = 'documents-batch';
const docs = (n: number) => `${n} ${n === 1 ? 'documento' : 'documentos'}`;
/** Texto em andamento e resultado (singular, plural) de cada ação em lote. */
const BATCH_TEXT: Record<DocumentBatchInput['action'], [(n: number) => string, string, string]> = {
  DELETE: [(n) => `Excluindo ${docs(n)}`, 'excluído', 'excluídos'],
  RESPONSIBLE: [(n) => `Alterando o responsável de ${docs(n)}`, 'atualizado', 'atualizados'],

  SHARE: [(n) => `Compartilhando ${docs(n)} com os clientes`, 'compartilhado', 'compartilhados'],
  UNSHARE: [(n) => `Ocultando ${docs(n)} dos clientes`, 'ocultado', 'ocultados'],
};

/** O que falta para o documento compartilhado chegar ao cliente. */
const UNSEEN_HELP =
  'Vincule o documento a um cliente, ou a um processo dele, e libere o acesso dele ao portal em Configurações › Acesso › Clientes.';

export { openDocument } from './openDocument';

const KIND_OPTIONS = Object.entries(DOCUMENT_KIND_LABEL).map(([value, label]) => ({ value, label }));
/** "de 01/11/2026 a 30/11/2026", "a partir de …" ou "até …". */
const periodText = (from: string | null, to: string | null) =>
  from && to ? `de ${date(from)} a ${date(to)}` : from ? `a partir de ${date(from)}` : `até ${date(to)}`;

interface DocumentFilters {
  period: 'created' | 'updated';
  from: string | null;
  to: string | null;
  responsibleId: string;
  client: AcOption | null;
  matter: AcOption | null;
  kind: string;
}

/** Painel único dos filtros dos documentos: período, responsável, cliente, processo ou atendimento e origem, aplicados juntos. */
function DocumentFiltersPanel({
  value,
  members,
  onApply,
  onCancel,
}: {
  value: DocumentFilters;
  members: { value: string; label: string }[];
  onApply: (next: DocumentFilters) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState(value);
  const set = (patch: Partial<DocumentFilters>) => setDraft((current) => ({ ...current, ...patch }));
  return (
    <FilterPanel className="w-[600px]" onCancel={onCancel} onApply={() => onApply(draft)}>
      <FilterSection title="Período">
        <div className="grid grid-cols-3 gap-2 max-sm:grid-cols-1">
          <Select
            aria-label="Tipo de período"
            value={draft.period}
            onChange={(e) => set({ period: e.target.value as DocumentFilters['period'] })}
            options={[
              { value: 'created', label: 'Criados entre' },
              { value: 'updated', label: 'Atualizados entre' },
            ]}
          />
          <DateInput
            aria-label="Data inicial"
            placeholder="De"
            value={draft.from}
            onChange={(from) => set({ from })}
          />
          <DateInput
            aria-label="Data final"
            placeholder="Até"
            value={draft.to}
            onChange={(to) => set({ to })}
          />
        </div>
      </FilterSection>
      <div className="grid grid-cols-2 items-start gap-3 max-sm:grid-cols-1">
        <FilterSection title="Responsável">
          <Select
            aria-label="Responsável"
            value={draft.responsibleId}
            onChange={(e) => set({ responsibleId: e.target.value })}
            options={[{ value: '', label: 'Todos os responsáveis' }, ...members]}
          />
        </FilterSection>
        <FilterSection title="Cliente">
          <Autocomplete
            aria-label="Filtrar por cliente"
            placeholder="Todos os clientes"
            value={draft.client}
            onChange={(client) => set({ client })}
            load={suggest('contact')}
          />
        </FilterSection>
        <FilterSection title="Processo ou atendimento">
          <Autocomplete
            aria-label="Filtrar por processo ou atendimento"
            placeholder="Todos"
            value={draft.matter}
            onChange={(matter) => set({ matter })}
            load={suggest('matter-or-consultation')}
          />
        </FilterSection>
        <FilterSection title="Origem">
          <Select
            aria-label="Origem"
            value={draft.kind}
            onChange={(e) => set({ kind: e.target.value })}
            options={[{ value: '', label: 'Todas as origens' }, ...KIND_OPTIONS]}
          />
        </FilterSection>
      </div>
    </FilterPanel>
  );
}

/** Documentos (doc 01 §3.15): lista com filtros, download, edição e exclusão. */
export default function DocumentsPage() {
  const navigate = useNavigate();
  const perms = usePerms();
  const quickAdd = useQuickAdd();
  const confirm = useConfirm();
  const toast = useToast();
  const qc = useQueryClient();
  const members = useMembers();
  const memberOptions = members.members.map((m) => ({ value: m.userId, label: m.name }));
  const [q, setQ] = useState('');
  const [sort, setSort] = useState('UPDATED_DESC');
  const [selected, setSelected] = useState<string[]>([]);
  const [batchResponsible, setBatchResponsible] = useState('');
  /** Documentos da janela "Alterar responsável": os selecionados ou só o do botão direito. */
  const [responsibleModal, setResponsibleModal] = useState<string[] | null>(null);

  const [downloading, setDownloading] = useState(false);
  const [kind, setKind] = useState('');
  const [responsibleId, setResponsibleId] = useState('');
  const [client, setClient] = useState<AcOption | null>(null);
  const [searchParams] = useSearchParams();
  const urlMatterId = searchParams.get('matterId');
  const [matter, setMatter] = useState<AcOption | null>(() =>
    urlMatterId ? { id: urlMatterId, label: 'Processo selecionado', kind: 'MATTER' } : null,
  );
  useEffect(() => {
    if (!urlMatterId) return;
    let alive = true;
    setMatter({ id: urlMatterId, label: 'Processo selecionado', kind: 'MATTER' });
    api
      .get<{ title: string }>(`/matters/${urlMatterId}`)
      .then((m) => {
        if (alive) setMatter({ id: urlMatterId, label: m.title, kind: 'MATTER' });
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [urlMatterId]);
  const [period, setPeriod] = useState<'created' | 'updated'>('updated');
  const [from, setFrom] = useState<string | null>(null);
  const [to, setTo] = useState<string | null>(null);
  const dq = useDebounced(q);
  useEffect(() => setSelected([]), [dq, kind, responsibleId, client?.id, matter?.id, period, from, to, sort]);
  const filters = {
    q: dq || undefined,
    sort,
    kind: kind || undefined,
    responsibleId: responsibleId || undefined,
    contactId: client?.id,
    matterId: matter?.kind === 'MATTER' ? matter.id : undefined,
    consultationId: matter?.kind === 'CONSULTATION' ? matter.id : undefined,
    [`${period}From`]: from ?? undefined,
    [`${period}To`]: to ?? undefined,
  };
  const hasFilters = Object.entries(filters).some(([key, value]) => key !== 'sort' && Boolean(value));
  const {
    query: list,
    rows,
    total,
    pagination,
  } = usePagedQuery({
    queryKey: ['documents', 'list', filters],
    queryFn: (page, signal) =>
      api.get<{ items: DocumentItem[]; nextCursor: string | null; total: number }>(
        '/documents',
        { ...filters, ...page },
        { signal },
      ),
  });

  const allResults = useAllResultsSelection({
    scope: filters,
    selected,
    onChange: setSelected,
    loadAll: (signal) =>
      collectCursorResults(
        (cursor) =>
          api.get<{ items: DocumentItem[]; nextCursor: string | null }>(
            '/documents',
            { ...filters, limit: 30, cursor },
            { signal },
          ),
        signal,
      ),
  });
  const batch = useMutation({
    mutationFn: async ({ action, ids }: { action: DocumentBatchInput['action']; ids: string[] }) => {
      if (perms.readOnly) throw new Error('Escritório em modo somente leitura.');
      const scope = JSON.stringify(filters);
      const result = await runIdBatches(
        ids,
        100,
        (batchIds) =>
          api.post<{ updated: string[]; failed: string[]; unseen?: string[] }>('/documents/batch', {
            ids: batchIds,
            action,
            responsibleId: batchResponsible || undefined,
          }),
        (done, total) => {
          if (done < total)
            toast.loading(`${BATCH_TEXT[action][0](total)}… ${done} de ${total}`, { id: BATCH_TOAST });
        },
      );
      return {
        scope,
        total: ids.length,
        updated: result.results.flatMap((r) => r.updated),
        unseen: result.results.flatMap((r) => r.unseen ?? []),
        failed: [...result.failed, ...result.results.flatMap((r) => r.failed)],
      };
    },
    onMutate: ({ action, ids }) =>
      toast.loading(`${BATCH_TEXT[action][0](ids.length)}…`, { id: BATCH_TOAST }),
    onSuccess: (result, { action, ids }, id) => {
      if (result.scope === JSON.stringify(filters)) setSelected(settleSelection(ids, result.failed));

      qc.invalidateQueries({ queryKey: ['documents'] });
      const ok = result.updated.length,
        failed = result.failed.length;
      const [, one, many] = BATCH_TEXT[action];
      const unseen = result.unseen.length;
      const description = [
        failed &&
          (ids.length === 1
            ? 'Verifique suas permissões.'
            : 'Verifique suas permissões. Os que falharam permanecem selecionados.'),
        unseen && UNSEEN_HELP,
      ]
        .filter(Boolean)
        .join(' ');
      if (!failed && unseen)
        toast.warning(
          unseen < ok
            ? `${unseen} dos ${ok} documentos compartilhados não ${unseen === 1 ? 'aparece' : 'aparecem'} para nenhum cliente.`
            : `Nenhum cliente vê ${ok === 1 ? 'o documento compartilhado' : `os ${ok} documentos compartilhados`}.`,
          { id, description },
        );
      else if (!failed)
        toast.success(`${ok} ${ok === 1 ? `documento ${one}` : `documentos ${many}`} com sucesso.`, { id });
      else if (ok)
        toast.warning(
          `${ok} de ${result.total} documentos ${many}. ${failed} não ${failed === 1 ? 'pôde ser alterado' : 'puderam ser alterados'}.`,
          { id, description },
        );
      else
        toast.error(
          failed === 1
            ? 'O documento não pôde ser alterado.'
            : `Nenhum dos ${failed} documentos pôde ser alterado.`,
          { id, description },
        );
    },
    onError: (e, _a, id) => toast.error(errorMessage(e), { id }),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.del(`/documents/${id}`),
    onMutate: () => toast.loading('Excluindo documento…'),
    onSuccess: (_r, _v, id) => {
      toast.success('O documento foi excluído.', { id });
      qc.invalidateQueries({ queryKey: ['documents'] });
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  // Links abrem na hora; arquivos aguardam a API no mesmo aviso.
  const open = (d: DocumentItem) =>
    d.kind === 'LINK' && d.url
      ? openDocument(d).then(
          () => true,
          (e) => {
            toast.error(errorMessage(e));
            return false;
          },
        )
      : toast
          .promise(openDocument(d), { loading: 'Baixando documento…', success: 'Documento baixado.' })
          .then(
            () => true,
            () => false,
          );
  // Clique na linha: PDF, Word e imagens abrem no visualizador em tela cheia (17/12/2026); o botão da linha segue baixando.
  const view = (d: DocumentItem) =>
    viewDocument(d, () => void qc.invalidateQueries({ queryKey: ['documents'] })) ? undefined : open(d);
  const downloadSelected = async () => {
    if (
      downloading ||
      !(await confirm({
        title: `Baixar arquivos de ${docs(selected.length)}?`,
        message: 'Links serão ignorados. Os arquivos serão baixados individualmente.',
        confirmLabel: 'Baixar arquivos',
      }))
    )
      return;
    setDownloading(true);
    const ids = [...selected];
    const id = toast.loading(
      `Baixando arquivos de ${ids.length} ${ids.length === 1 ? 'documento' : 'documentos'}…`,
    );
    let links = 0;
    try {
      const cached = new Map([...allResults.rows, ...rows].map((doc) => [doc.id, doc]));
      const result = await runBulkItems(
        ids,
        async (docId) => {
          const doc = cached.get(docId) ?? (await api.get<DocumentItem>(`/documents/${docId}`));
          if (doc.kind === 'LINK') {
            links++;
            return;
          }
          await openDocument(doc);
        },
        (done, total) => {
          if (done < total) toast.loading(`Baixando arquivos… ${done} de ${total}`, { id });
        },
      );
      const ok = result.succeeded.length - links,
        failed = result.failed.length;
      const linksNote = links
        ? `${plural(links, 'link ignorado', 'links ignorados')}. Abra os links em seus registros.`
        : undefined;
      if (!failed) {
        if (ok)
          toast.success(`${ok} ${ok === 1 ? 'arquivo baixado' : 'arquivos baixados'} com sucesso.`, {
            id,
            description: linksNote,
          });
        else toast.info('Nenhum arquivo para baixar.', { id, description: linksNote });
      } else {
        const description = [errorMessage(result.failed[0].error), linksNote].filter(Boolean).join(' ');
        if (ok)
          toast.warning(
            `${ok} de ${ok + failed} arquivos baixados. ${failed} não ${failed === 1 ? 'pôde ser baixado' : 'puderam ser baixados'}.`,
            { id, description },
          );
        else
          toast.error(
            failed === 1
              ? 'Não foi possível baixar o arquivo.'
              : `Não foi possível baixar os ${failed} arquivos.`,
            { id, description },
          );
      }
    } catch (e) {
      toast.error(errorMessage(e), { id });
    } finally {
      setDownloading(false);
    }
  };
  const edit = (d: DocumentItem) =>
    quickAdd(
      d.kind === 'FILE' ? 'DOCUMENT_FILE' : d.kind === 'LINK' ? 'DOCUMENT_LINK' : 'DOCUMENT_STANDARD',
      { editId: d.id },
    );

  const addMenu = (
    <Dropdown
      align="end"
      trigger={(p) => <AddActionButton text="Novo documento" {...p} />}
      items={[
        {
          label: 'Enviar documento',
          icon: <Icon name="file-alt" />,
          onClick: () => quickAdd('DOCUMENT_FILE'),
        },
        {
          label: 'Gerar documento',
          icon: <Icon name="file-edit" />,
          onClick: () => quickAdd('DOCUMENT_STANDARD'),
        },
      ]}
    />
  );

  const askResponsible = (ids: string[]) => {
    setBatchResponsible('');
    setResponsibleModal(ids);
  };
  const askRemove = async (d: DocumentItem) => {
    if (
      await confirm({
        title: 'Deseja excluir este documento?',
        message: `“${d.description}” ficará na lixeira por 30 dias e poderá ser restaurado.`,
        danger: true,
        confirmLabel: 'Excluir',
      })
    )
      remove.mutate(d.id);
  };
  const bulkActions: MenuItem[] = [
    { label: 'Baixar arquivos', icon: <Icon name="download" />, onClick: () => void downloadSelected() },
    { label: 'Alterar responsável', icon: <Icon name="user" />, onClick: () => askResponsible(selected) },
    {
      label: 'Compartilhar com clientes',
      icon: <Icon name="share-alt" />,
      onClick: () => batch.mutate({ action: 'SHARE', ids: selected }),
    },
    {
      label: 'Ocultar dos clientes',
      icon: <Icon name="eye-slash" />,
      onClick: () => batch.mutate({ action: 'UNSHARE', ids: selected }),
    },
    { separator: true },
    {
      label: 'Excluir',
      icon: <Icon name="trash-alt" />,
      danger: true,
      onClick: async () => {
        if (
          await confirm({
            title: `Excluir ${docs(selected.length)}?`,
            message: 'Os documentos selecionados ficarão na lixeira por 30 dias e poderão ser restaurados.',
            danger: true,
            confirmLabel: 'Excluir',
          })
        )
          batch.mutate({ action: 'DELETE', ids: selected });
      },
    },
  ];
  /** Botão direito: as ações em lote que cabem no documento clicado, só nele. */
  const rowActions = (d: DocumentItem): MenuItem[] => [
    {
      label: 'Baixar arquivo',
      icon: <Icon name="download" />,
      hidden: d.kind === 'LINK',
      onClick: () => void open(d),
    },
    {
      label: 'Alterar responsável',
      icon: <Icon name="user" />,
      hidden: !d.canEdit,
      onClick: () => askResponsible([d.id]),
    },
    {
      label: 'Compartilhar com clientes',
      icon: <Icon name="share-alt" />,
      hidden: !d.canEdit || d.shareWithClient,
      onClick: () => batch.mutate({ action: 'SHARE', ids: [d.id] }),
    },
    {
      label: 'Ocultar dos clientes',
      icon: <Icon name="eye-slash" />,
      hidden: !d.canEdit || !d.shareWithClient,
      onClick: () => batch.mutate({ action: 'UNSHARE', ids: [d.id] }),
    },
    { separator: true },
    {
      label: 'Excluir',
      icon: <Icon name="trash-alt" />,
      danger: true,
      hidden: !d.canEdit,
      onClick: () => void askRemove(d),
    },
  ];

  const isEmpty = !list.isLoading && !list.isError && total === 0 && !hasFilters;

  return (
    <>
      <PageHeader
        title="Documentos"
        actions={
          <>
            <Button
              variant="outline"
              icon={<Icon name="th" />}
              onClick={() => navigate('/app/documents/templates')}
            >
              Modelos
            </Button>
            <RowMenu
              label="Mais ações dos documentos"
              items={[
                {
                  label: 'Lixeira',
                  icon: <Icon name="trash-alt" />,
                  onClick: () => navigate('/app/trash?type=DOCUMENT'),
                },
              ]}
            />
            {addMenu}
          </>
        }
      />
      {isEmpty ? (
        <EmptyState
          illustration="documents"
          title="Crie, padronize e gerencie seus documentos"
          description="Envie arquivos e gere documentos a partir de modelos."
          action={addMenu}
          learnMore={<a href="/app/support">Saiba mais sobre o módulo de documentos</a>}
        />
      ) : (
        <div className="stack-sm">
          <SearchField
            inputLabel="Buscar documentos"
            value={q}
            onChange={(value) => setQ(value)}
            onClear={() => setQ('')}
            filters={
              <>
                <FilterButton
                  title="Filtros dos documentos"
                  count={[kind, responsibleId, client, matter, from || to].filter(Boolean).length}
                >
                  {(close) => (
                    <DocumentFiltersPanel
                      value={{ period, from, to, responsibleId, client, matter, kind }}
                      members={memberOptions}
                      onCancel={close}
                      onApply={(next) => {
                        setPeriod(next.period);
                        setFrom(next.from);
                        setTo(next.to);
                        setResponsibleId(next.responsibleId);
                        setClient(next.client);
                        setMatter(next.matter);
                        setKind(next.kind);
                        close();
                      }}
                    />
                  )}
                </FilterButton>
                <Select
                  aria-label="Ordenação por edição"
                  value={sort}
                  onChange={(e) => setSort(e.target.value)}
                  options={[
                    { value: 'UPDATED_DESC', label: 'Última edição: mais recentes' },
                    { value: 'UPDATED_ASC', label: 'Última edição: mais antigos' },
                  ]}
                />
                {hasFilters && (
                  <Button
                    variant="link"
                    size="sm"
                    onClick={() => (
                      setQ(''),
                      setKind(''),
                      setResponsibleId(''),
                      setClient(null),
                      setMatter(null),
                      setFrom(null),
                      setTo(null)
                    )}
                  >
                    Limpar filtros
                  </Button>
                )}
              </>
            }
          />
          <FilterChips
            groups={[
              { key: 'responsibleId', title: 'Responsável', options: memberOptions },
              { key: 'kind', title: 'Origem', options: KIND_OPTIONS },
            ]}
            value={{ responsibleId, kind }}
            onRemove={(key) => (key === 'kind' ? setKind('') : setResponsibleId(''))}
          >
            {(from || to) && (
              <Chip
                filter
                onRemove={() => (setFrom(null), setTo(null))}
              >{`${period === 'created' ? 'Criados' : 'Atualizados'} ${periodText(from, to)}`}</Chip>
            )}
            {client && <Chip filter onRemove={() => setClient(null)}>{`Cliente: ${client.label}`}</Chip>}
            {matter && (
              <Chip
                filter
                onRemove={() => setMatter(null)}
              >{`${matter.kind === 'CONSULTATION' ? 'Atendimento' : 'Processo'}: ${matter.label}`}</Chip>
            )}
          </FilterChips>
          {/* O total só com busca ou filtro; sem eles, a paginação já mostra o total. */}
          {hasFilters && !list.isLoading && !list.isError && <TableCount>{docs(total)}</TableCount>}
          <BulkBar
            count={selected.length}
            onClear={() => setSelected([])}
            total={total}
            onSelectAll={allResults.selectAll}
            selectingAll={allResults.loading}
            disabled={batch.isPending || downloading || perms.readOnly}
            actions={bulkActions}
          />
          <DocumentList
            caption="Documentos"
            selectable={!perms.readOnly}
            selected={selected}
            onSelectedChange={setSelected}
            selectingAllResults={allResults.loading}
            rows={rows}
            loading={list.isLoading}
            error={list.isError ? <ErrorCard error={list.error} onRetry={() => list.refetch()} /> : undefined}
            memberName={members.name}
            onOpen={view}
            onDownload={open}
            onEdit={edit}
            onDelete={askRemove}
            contextMenu={
              perms.readOnly ? undefined : (d) => (batch.isPending || downloading ? [] : rowActions(d))
            }
            empty={<EmptyState compact filtered title="Nenhum documento encontrado" />}
          />
          <Pagination {...pagination} />
        </div>
      )}
      <Modal
        open={!!responsibleModal}
        onClose={() => setResponsibleModal(null)}
        title="Alterar responsável"
        smallTitle
        size="medium"
        footer={
          <ModalActions
            onCancel={() => setResponsibleModal(null)}
            confirmLabel="Aplicar"
            onConfirm={() =>
              batch.mutate(
                { action: 'RESPONSIBLE', ids: responsibleModal ?? [] },
                { onSettled: () => setResponsibleModal(null) },
              )
            }
            loading={batch.isPending}
            disabled={!batchResponsible}
          />
        }
      >
        <p className="muted">
          {docs(responsibleModal?.length ?? 0)}{' '}
          {responsibleModal?.length === 1 ? 'selecionado' : 'selecionados'}.
        </p>
        <Select
          aria-label="Novo responsável"
          value={batchResponsible}
          onChange={(e) => setBatchResponsible(e.target.value)}
          placeholder="Escolha o responsável"
          options={members.members.map((m) => ({ value: m.userId, label: m.name }))}
        />
      </Modal>
    </>
  );
}
