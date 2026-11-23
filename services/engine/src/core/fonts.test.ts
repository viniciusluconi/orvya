import { inflateSync } from 'node:zlib';
import { expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { mergeBoletos } from '../modules/asaas/boletos';
import { renderCalculationPdf } from '../modules/calculations/pdf';
import { htmlToDocx, htmlToPdf } from '../modules/documents/html-export';
import { efiReceipt } from '../modules/efi/receipt';
import { buildPdf } from './reports';

/** Nomes das fontes embutidas (`/BaseFont`), sem o prefixo do subconjunto (`ABCDEF+`). */
function embeddedFonts(pdf: Buffer): string[] {
  const raw = pdf.toString('latin1');
  // O pdf-lib grava os objetos em fluxos comprimidos: abre cada um antes de procurar.
  const streams = [...raw.matchAll(/stream\r?\n([\s\S]*?)endstream/g)].flatMap((m) => {
    try { return [inflateSync(Buffer.from(m[1], 'latin1')).toString('latin1')]; } catch { return []; }
  });
  const names = [raw, ...streams].flatMap((text) => [...text.matchAll(/\/BaseFont\s*\/([^\s/<>[\]]+)/g)].map((m) => m[1].replace(/^[A-Z]{6}\+/, '')));
  return [...new Set(names)].sort();
}

const onlySfPro = (fonts: string[]) => {
  expect(fonts.length).toBeGreaterThan(0);
  for (const font of fonts) expect(font).toMatch(/^SFProText-(Regular|RegularItalic|Semibold|SemiboldItalic)$/);
};

it('relatórios, cálculos, documentos, comprovantes e boletos simulados só embutem a SF Pro Text', async () => {
  onlySfPro(embeddedFonts(await buildPdf({ title: 'Relatório', subtitle: 'Período', office: 'Escritório', blocks: [
    { kind: 'heading', text: 'Seção' }, { kind: 'text', text: 'Conteúdo com acentuação: ação, é, ç.' },
    { kind: 'fields', items: [['Campo', 'Valor']] },
    { kind: 'table', columns: [{ header: 'Nome', width: 2 }, { header: 'Valor', width: 1, align: 'right' }], rows: [['Ana', 'R$ 10,00']] },
  ] })));
  onlySfPro(embeddedFonts(await renderCalculationPdf({
    title: 'Planilha de débitos', description: 'Descrição', headerLines: ['Índice: IPCA-E'],
    columns: [{ key: 'description', label: 'Descrição', numeric: false }, { key: 'total', label: 'Total', numeric: true }],
    rows: [{ seq: 1, isFuture: false, isPayment: false, cells: { description: 'Parcela', total: '-R$ 10,00' }, memo: [] }],
    totals: { total: 'R$ 10,00' }, summary: [{ label: 'Total', sign: '', value: 'R$ 10,00', emphasis: 'total' }], vertical: [], notes: ['Nota'],
  }, 'Ana')));
  const html = '<h1>Contrato</h1><p><strong>Negrito</strong>, <em>itálico</em> e <strong><em>os dois</em></strong>.</p><ul><li>Item</li></ul>';
  const document = embeddedFonts(await htmlToPdf(html, 'Contrato'));
  onlySfPro(document);
  expect(document).toEqual(['SFProText-Regular', 'SFProText-RegularItalic', 'SFProText-Semibold', 'SFProText-SemiboldItalic']);
  onlySfPro(embeddedFonts(await efiReceipt({
    sourceLabel: 'Pix', statusLabel: 'Concluído', amount: '125.50', dateOnly: true, date: '2026-11-20', occurredAt: '2026-11-20T12:00:00Z',
    direction: 'IN', counterpartName: 'João da Conceição', counterpartDoc: '000.000.000-00', counterpartBank: 'Banco', description: 'Honorários',
    endToEndId: 'E123', txid: 'tx1', chargeId: '42',
  }, 'Escritório', 'Conta principal')));
  const { pdf } = await mergeBoletos([{ id: 'c1', simulated: { payment: { id: 'pay_1', value: 99.9, dueDate: '2026-12-01', description: 'Mensalidade' }, customer: 'Cliente', line: '00190.00009 01234.567891 23456.789012 3 12340000009990' } }]);
  expect((await PDFDocument.load(pdf)).getPageCount()).toBe(1);
  onlySfPro(embeddedFonts(pdf));
});

it('o DOCX exportado usa a SF Pro Text como fonte padrão', async () => {
  const docx = await htmlToDocx('<p>Texto</p>', 'Documento');
  const PizZip = (await import('pizzip')).default;
  const styles = new PizZip(docx).file('word/styles.xml')?.asText() ?? '';
  expect(styles).toContain('w:ascii="SF Pro Text"');
  expect(styles).not.toMatch(/Calibri|Arial|Helvetica|Times/);
});
