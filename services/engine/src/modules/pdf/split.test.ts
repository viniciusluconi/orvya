import { expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { splitPdf } from './split';
import { AppError } from '../../core/errors';

async function pdfWith(pages: number): Promise<Buffer> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) doc.addPage([200, 200 + i]);
  return Buffer.from(await doc.save());
}

it('separa cada intervalo num PDF próprio, na ordem pedida', async () => {
  const { totalPages, segments } = await splitPdf(await pdfWith(6), [{ from: 4, to: 6 }, { from: 1, to: 1 }, { from: 2, to: 3 }]);
  expect(totalPages).toBe(6);
  expect(segments.map((s) => [s.from, s.to, s.pages])).toEqual([[4, 6, 3], [1, 1, 1], [2, 3, 2]]);
  const first = await PDFDocument.load(segments[0].pdf);
  expect(first.getPageCount()).toBe(3);
  // A página 4 (altura 203) abre o primeiro segmento.
  expect(Math.round(first.getPage(0).getHeight())).toBe(203);
});

it('recusa intervalo fora do PDF, informando o total de páginas', async () => {
  await expect(splitPdf(await pdfWith(2), [{ from: 2, to: 3 }])).rejects.toBeInstanceOf(AppError);
  await expect(splitPdf(await pdfWith(2), [{ from: 2, to: 3 }])).rejects.toMatchObject({ details: { fieldErrors: [{ path: 'ranges', message: 'O PDF tem 2 página(s): o intervalo 2-3 fica fora dele.' }] } });
});

it('recusa arquivo que não é PDF', async () => {
  await expect(splitPdf(Buffer.from('texto'), [{ from: 1, to: 1 }])).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
});
