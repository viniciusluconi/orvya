import { useQueryClient } from '@tanstack/react-query';
import { collectCursorResults } from '@/lib/bulkSelection';
import { DocumentList } from '../documents/DocumentList';
import { useMembers } from '@/lib/lookups';
import { usePagedQuery } from '@/lib/usePagedQuery';
import { useSearchParams } from 'react-router-dom';
import { Dropdown, EmptyState, Pagination, SearchField, Select, TableCount, useToast } from '@orvya/ui';
import { DOCUMENT_KIND_LABEL } from '@orvya/shared';
import { api, errorMessage } from '@/lib/api';
import { useDebounced } from '@/lib/useDebounced';
import { ErrorCard } from '@/components/ErrorCard';
import { openDocument, viewDocument } from '../documents/openDocument';
import { useQuickAdd } from '@/app/quickAdd';
import type { DocumentItem } from '../documents/types';
import type { QuickAddKind } from '@/app/quickAdd';
import { SectionAction } from '@/components/SectionAction';
import { plural } from './types';

export function MatterDocumentsTab({
  matterId,
  onAdd,
  canAdd,
}: {
  matterId: string;
  onAdd: (kind: QuickAddKind) => void;
  canAdd: boolean;
}) {
  const [params, setParams] = useSearchParams();
  const set = (key: string, value: string) =>
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        if (value) next.set(key, value);
        else next.delete(key);
        return next;
      },
      { replace: true },
    );
  const term = params.get('documentQ') ?? '';
  const q = useDebounced(term);
  const kind = params.get('documentKind') ?? '';
  const toast = useToast();
  const qc = useQueryClient();
  const quickAdd = useQuickAdd();
  const members = useMembers();
  const { query: list, pagination } = usePagedQuery({
    queryKey: ['documents', 'matter', matterId, q, kind],
    queryFn: (page, signal) =>
      api.get<{ items: DocumentItem[]; nextCursor: string | null; total: number }>(
        '/documents',
        { matterId, q, kind, ...page },
        { signal },
      ),
  });
  const rows = list.data?.items ?? [];
  // PDF, Word e imagens abrem no visualizador em tela cheia (17/12/2026); links, na hora; os demais arquivos são baixados.
  const open = (d: DocumentItem) => {
    if (viewDocument(d, () => void qc.invalidateQueries({ queryKey: ['documents'] }))) return;
    if (d.kind === 'LINK' && d.url) return void openDocument(d).catch((e) => toast.error(errorMessage(e)));
    void toast
      .promise(openDocument(d), { loading: 'Baixando documento…', success: 'Documento baixado.' })
      .catch(() => undefined);
  };
  const download = (d: DocumentItem) =>
    d.kind === 'LINK' && d.url
      ? openDocument(d).catch((e) => toast.error(errorMessage(e)))
      : toast
          .promise(openDocument(d), { loading: 'Baixando documento…', success: 'Documento baixado.' })
          .catch(() => undefined);
  return (
    <div className="min-w-0">
      <div className="page-toolbar mb-4">
        <SearchField
          inputLabel="Pesquisar documentos do processo"
          value={term}
          onChange={(value) => set('documentQ', value)}
          onClear={() => set('documentQ', '')}
        />
        <Select
          aria-label="Tipo de documento"
          value={kind}
          onChange={(e) => set('documentKind', e.target.value)}
          options={[
            { value: '', label: 'Todos os tipos' },
            ...Object.entries(DOCUMENT_KIND_LABEL).map(([value, label]) => ({ value, label })),
          ]}
        />
        {canAdd && (
          <div className="ml-auto">
            <Dropdown
              align="end"
              trigger={(p) => <SectionAction icon="plus" label="Adicionar documento" {...p} />}
              items={[
                { label: 'Arquivo', onClick: () => onAdd('DOCUMENT_FILE') },
                { label: 'Gerar documento', onClick: () => onAdd('DOCUMENT_STANDARD') },
                { label: 'Link', onClick: () => onAdd('DOCUMENT_LINK') },
              ]}
            />
          </div>
        )}
      </div>
      {!list.isLoading && !!list.data?.total && (
        <TableCount>{plural(list.data.total, 'documento', 'documentos')}</TableCount>
      )}
      <DocumentList
        selectionScope={{ matterId, q, kind }}
        selectionTotal={list.data?.total}
        loadAll={(signal) =>
          collectCursorResults(
            (cursor) =>
              api.get<{ items: DocumentItem[]; nextCursor: string | null }>(
                '/documents',
                { matterId, q, kind, cursor, limit: 100 },
                { signal },
              ),
            signal,
          )
        }
        bulkActions={[
          {
            label: 'Baixar documentos',
            one: 'Baixar documento',
            when: (row) => row.kind !== 'LINK',
            run: (row) => openDocument(row),
          },
          ...(canAdd
            ? [
                {
                  label: 'Excluir',
                  danger: true,
                  confirmation:
                    'Os documentos selecionados ficarão na lixeira por 30 dias e poderão ser restaurados.',
                  when: (row: DocumentItem) => row.canEdit,
                  run: (row: DocumentItem) => api.del(`/documents/${row.id}`),
                },
              ]
            : []),
        ]}
        onBulkComplete={() => qc.invalidateQueries({ queryKey: ['documents'] })}
        caption="Documentos do processo"
        rows={rows}
        loading={list.isLoading || list.isPlaceholderData}
        error={
          list.isError && !list.data ? (
            <ErrorCard error={list.error} onRetry={() => list.refetch()} />
          ) : undefined
        }
        memberName={members.name}
        onOpen={open}
        onDownload={download}
        canManage={(d) => canAdd && d.canEdit}
        onEdit={(d) =>
          quickAdd(
            d.kind === 'FILE' ? 'DOCUMENT_FILE' : d.kind === 'LINK' ? 'DOCUMENT_LINK' : 'DOCUMENT_STANDARD',
            { editId: d.id, matterId },
          )
        }
        empty={
          <EmptyState
            compact
            illustration="documents"
            title="Nenhum documento encontrado"
            filtered={!!(q || kind)}
          />
        }
      />
      <Pagination {...pagination} />
    </div>
  );
}
