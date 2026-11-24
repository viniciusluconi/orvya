import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { brandLogo, LOGO_RATIO } from './brand';
import { brandFonts, FONT_NAME, fontPath } from './fonts';
import { tokenValues } from './tokens';

// Geração de relatórios PDF e planilhas XLSX reutilizada por todos os módulos (doc 01 §2 itens 28/29).

export interface XlsxColumn {
  header: string;
  key: string;
  width?: number;
  type?: 'text' | 'money' | 'date' | 'datetime' | 'number';
}

export async function buildXlsx(sheetName: string, columns: XlsxColumn[], rows: Record<string, unknown>[]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Orvya';
  const ws = wb.addWorksheet(sheetName.slice(0, 31));
  // Akzidenz-Grotesk BE, a fonte da identidade, também nas planilhas (onde não estiver instalada, o Excel usa a padrão).
  ws.columns = columns.map((c) => ({ header: c.header, key: c.key, width: c.width ?? 22, style: { font: { name: FONT_NAME, size: 11 } } }));
  ws.getRow(1).font = { name: FONT_NAME, size: 11, bold: true };
  for (const r of rows) {
    const row: Record<string, unknown> = {};
    for (const c of columns) {
      const v = r[c.key];
      if (v === null || v === undefined) row[c.key] = '';
      else if (c.type === 'money' || c.type === 'number') row[c.key] = Number(v);
      else if (c.type === 'date' || c.type === 'datetime') row[c.key] = v instanceof Date ? v : new Date(String(v));
      else row[c.key] = String(v);
    }
    ws.addRow(row);
  }
  columns.forEach((c, i) => {
    const col = ws.getColumn(i + 1);
    if (c.type === 'money') col.numFmt = '"R$" #,##0.00';
    if (c.type === 'date') col.numFmt = 'dd/mm/yyyy';
    if (c.type === 'datetime') col.numFmt = 'dd/mm/yyyy hh:mm';
  });
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export type PdfBlock =
  | { kind: 'heading'; text: string }
  | { kind: 'text'; text: string; muted?: boolean }
  | { kind: 'fields'; items: [string, string | null | undefined][] }
  | { kind: 'record'; items: [string, string | null | undefined][] }
  | { kind: 'table'; columns: { header: string; width: number; align?: 'left' | 'right' }[]; rows: string[][] }
  | { kind: 'spacer' }
  | { kind: 'pageBreak' };

/** Apresentação por fichas para a central de relatórios, sem tabelas de colunas. */
export function recordBlocks(blocks: PdfBlock[]): PdfBlock[] {
  return blocks.flatMap((block): PdfBlock[] => block.kind === 'fields' ? [{ ...block, kind: 'record' }]
    : block.kind === 'table' ? block.rows.map((row) => ({ kind: 'record', items: block.columns.map((column, index) => [column.header, row[index]]) }))
    : [block]);
}

/** Altura do logo no cabeçalho e espaço até o título, como no cabeçalho anterior (texto de 16 pt). */
const LOGO_HEIGHT = 18;
const HEADER_GAP = 15;

const C = {
  primary: tokenValues['color-primary'],
  text: tokenValues['color-text'],
  muted: tokenValues['color-text-muted'],
  border: tokenValues['color-gray-300'],
  bg: tokenValues['color-gray-100'],
};

/** Documento PDF A4 com cabeçalho do escritório, título e blocos. */
export function buildPdf(opts: { title: string; subtitle?: string; office?: string; blocks: PdfBlock[] }): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 48, bufferPages: true, font: fontPath('regular'), info: { Title: opts.title, Producer: 'Orvya' } });
    const F = brandFonts(doc);
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    const width = doc.page.width - 96;

    // Cabeçalho com o logo horizontal da marca (Azul Orvya, sem distorção) e o escritório ao lado.
    const top = doc.y;
    const logo = brandLogo();
    const logoWidth = Math.round(LOGO_HEIGHT * LOGO_RATIO);
    if (logo) doc.image(logo, 48, top, { height: LOGO_HEIGHT });
    else doc.fillColor(C.primary).fontSize(16).font(F.semibold).text('Orvya', 48, top, { lineBreak: false });
    if (opts.office) doc.fillColor(C.muted).fontSize(10).font(F.regular).text(opts.office, 48 + logoWidth + 14, top + 5, { width: width - logoWidth - 14, height: 12, ellipsis: true });
    doc.x = 48;
    doc.y = top + LOGO_HEIGHT + HEADER_GAP;
    doc.fillColor(C.text).fontSize(18).font(F.heading).text(opts.title);
    if (opts.subtitle) doc.fillColor(C.muted).fontSize(10).font(F.regular).text(opts.subtitle);
    doc.moveDown(0.6).strokeColor(C.border).moveTo(48, doc.y).lineTo(48 + width, doc.y).stroke().moveDown(0.8);

    for (const b of opts.blocks) {
      if (doc.y > doc.page.height - 100 && b.kind !== 'pageBreak') doc.addPage();
      switch (b.kind) {
        case 'heading':
          doc.moveDown(0.5).fillColor(C.text).font(F.heading).fontSize(12).text(b.text).moveDown(0.3);
          break;
        case 'text':
          doc.fillColor(b.muted ? C.muted : C.text).font(F.regular).fontSize(10).text(b.text, { width });
          break;
        case 'fields':
          for (const [k, v] of b.items) {
            doc.fillColor(C.muted).font(F.regular).fontSize(8).text(k.toUpperCase());
            doc.fillColor(C.text).fontSize(10).text(v && String(v).trim() ? String(v) : '—').moveDown(0.3);
          }
          break;
        case 'record': {
          // Ficha compacta: rótulos à esquerda, valores completos com quebra de linha.
          doc.font(F.regular).fontSize(9);
          const labelWidth = Math.min(132, Math.max(78, ...b.items.map(([label]) => doc.widthOfString(`${label}:`) + 8)));
          const valueWidth = width - labelWidth;
          const rows = b.items.map(([label, raw]) => {
            const value = raw?.trim() || '—';
            const labelHeight = doc.heightOfString(`${label}:`, { width: labelWidth - 6 });
            const height = Math.max(labelHeight, doc.heightOfString(value, { width: valueWidth }));
            return { label, value, labelHeight, height };
          });
          const height = rows.reduce((sum, row) => sum + row.height, 0) + 20;
          const bottom = doc.page.height - 60;
          // Mantém a ficha inteira quando ela cabe em uma página.
          if (height <= bottom - 48 && doc.y + height > bottom) doc.addPage();
          for (const row of rows) {
            if (doc.y + row.height > bottom && doc.y > 48) doc.addPage();
            const y = doc.y;
            const page = doc.page;
            doc.fillColor(C.muted).text(`${row.label}:`, 48, y, { width: labelWidth - 6 });
            doc.fillColor(C.text).text(row.value, 48 + labelWidth, y, { width: valueWidth });
            // Valores excepcionalmente longos podem continuar na página seguinte.
            if (doc.page === page) doc.y = Math.max(doc.y, y + row.labelHeight);
            doc.x = 48;
          }
          if (doc.y + 20 <= bottom) {
            doc.y += 10;
            doc.strokeColor(C.border).lineWidth(0.5).moveTo(48, doc.y).lineTo(48 + width, doc.y).stroke();
            doc.y += 10;
          }
          break;
        }
        case 'table': {
          const total = b.columns.reduce((a, c) => a + c.width, 0);
          const ws = b.columns.map((c) => (c.width / total) * width);
          const drawRow = (cells: string[], header: boolean) => {
            const y = doc.y;
            const h = Math.max(...cells.map((t, i) => doc.font(header ? F.semibold : F.regular).fontSize(header ? 8 : 9).heightOfString(t || ' ', { width: ws[i] - 8 }))) + 8;
            if (y + h > doc.page.height - 60) {
              doc.addPage();
              return drawRow(cells, header);
            }
            if (header) doc.rect(48, y, width, h).fill(C.bg);
            let x = 48;
            cells.forEach((t, i) => {
              doc.fillColor(header ? C.muted : C.text).font(header ? F.semibold : F.regular).fontSize(header ? 8 : 9)
                .text(t ?? '', x + 4, y + 4, { width: ws[i] - 8, align: b.columns[i].align ?? 'left' });
              x += ws[i];
            });
            doc.strokeColor(C.border).moveTo(48, y + h).lineTo(48 + width, y + h).stroke();
            doc.x = 48;
            doc.y = y + h;
          };
          drawRow(b.columns.map((c) => c.header.toUpperCase()), true);
          if (!b.rows.length) drawRow([b.columns.length ? 'Nenhum registro.' : ''].concat(b.columns.slice(1).map(() => '')), false);
          for (const r of b.rows) drawRow(r, false);
          doc.moveDown(0.5);
          break;
        }
        case 'spacer':
          doc.moveDown(1);
          break;
        case 'pageBreak':
          doc.addPage();
          break;
      }
    }
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      // O rodapé fica fora da área de conteúdo; não deve provocar uma nova página.
      const bottomMargin = doc.page.margins.bottom;
      doc.page.margins.bottom = 0;
      doc.fillColor(C.muted).fontSize(8).font(F.regular)
        .text(`Gerado pelo Orvya em ${new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })} — página ${i + 1} de ${range.count}`, 48, doc.page.height - 36, { width, align: 'center', lineBreak: false });
      doc.page.margins.bottom = bottomMargin;
    }
    doc.end();
  });
}

export const fmtDate = (d?: Date | string | null) =>
  d ? new Date(d).toLocaleDateString('pt-BR', { timeZone: 'UTC' }) : '';
export const fmtDateTime = (d?: Date | string | null) =>
  d ? new Date(d).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' }) : '';
export const fmtMoney = (v?: unknown) =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(v ?? 0));
export const htmlToText = (html?: string | null) =>
  (html ?? '').replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();
