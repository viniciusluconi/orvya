import { api } from '@/lib/api';
import { canViewDocument, viewApiFile } from '@/components/document-viewer';
import type { DocumentItem } from './types';

type OpenableDocument = Pick<DocumentItem, 'id' | 'kind' | 'url' | 'fileName' | 'description'> & {
  mimeType?: string | null;
};

export async function openDocument(d: Pick<DocumentItem, 'id' | 'kind' | 'url' | 'fileName' | 'description'>) {
  if (d.kind === 'LINK' && d.url) window.open(d.url, '_blank', 'noopener');
  else if (d.kind === 'STANDARD' && !d.fileName)
    await api.download(`/documents/${d.id}/export`, { format: 'pdf' }, `${d.description}.pdf`);
  else await api.download(`/documents/${d.id}/download`, undefined, d.fileName ?? 'arquivo');
}

/**
 * Abre o documento no visualizador em tela cheia, sem sair da tela (17/12/2026; antes o PDF abria numa nova aba e o
 * Word era baixado): PDF, Word (.docx), imagens e o documento padrão (exportado em PDF). Devolve `false` para links e
 * para os tipos que o visualizador não mostra, que seguem pelo `openDocument` (abrir o link ou baixar).
 */
export function viewDocument(d: OpenableDocument) {
  if (d.kind === 'LINK') return false;
  if (d.kind === 'STANDARD' && !d.fileName) {
    viewApiFile(`/documents/${d.id}/export`, { name: `${d.description}.pdf`, query: { format: 'pdf' } });
    return true;
  }
  if (!canViewDocument(d.fileName, d.mimeType)) return false;
  viewApiFile(`/documents/${d.id}/download`, { name: d.fileName ?? d.description });
  return true;
}
