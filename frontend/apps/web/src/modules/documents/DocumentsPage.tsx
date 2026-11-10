import { openDocument } from './openDocument';
import { collectCursorResults, runBulkItems, runIdBatches } from '@/lib/bulkSelection';
import { useAllResultsSelection } from '@/lib/useAllResultsSelection';
import { ErrorCard } from '@/components/ErrorCard';
import { DocumentList } from './DocumentList';
import { useDebounced } from '@/lib/useDebounced';
import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { usePagedQuery } from '@/lib/usePagedQuery';
import {
  Icon, Autocomplete, BulkBar, Button, DateInput, Dropdown, EmptyState, Modal, PageHeader, Pagination, SearchField, Select, TableCount, useConfirm, useToast, type AcOption,
} from '@orvya/ui';
import { DOCUMENT_KIND_LABEL, type DocumentBatchInput } from '@orvya/shared';
import { usePerms } from '@/lib/auth';
import { useQuickAdd } from '@/app/quickAdd';
import { api, errorMessage } from '@/lib/api';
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

export { openDocument } from './openDocument';
/** Documentos (doc 01 §3.15): lista com filtros, download, edição e exclusão. */
export default function DocumentsPage() {
  const navigate = useNavigate();
  const perms = usePerms();
  const quickAdd = useQuickAdd();
  const confirm = useConfirm();
  const toast = useToast();
  const qc = useQueryClient();
  const members = useMembers();
  const [q, setQ] = useState('');
  const [sort, setSort] = useState('UPDATED_DESC');
  const [selected, setSelected] = useState<string[]>([]);
  const [batchResponsible, setBatchResponsible] = useState('');
  const [responsibleModal, setResponsibleModal] = useState(false);

  const [downloading, setDownloading] = useState(false);
  const [kind, setKind] = useState('');
  const [responsibleId, setResponsibleId] = useState('');
  const [client, setClient] = useState<AcOption | null>(null);
  const [searchParams] = useSearchParams();
  const urlMatterId = searchParams.get('matterId');
  const [matter, setMatter] = useState<AcOption | null>(() => urlMatterId ? { id: urlMatterId, label: 'Processo selecionado', kind: 'MATTER' } : null);
  useEffect(() => {
    if (!urlMatterId) return;
    let alive = true;
    setMatter({ id: urlMatterId, label: 'Processo selecionado', kind: 'MATTER' });
    api.get<{ title: string }>(`/matters/${urlMatterId}`).then(m => { if (alive) setMatter({ id: urlMatterId, label: m.title, kind: 'MATTER' }); }).catch(() => {});
    return () => { alive = false; };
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
  const { query: list, rows, total, pagination } = usePagedQuery({
    queryKey: ['documents', 'list', filters],
    queryFn: (page, signal) => api.get<{ items: DocumentItem[]; nextCursor: string | null; total: number }>('/documents', { ...filters, ...page }, { signal }),
  });

  const allResults = useAllResultsSelection({
    scope: filters, selected, onChange: setSelected,
    loadAll: (signal) => collectCursorResults((cursor) => api.get<{ items: DocumentItem[]; nextCursor: string | null }>('/documents', { ...filters, limit: 30, cursor }, { signal }), signal),
  });
  const batch = useMutation({
    mutationFn: async (action: DocumentBatchInput['action']) => {
      if (perms.readOnly) throw new Error('Escritório em modo somente leitura.');
      const scope = JSON.stringify(filters);
      const ids = [...selected];
      const result = await runIdBatches(ids, 100, (batchIds) => api.post<{ updated: string[]; failed: string[] }>('/documents/batch', { ids: batchIds, action, responsibleId: batchResponsible || undefined }),
        (done, total) => { if (done < total) toast.loading(`${BATCH_TEXT[action][0](total)}… ${done} de ${total}`, { id: BATCH_TOAST }); });
      return { scope, total: ids.length, updated: result.results.flatMap(r => r.updated), failed: [...result.failed, ...result.results.flatMap(r => r.failed)] };
    },
    onMutate: action => toast.loading(`${BATCH_TEXT[action][0](selected.length)}…`, { id: BATCH_TOAST }),
    onSuccess: (result, action, id) => {
      if (result.scope === JSON.stringify(filters)) setSelected(result.failed);

      qc.invalidateQueries({ queryKey: ['documents'] });
      const ok = result.updated.length, failed = result.failed.length;
      const [, one, many] = BATCH_TEXT[action];
      const description = 'Verifique suas permissões. Os que falharam permanecem selecionados.';
      if (!failed) toast.success(`${ok} ${ok === 1 ? `documento ${one}` : `documentos ${many}`} com sucesso.`, { id });
      else if (ok) toast.warning(`${ok} de ${result.total} documentos ${many}. ${failed} não ${failed === 1 ? 'pôde ser alterado' : 'puderam ser alterados'}.`, { id, description });
      else toast.error(failed === 1 ? 'O documento não pôde ser alterado.' : `Nenhum dos ${failed} documentos pôde ser alterado.`, { id, description });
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
      ? openDocument(d).then(() => true, (e) => { toast.error(errorMessage(e)); return false; })
      : toast.promise(openDocument(d), { loading: 'Baixando documento…', success: 'Documento baixado.' }).then(() => true, () => false);
  const downloadSelected = async () => {
    if (downloading || !(await confirm({ title: `Baixar arquivos de ${selected.length} documento(s)?`, message: 'Links serão ignorados. Os arquivos serão baixados individualmente.', confirmLabel: 'Baixar arquivos' }))) return;
    setDownloading(true);
    const ids = [...selected];
    const id = toast.loading(`Baixando arquivos de ${ids.length} ${ids.length === 1 ? 'documento' : 'documentos'}…`);
    let links = 0;
    try {
      const cached = new Map([...allResults.rows, ...rows].map(doc => [doc.id, doc]));
      const result = await runBulkItems(ids, async docId => {
        const doc = cached.get(docId) ?? await api.get<DocumentItem>(`/documents/${docId}`);
        if (doc.kind === 'LINK') { links++; return; }
        await openDocument(doc);
      }, (done, total) => { if (done < total) toast.loading(`Baixando arquivos… ${done} de ${total}`, { id }); });
      const ok = result.succeeded.length - links, failed = result.failed.length;
      const linksNote = links ? `${links} link(s) ignorado(s). Abra os links em seus registros.` : undefined;
      if (!failed) {
        if (ok) toast.success(`${ok} ${ok === 1 ? 'arquivo baixado' : 'arquivos baixados'} com sucesso.`, { id, description: linksNote });
        else toast.info('Nenhum arquivo para baixar.', { id, description: linksNote });
      } else {
        const description = [errorMessage(result.failed[0].error), linksNote].filter(Boolean).join(' ');
        if (ok) toast.warning(`${ok} de ${ok + failed} arquivos baixados. ${failed} não ${failed === 1 ? 'pôde ser baixado' : 'puderam ser baixados'}.`, { id, description });
        else toast.error(failed === 1 ? 'Não foi possível baixar o arquivo.' : `Não foi possível baixar os ${failed} arquivos.`, { id, description });
      }
    } catch (e) {
      toast.error(errorMessage(e), { id });
    } finally { setDownloading(false); }
  };
  const edit = (d: DocumentItem) => quickAdd(d.kind === 'FILE' ? 'DOCUMENT_FILE' : d.kind === 'LINK' ? 'DOCUMENT_LINK' : 'DOCUMENT_STANDARD', { editId: d.id });

  const addMenu = (
    <Dropdown
      align="end"
      trigger={(p) => (
        <AddActionButton text="Novo documento" {...p} />
      )}
      items={[
        { label: 'Documento (arquivo)', icon: <Icon name="description" size={16} />, onClick: () => quickAdd('DOCUMENT_FILE') },
        { label: 'Link', icon: <Icon name="link" size={16} />, onClick: () => quickAdd('DOCUMENT_LINK') },
        { label: 'Gerar documento', icon: <Icon name="edit_document" size={16} />, onClick: () => quickAdd('DOCUMENT_STANDARD') },
      ]}
    />
  );

  const isEmpty = !list.isLoading && !list.isError && total === 0 && !hasFilters;

  return (
    <>
      <PageHeader
        title="Documentos"
        actions={
          <>
            <Button variant="outline" icon={<Icon name="dashboard_customize" size={16} />} onClick={() => navigate('/app/documents/templates')}>
              Modelos de documentos
            </Button>
            {addMenu}
          </>
        }
      />
      {isEmpty ? (
        <EmptyState
          illustration="documents"
          title="Crie, padronize e gerencie seus documentos"
          description="Carregue diferentes tipos de arquivos, crie seus próprios modelos de documentos e encontre tudo rapidamente usando os filtros de busca."
          action={addMenu}
          learnMore={<a href="/app/support">Saiba mais sobre o módulo de documentos</a>}
        />
      ) : (
        <div className="stack-sm">
          <SearchField inputLabel="Buscar documentos" value={q} onChange={(value) => setQ(value)} onClear={() => setQ('')} filters={
              <>
                <div style={{ width: 160 }}>
                  <Select aria-label="Tipo de período" value={period} onChange={(e) => setPeriod(e.target.value as 'created' | 'updated')} options={[{ value: 'created', label: 'Criados entre' }, { value: 'updated', label: 'Atualizados entre' }]} />
                </div>
                <div style={{ width: 160 }}>
                  <DateInput aria-label="Data inicial" value={from} onChange={setFrom} placeholder="De" />
                </div>
                <div style={{ width: 160 }}>
                  <DateInput aria-label="Data final" value={to} onChange={setTo} placeholder="Até" />
                </div>
                <div style={{ width: 200 }}>
                  <Select aria-label="Responsável" value={responsibleId} onChange={(e) => setResponsibleId(e.target.value)} options={[{ value: '', label: 'Todos os responsáveis' }, ...members.members.map((m) => ({ value: m.userId, label: m.name }))]} />
                </div>
                <div style={{ width: 240 }}>
                  <Autocomplete aria-label="Filtrar por cliente" value={client} onChange={setClient} load={suggest('contact')} placeholder="Filtrar por cliente" />
                </div>
                <div style={{ width: 280 }}>
                  <Autocomplete aria-label="Filtrar por processo ou atendimento" value={matter} onChange={setMatter} load={suggest('matter-or-consultation')} placeholder="Filtrar por processo ou atendimento" />
                </div>
                <div style={{ width: 190 }}>
                  <Select aria-label="Origem" value={kind} onChange={(e) => setKind(e.target.value)} options={[{ value: '', label: 'Todas as origens' }, ...Object.entries(DOCUMENT_KIND_LABEL).map(([value, label]) => ({ value, label }))]} />
                </div>
                <Select aria-label="Ordenação por edição" value={sort} onChange={e => setSort(e.target.value)} options={[{ value: 'UPDATED_DESC', label: 'Última edição: mais recentes' }, { value: 'UPDATED_ASC', label: 'Última edição: mais antigos' }]} />
                {hasFilters && (
                  <Button variant="link" size="sm" onClick={() => (setQ(''), setKind(''), setResponsibleId(''), setClient(null), setMatter(null), setFrom(null), setTo(null))}>
                    Limpar filtros
                  </Button>
                )}
              </>
            } />
          <TableCount>{total} documento(s)</TableCount>
          <BulkBar
            count={selected.length}
            onClear={() => setSelected([])}
            total={total}
            onSelectAll={allResults.selectAll}
            selectingAll={allResults.loading}
            disabled={batch.isPending || downloading || perms.readOnly}
            actions={[
              { label: 'Baixar arquivos', icon: <Icon name="download" size={16} />, onClick: () => void downloadSelected() },
              { label: 'Enviar para assinatura', icon: <Icon name="signature" size={16} />, onClick: () => navigate('/app/assinaturas/nova', { state: { documentIds: [...selected] } }) },
              { label: 'Alterar responsável', icon: <Icon name="person" size={16} />, onClick: () => { setBatchResponsible(''); setResponsibleModal(true); } },

              { label: 'Compartilhar com clientes', icon: <Icon name="share" size={16} />, onClick: () => batch.mutate('SHARE') },
              { label: 'Ocultar dos clientes', icon: <Icon name="visibility_off" size={16} />, onClick: () => batch.mutate('UNSHARE') },
              { separator: true },
              { label: 'Excluir', icon: <Icon name="delete" size={16} />, danger: true, onClick: async () => { if (await confirm({ title: `Excluir ${selected.length} documento(s)?`, message: 'Os documentos selecionados serão excluídos. Esta ação não pode ser desfeita.', danger: true, confirmLabel: 'Excluir' })) batch.mutate('DELETE'); } },
            ]}
          />
          <DocumentList
            caption="Documentos"
            selectable={!perms.readOnly} selected={selected} onSelectedChange={setSelected}
            selectingAllResults={allResults.loading}
            rows={rows}
            loading={list.isLoading} error={list.isError ? <ErrorCard error={list.error} onRetry={() => list.refetch()} /> : undefined}
            memberName={members.name}
            onOpen={open}
            onEdit={edit}
            onSignature={d => navigate(`/app/assinaturas/nova?documentId=${d.id}`)}
            onDelete={async d => { if (await confirm({ title: 'Deseja excluir este documento?', message: d.description, danger: true, confirmLabel: 'Excluir' })) remove.mutate(d.id); }}
            empty={<EmptyState compact illustration={null} title="Nenhum documento encontrado" description="Verifique os filtros selecionados." />}
          />
          <Pagination {...pagination} />
        </div>
      )}
      <Modal
        open={responsibleModal}
        onClose={() => setResponsibleModal(false)}
        title="Alterar responsável"
        smallTitle
        width={560}
        footer={
          <>
            <Button variant="outline" onClick={() => setResponsibleModal(false)}>
              Cancelar
            </Button>
            <Button
              disabled={!batchResponsible}
              loading={batch.isPending}
              onClick={() => batch.mutate('RESPONSIBLE', { onSettled: () => setResponsibleModal(false) })}
            >
              Aplicar
            </Button>
          </>
        }
      >
        <p className="muted">{selected.length} documento(s) selecionado(s).</p>
        <Select aria-label="Novo responsável" value={batchResponsible} onChange={(e) => setBatchResponsible(e.target.value)} placeholder="Escolha o responsável" options={members.members.map((m) => ({ value: m.userId, label: m.name }))} />
      </Modal>

    </>
  );
}
