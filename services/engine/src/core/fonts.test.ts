import { inflateSync } from 'node:zlib';
import { expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import PDFKitDocument from 'pdfkit';
import { mergeBoletos } from '../modules/asaas/boletos';
import { renderCalculationPdf } from '../modules/calculations/pdf';
import { htmlToDocx, htmlToPdf } from '../modules/documents/html-export';
import { efiReceipt } from '../modules/efi/receipt';
import { brandFonts, fontPath } from './fonts';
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

/** Só a Inter (nomes PostScript dos arquivos oficiais), e a Roboto do mesmo peso apenas onde houver um sinal
 * que a Inter não desenha (como o ○). */
const onlyInter = (fonts: string[], fallback = false) => {
  expect(fonts.length).toBeGreaterThan(0);
  const allowed = fallback ? /^(Inter-(Regular|Italic|Medium|MediumItalic)|InterDisplay-Regular|Roboto-(Regular|Italic|Medium|MediumItalic))$/ : /^(Inter-(Regular|Italic|Medium|MediumItalic)|InterDisplay-Regular)$/;
  for (const font of fonts) expect(font).toMatch(allowed);
};

it('relatórios, cálculos, documentos, comprovantes e boletos simulados só embutem a Inter', async () => {
  onlyInter(embeddedFonts(await buildPdf({ title: 'Relatório', subtitle: 'Período', office: 'Escritório', blocks: [
    { kind: 'heading', text: 'Seção' }, { kind: 'text', text: 'Conteúdo com acentuação: ação, é, ç.' },
    { kind: 'fields', items: [['Campo', 'Valor']] },
    { kind: 'table', columns: [{ header: 'Nome', width: 2 }, { header: 'Valor', width: 1, align: 'right' }], rows: [['Ana', 'R$ 10,00']] },
  ] })));
  onlyInter(embeddedFonts(await renderCalculationPdf({
    title: 'Planilha de débitos', description: 'Descrição', headerLines: ['Índice: IPCA-E'],
    columns: [{ key: 'description', label: 'Descrição', numeric: false }, { key: 'total', label: 'Total', numeric: true }],
    rows: [{ seq: 1, isFuture: false, isPayment: false, cells: { description: 'Parcela', total: '-R$ 10,00' }, memo: [] }],
    totals: { total: 'R$ 10,00' }, summary: [{ label: 'Total', sign: '', value: 'R$ 10,00', emphasis: 'total' }], vertical: [], notes: ['Nota'],
  }, 'Ana')));
  const html = '<h1>Contrato</h1><p><strong>Negrito</strong>, <em>itálico</em> e <strong><em>os dois</em></strong>.</p><ul><li>Item</li></ul>';
  const document = embeddedFonts(await htmlToPdf(html, 'Contrato'));
  onlyInter(document);
  expect(document).toEqual(['Inter-Italic', 'Inter-Medium', 'Inter-MediumItalic', 'Inter-Regular']);
  onlyInter(embeddedFonts(await efiReceipt({
    sourceLabel: 'Pix', statusLabel: 'Concluído', amount: '125.50', dateOnly: true, date: '2026-11-20', occurredAt: '2026-11-20T12:00:00Z',
    direction: 'IN', counterpartName: 'João da Conceição', counterpartDoc: '000.000.000-00', counterpartBank: 'Banco', description: 'Honorários',
    endToEndId: 'E123', txid: 'tx1', chargeId: '42',
  }, 'Escritório', 'Conta principal')));
  const { pdf } = await mergeBoletos([{ id: 'c1', simulated: { payment: { id: 'pay_1', value: 99.9, dueDate: '2026-12-01', description: 'Mensalidade' }, customer: 'Cliente', line: '00190.00009 01234.567891 23456.789012 3 12340000009990' } }]);
  expect((await PDFDocument.load(pdf)).getPageCount()).toBe(1);
  onlyInter(embeddedFonts(pdf));
});

it('as quatro faces da Inter têm os sinais usados nos PDFs, com o espaço não separável e o hífen sem reserva', () => {
  const doc = new PDFKitDocument({ font: fontPath('regular') });
  const F = brandFonts(doc);
  for (const face of [F.regular, F.italic, F.medium, F.mediumItalic]) {
    // `_font.font` é a fonte do fontkit que o PDFKit carregou para a face atual.
    const { font } = (doc.font(face) as unknown as { _font: { font: { hasGlyphForCodePoint: (cp: number) => boolean } } })._font;
    expect([...'§–—…•›−ºª\u00a0\u202f\u2011'].filter((ch) => !font.hasGlyphForCodePoint(ch.codePointAt(0) ?? 0)), face).toEqual([]);
  }
  doc.end();
});

/** Um sinal visível que a Inter não desenha e a Roboto desenha, procurado nas próprias fontes (não depende da versão). */
function fallbackOnlyChar(): string {
  const doc = new PDFKitDocument({ font: fontPath('regular') });
  brandFonts(doc);
  type Loaded = { _font: { font: { hasGlyphForCodePoint: (cp: number) => boolean } } };
  const inter = (doc.font('Inter-Regular') as unknown as Loaded)._font.font;
  const roboto = (doc.font('Roboto-Regular') as unknown as Loaded)._font.font;
  doc.end();
  for (let code = 0x21; code < 0xfff0; code++) {
    if (code >= 0xd800 && code <= 0xdfff) continue;
    const char = String.fromCodePoint(code);
    if (/[\p{L}\p{N}\p{P}\p{S}]/u.test(char) && !inter.hasGlyphForCodePoint(code) && roboto.hasGlyphForCodePoint(code)) return char;
  }
  throw new Error('Nenhum sinal da Roboto falta na Inter.');
}

it('º, ª e ○ saem na própria Inter, e o sinal que falta nela sai na Roboto do mesmo peso, no meio do texto', async () => {
  onlyInter(embeddedFonts(await buildPdf({ title: 'Processo nº 1', blocks: [
    { kind: 'text', text: '1ª Vara Cível e 2º Juizado' },
    { kind: 'table', columns: [{ header: 'Juízo', width: 1 }], rows: [['3ª Vara']] },
  ] })));
  // A Inter 4.1 tem o ○ (antes, com a fonte anterior, ele saía na Roboto).
  onlyInter(embeddedFonts(await buildPdf({ title: 'Prazo', blocks: [{ kind: 'text', text: '○ Prazo em aberto' }] })));
  const fonts = embeddedFonts(await buildPdf({ title: 'Prazo', blocks: [{ kind: 'text', text: `${fallbackOnlyChar()} Prazo em aberto` }] }));
  onlyInter(fonts, true);
  expect(fonts).toEqual(expect.arrayContaining(['Inter-Regular', 'Roboto-Regular']));
  expect(fonts).not.toContain('Roboto-Medium');
});

it('o DOCX exportado usa a Inter como fonte padrão', async () => {
  const docx = await htmlToDocx('<p>Texto</p>', 'Documento');
  const PizZip = (await import('pizzip')).default;
  const styles = new PizZip(docx).file('word/styles.xml')?.asText() ?? '';
  expect(styles).toContain('w:ascii="Inter"');
  expect(styles).not.toMatch(/Calibri|Arial|Helvetica|Times|Source Sans|Akzidenz/);
});
