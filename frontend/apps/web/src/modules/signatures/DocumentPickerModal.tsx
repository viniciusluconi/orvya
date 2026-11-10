import { ExpandableSearch } from '@orvya/ui';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { EmptyState, Modal, Skeleton } from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { FileTypeIcon } from '@/components/FileTypeIcon';
import { api } from '@/lib/api';
import { date } from '@/lib/format';
import { useDebounced } from '@/lib/useDebounced';
import type { DocumentItem } from '../documents/types';

/** Só arquivos PDF ou DOCX podem ser enviados para assinatura. */
export const isSignable = (fileName: string | null | undefined) => /\.(pdf|docx)$/i.test(fileName ?? '');

/** Modal com os documentos do Orvya (arquivos PDF ou DOCX) para escolher o que será assinado. */
export function DocumentPickerModal({ open, onClose, onSelect }: { open: boolean; onClose: () => void; onSelect: (doc: DocumentItem) => void }) {
  const [q, setQ] = useState('');
  const search = useDebounced(q.trim());
  const list = useQuery({
    queryKey: ['documents', 'signable', { q: search }],
    queryFn: ({ signal }) => api.get<{ items: DocumentItem[] }>('/documents', { kind: 'FILE', q: search || undefined, limit: 100 }, { signal }),
    enabled: open,
  });
  const items = list.data?.items.filter((d) => isSignable(d.fileName)) ?? [];
  return (
    <Modal open={open} onClose={onClose} title="Selecionar documento" description="Escolha um arquivo PDF ou DOCX já salvo em Documentos." width="640px">
      <div className="flex flex-col gap-3">
        <ExpandableSearch inputLabel="Buscar documentos" value={q} onChange={(value) => setQ(value)} />
        {list.isError ? (
          <ErrorCard error={list.error} onRetry={() => list.refetch()} />
        ) : list.isLoading ? (
          <div role="status" aria-label="Carregando documentos"><Skeleton height={52} count={5} /></div>
        ) : !items.length ? (
          <EmptyState compact illustration={null} title={search ? 'Nenhum documento encontrado' : 'Nenhum documento PDF ou DOCX'} description={search ? 'Tente outra busca.' : 'Envie o arquivo do computador ou cadastre-o em Documentos.'} />
        ) : (
          <ul className="m-0 max-h-[55vh] list-none divide-y divide-border overflow-y-auto rounded-md border border-border p-0">
            {items.map((d) => (
              <li key={d.id}>
                <button
                  type="button"
                  className="flex w-full items-center gap-3 px-3 py-2.5 text-left outline-none hover:bg-list-hover focus-visible:bg-list-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                  onClick={() => { onSelect(d); onClose(); }}
                >
                  <FileTypeIcon fileName={d.fileName ?? ''} />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-sm text-foreground">{d.description || d.fileName}</span>
                    <span className="truncate text-xs text-muted-foreground">
                      {[d.fileName, d.matter?.title ?? d.contact?.name, date(d.updatedAt)].filter(Boolean).join(' · ')}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Modal>
  );
}
