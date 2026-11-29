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

it.each([[28, 4], [33, 5]])('pagina %i fichas sem criar folhas extras para os rodapés', async (records, pages) => {
  const pdf = await PDFDocument.load(await buildPdf({ title: 'Atividades', office: 'Escritório de teste', subtitle: 'Período: 01/11/2026 a 30/11/2026', blocks: Array.from({ length: records }, () => record) }));
  // Com as métricas atuais da Orvya Sans, 28 fichas cabem em 4 páginas e 33 exigem uma quinta.
  expect(pdf.getPageCount()).toBe(pages);
});

it('não cria uma folha de rodapé nos relatórios existentes', async () => {
  const pdf = await PDFDocument.load(await buildPdf({ title: 'Relatório', blocks: [{ kind: 'text', text: 'Conteúdo do relatório.' }] }));
  expect(pdf.getPageCount()).toBe(1);
});
