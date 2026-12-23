import { PDFDocument } from 'pdf-lib';
import { Errors } from '../../core/errors';

export interface SplitRange {
  from: number;
  to: number;
}

export interface SplitSegment extends SplitRange {
  pages: number;
  pdf: Buffer;
}

/**
 * Segmentador de PDF das utilidades previdenciárias (RGPS Utilidades › Segmentador PDF): copia cada intervalo de
 * páginas, na ordem pedida, para um PDF próprio. O arquivo não sai do Orvya.
 */
export async function splitPdf(bytes: Buffer, ranges: SplitRange[]): Promise<{ totalPages: number; segments: SplitSegment[] }> {
  let source: PDFDocument;
  try {
    source = await PDFDocument.load(bytes, { ignoreEncryption: true });
  } catch {
    throw Errors.field('file', 'Não foi possível abrir o PDF. Confira se o arquivo não está corrompido.');
  }
  const totalPages = source.getPageCount();
  const outside = ranges.find((r) => r.from < 1 || r.to < r.from || r.to > totalPages);
  if (outside) {
    throw Errors.field('ranges', `O PDF tem ${totalPages} ${totalPages === 1 ? 'página' : 'páginas'}: o intervalo ${outside.from}-${outside.to} fica fora dele.`);
  }
  const segments: SplitSegment[] = [];
  for (const range of ranges) {
    const out = await PDFDocument.create();
    const indices = Array.from({ length: range.to - range.from + 1 }, (_, i) => range.from - 1 + i);
    for (const page of await out.copyPages(source, indices)) out.addPage(page);
    segments.push({ ...range, pages: indices.length, pdf: Buffer.from(await out.save()) });
  }
  return { totalPages, segments };
}
