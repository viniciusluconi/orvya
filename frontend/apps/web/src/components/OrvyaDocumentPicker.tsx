import { useEffect, useState } from 'react';
import { Button, Checkbox, EmptyState, Modal, SearchBox, Spinner } from '@orvya/ui';
import { FileTypeIcon } from '@/components/FileTypeIcon';
import { api } from '@/lib/api';
import { bytes } from '@/lib/format';
import type { DocumentItem } from '@/modules/documents/types';

/** Documento do escritório como aparece no seletor e nas listas de documentos anexados. */
export interface OrvyaDocumentRef {
  id: string;
  description: string;
  kind: DocumentItem['kind'];
  fileName: string | null;
  mimeType?: string | null;
  sizeBytes: number | null;
  url?: string | null;
}

/** Nome usado no ícone e na linha de apoio: o arquivo, o PDF do documento padrão ou "Link". */
export const orvyaDocumentFileName = (d: Pick<OrvyaDocumentRef, 'kind' | 'fileName' | 'description'>) =>
  d.fileName ?? (d.kind === 'LINK' ? 'Link' : `${d.description}.pdf`);

/**
 * Documentos do Orvya para anexar sem novo envio (no padrão do seletor do envelope do ODSign): a busca vai a
 * `/documents`, que só devolve o que quem está na tela vê; Adicionar inclui um, as caixas de seleção juntam vários,
 * mesmo de buscas diferentes. Os já anexados (`excludeIds`) aparecem travados.
 */
export function OrvyaDocumentPicker({
  open,
  onClose,
  onPick,
  excludeIds = [],
}: {
  open: boolean;
  onClose: () => void;
  onPick: (docs: OrvyaDocumentRef[]) => void;
  excludeIds?: string[];
}) {
  const [rows, setRows] = useState<OrvyaDocumentRef[]>([]);
  const [q, setQ] = useState('');
  const [loading, setLoading] = useState(false);
  const [picked, setPicked] = useState<Map<string, OrvyaDocumentRef>>(() => new Map());
  useEffect(() => {
    if (open) setPicked(new Map());
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setLoading(true);
    const timer = setTimeout(() => {
      api
        .get<{ items: OrvyaDocumentRef[] }>('/documents', { q: q || undefined, limit: 30 }, { signal: controller.signal })
        .then((r) => setRows(r.items))
        .catch(() => setRows([]))
        .finally(() => setLoading(false));
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [open, q]);
  const toggle = (doc: OrvyaDocumentRef, checked: boolean) =>
    setPicked((current) => {
      const next = new Map(current);
      if (checked) next.set(doc.id, doc);
      else next.delete(doc.id);
      return next;
    });
  const pick = (docs: OrvyaDocumentRef[]) => {
    onPick(docs);
    onClose();
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Documentos do Orvya"
      smallTitle
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Fechar
          </Button>
          <Button disabled={!picked.size} onClick={() => pick([...picked.values()])}>
            {picked.size ? `Adicionar selecionados (${picked.size})` : 'Adicionar selecionados'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <SearchBox
          inputLabel="Buscar documentos"
          placeholder="Descrição ou nome do arquivo"
          value={q}
          onChange={setQ}
        />
        {loading ? (
          <Spinner label="Buscando documentos…" />
        ) : rows.length === 0 ? (
          <EmptyState
            compact
            illustration={q ? 'search' : 'documents'}
            title="Nenhum documento encontrado"
            description={q ? 'Tente outra descrição ou outro nome de arquivo.' : undefined}
          />
        ) : (
          <ul className="m-0 flex list-none flex-col divide-y divide-border p-0">
            {rows.map((d) => {
              const name = orvyaDocumentFileName(d);
              const attached = excludeIds.includes(d.id);
              return (
                <li key={d.id} className="flex items-center gap-3 py-2">
                  <Checkbox
                    aria-label={`Selecionar ${d.description}`}
                    checked={attached || picked.has(d.id)}
                    disabled={attached}
                    onCheckedChange={(c) => toggle(d, c === true)}
                  />
                  <FileTypeIcon fileName={name} />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate">{d.description}</span>
                    <span className="truncate text-xs text-muted-foreground">
                      {name}
                      {d.sizeBytes ? ` · ${bytes(d.sizeBytes)}` : ''}
                      {attached ? ' · já anexado' : ''}
                    </span>
                  </span>
                  <Button variant="outline" size="xs" disabled={attached} onClick={() => pick([d])}>
                    Adicionar
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Modal>
  );
}
