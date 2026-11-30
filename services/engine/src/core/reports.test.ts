import { expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { buildPdf, type PdfBlock } from './reports';

const record: PdfBlock = { kind: 'record', items: [
  ['Atividade', 'Audiência de conciliação'], ['Data e hora', '08/10/2026 16:02'], ['Processo', 'Ficha 1891 - 0006765-92.2026.8.16.0021'],
  ['Juízo', '1º Juizado Especial Cível de Cascavel'], ['Partes', 'Empresa autora x Pessoa requerida'], ['Responsável', 'Agenda de Audiências'], ['Situação', 'A concluir'],
] };

it('mantém ficha e rodapé em uma única página, sem folha extra', async () => {
  const pdf = await PDFDocument.load(await buildPdf({ title: 'Atividades', blocks: [record] }));
  expect(pdf.getPageCount()).toBe(1);
});

const pagesFor = async (records: number) => (await PDFDocument.load(await buildPdf({
  title: 'Atividades', office: 'Escritório de teste', subtitle: 'Período: 01/11/2026 a 30/11/2026', blocks: Array.from({ length: records }, () => record),
}))).getPageCount();

// A fronteira entre as páginas depende das métricas da fonte (com a Inter, desde 29/11/2026, cabem menos fichas que
// antes); o que não pode mudar é a paginação: cada ficha a mais acrescenta no máximo uma página (uma folha só de
// rodapé somaria duas) e, depois da primeira (que tem o cabeçalho do relatório), todas as páginas levam as mesmas fichas.
it('pagina as fichas sem criar folhas extras para os rodapés', async () => {
  const counts: number[] = [];
  for (let records = 1; records <= 36; records++) counts.push(await pagesFor(records));
  expect(counts[0]).toBe(1);
  const starts: number[] = [];
  for (let i = 1; i < counts.length; i++) {
    expect(counts[i] - counts[i - 1], `${i + 1} fichas`).toBeGreaterThanOrEqual(0);
    expect(counts[i] - counts[i - 1], `${i + 1} fichas`).toBeLessThanOrEqual(1);
    if (counts[i] > counts[i - 1]) starts.push(i + 1);
  }
  // 36 fichas ocupam pelo menos quatro páginas, para haver ao menos duas páginas inteiras depois da primeira.
  expect(starts.length).toBeGreaterThanOrEqual(3);
  const perPage = starts.slice(1).map((start, i) => start - starts[i]);
  expect(new Set(perPage).size, `fichas por página: ${perPage.join(', ')}`).toBe(1);
}, 60_000);

it('não cria uma folha de rodapé nos relatórios existentes', async () => {
  const pdf = await PDFDocument.load(await buildPdf({ title: 'Relatório', blocks: [{ kind: 'text', text: 'Conteúdo do relatório.' }] }));
  expect(pdf.getPageCount()).toBe(1);
});
