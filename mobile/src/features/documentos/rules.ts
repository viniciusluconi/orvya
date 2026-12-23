import type { LookupItem } from '@/components/Select';
import type { FileRequest } from '@/lib/files';
import { bytes, date } from '@/lib/format';
import type { DocumentItem } from './types';

/** Regras dos documentos que não dependem da tela, iguais às do web. */

/** Linha de apoio do título: arquivo e tamanho, endereço do link ou o modelo de origem. */
export function documentDetail(
  document: Pick<DocumentItem, 'kind' | 'fileName' | 'sizeBytes' | 'url' | 'template'>,
) {
  if (document.kind === 'LINK') return document.url ?? '';
  if (document.kind === 'STANDARD')
    return document.template ? `Modelo: ${document.template.title}` : 'Documento padrão';
  return [document.fileName, document.sizeBytes ? bytes(document.sizeBytes) : ''].filter(Boolean).join(' · ');
}

/** Nome que decide o ícone. O documento padrão escrito no Orvya aparece como o PDF que ele gera; o link não tem arquivo. */
export const documentFileName = (document: Pick<DocumentItem, 'kind' | 'fileName' | 'description'>) =>
  document.kind === 'LINK' ? null : (document.fileName ?? `${document.description}.pdf`);

/** Endereço do arquivo na API. O download de um link leva a outro site: links abrem pelo próprio endereço. */
export function documentFile(
  document: Pick<DocumentItem, 'id' | 'kind' | 'fileName' | 'description'>,
  format?: 'pdf' | 'docx',
): FileRequest {
  const title = document.description;
  if (format || (document.kind === 'STANDARD' && !document.fileName)) {
    const extension = format ?? 'pdf';
    return {
      path: `/documents/${document.id}/export`,
      query: { format: extension },
      name: `${document.description}.${extension}`,
      title,
    };
  }
  return { path: `/documents/${document.id}/download`, name: document.fileName ?? 'arquivo', title };
}

/** "Processo ou atendimento" é um campo só na tela e dois na API; `kind` vem da pesquisa. */
export type RecordLink = LookupItem & { kind?: string };

export function linkIds(link: RecordLink | null) {
  if (!link) return { matterId: null, consultationId: null };
  return link.kind === 'CONSULTATION'
    ? { matterId: null, consultationId: link.id }
    : { matterId: link.id, consultationId: null };
}

export function linkOf(
  document: Pick<DocumentItem, 'matterId' | 'matter' | 'consultationId' | 'consultation'>,
): RecordLink | null {
  if (document.matterId)
    return { id: document.matterId, label: document.matter?.title ?? 'Processo', kind: 'MATTER' };
  if (document.consultationId)
    return {
      id: document.consultationId,
      label: document.consultation?.subject ?? 'Atendimento',
      kind: 'CONSULTATION',
    };
  return null;
}

/** "de 01/11/2026 a 30/11/2026", "a partir de …" ou "até …". */
export const periodText = (from: string | null, to: string | null) =>
  from && to ? `de ${date(from)} a ${date(to)}` : from ? `a partir de ${date(from)}` : `até ${date(to)}`;
