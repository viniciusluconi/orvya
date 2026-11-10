import { api } from '@/lib/api';
import type { DocumentItem } from './types';

export async function openDocument(
  d: Pick<DocumentItem, 'id' | 'kind' | 'url' | 'fileName' | 'description'>,
) {
  if (d.kind === 'LINK' && d.url) window.open(d.url, '_blank', 'noopener');
  else if (d.kind === 'STANDARD' && !d.fileName)
    await api.download(`/documents/${d.id}/export`, { format: 'pdf' }, `${d.description}.pdf`);
  else await api.download(`/documents/${d.id}/download`, undefined, d.fileName ?? 'arquivo');
}

export async function previewDocument(
  d: Pick<DocumentItem, 'id' | 'kind' | 'description' | 'url' | 'fileName'> & { mimeType?: string | null },
) {
  if (d.kind === 'STANDARD' && !d.fileName)
    return api.openPdf(`/documents/${d.id}/export`, { format: 'pdf' });
  if (d.mimeType === 'application/pdf' || d.fileName?.toLowerCase().endsWith('.pdf'))
    return api.openPdf(`/documents/${d.id}/download`);
  return openDocument(d);
}
