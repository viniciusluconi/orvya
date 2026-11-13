import PDFDocument from 'pdfkit';
import { brandLogo } from '../../core/brand';
import { brandFonts } from '../../core/fonts';
import { tokenValues } from '../../core/tokens';
import type { ColumnKey, Sheet, SheetColumn } from '@orvya/shared/calc/presentation/sheet';

// Planilha de débitos em A4 retrato no design system do Orvya (docs/identidade-visual): Outfit SemiBold no título, Inter no
// texto (SemiBold nos destaques) com algarismos tabulares, Marinho e Grafite, painel dos parâmetros no fundo de campo, tabela com o cabeçalho sem caixa
// alta, bordas #E3E3E3 e divisórias #F0F0F0, números à direita, resumo à direita com o total em Bruma e rodapé paginado.

const C = {
  text: tokenValues['color-text'],
  muted: tokenValues['color-text-muted'],
  line: tokenValues['identity-line'],
  divider: tokenValues['identity-line-subtle'],
  field: tokenValues['identity-field'],
  mist: tokenValues['identity-mist'],
};

const PAGE_W = 595.28;
const PAGE_H = 841.89;
const LEFT = 48;
const RIGHT = PAGE_W - 48;
const CONTENT = RIGHT - LEFT;
const FOOTER = PAGE_H - 36; // linha de base aproximada do rodapé
const BOTTOM = FOOTER - 16; // limite do conteúdo de cada página

const SIZE = { title: 16, lead: 8.5, label: 7.5, body: 7.5, head: 7, note: 7, total: 9.5 };
const GAP = 1.6; // entrelinha extra (o corpo pequeno pede respiro)
const PAD_X = 4; // recuo do texto nas células
const PAD_Y = 4.5;
const RADIUS = 6; // cantos dos painéis (controles da marca)

/** Colunas que quebram linha; as demais (números, datas, nº) ficam numa linha só. */
const FLEX: ColumnKey[] = ['description', 'interestPeriod'];
/** Largura máxima natural das colunas flexíveis, para a sobra não ir toda para a descrição. */
const FLEX_MAX: Partial<Record<ColumnKey, number>> = { description: 150 };

/** Textos em caixa alta do modelo de exibição ("PLANILHA…", "TOTAIS", "TOTAL GERAL"): o design system não usa caixa alta. */
const sentence = (s: string) => (s.length > 1 && s === s.toUpperCase() && /\p{L}/u.test(s) ? s.charAt(0) + s.slice(1).toLocaleLowerCase('pt-BR') : s);

export function renderCalculationPdf(sheet: Sheet, user: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: LEFT, bufferPages: true, info: { Title: sentence(sheet.title), Producer: 'Orvya' } });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const F = brandFonts(doc);
    // Com a Inter, negativos com o sinal de menos tipográfico (alinha com os algarismos tabulares); a Helvetica usa WinAnsi,
    // que não o tem.
    const plain = (s: string) => (F.unicode ? s.replace(/(^|\s)-(?=\d)/g, '$1−') : s.replace(/−/g, '-'));
    const numeric = F.unicode ? (['tnum'] as PDFKit.Mixins.OpenTypeFeatures[]) : undefined;
    type Style = { font: string; size: number; color?: string; width?: number; align?: 'left' | 'right' | 'center'; tabular?: boolean };
    const write = (s: string, x: number, y: number, o: Style) => {
      doc.font(o.font).fontSize(o.size).fillColor(o.color ?? C.text);
      doc.text(plain(s), x, y, { width: o.width, align: o.align, lineBreak: o.width !== undefined, lineGap: GAP, features: o.tabular ? numeric : undefined });
    };
    const measure = (s: string, o: Style) => {
      doc.font(o.font).fontSize(o.size);
      return o.width === undefined
        ? doc.widthOfString(plain(s), { features: o.tabular ? numeric : undefined })
        : doc.heightOfString(plain(s) || ' ', { width: o.width, lineGap: GAP, features: o.tabular ? numeric : undefined });
    };

    let y = LEFT;
    /** Nova página quando `h` não cabe; devolve se quebrou. */
    const ensure = (h: number) => {
      if (y + h <= BOTTOM) return false;
      doc.addPage();
      y = LEFT;
      return true;
    };

    // Marca e título
    const logo = brandLogo();
    if (logo) doc.image(logo, LEFT, y - 6, { height: 18 });
    y += 26;
    const title = sentence(sheet.title);
    write(title, LEFT, y, { font: F.heading, size: SIZE.title, width: CONTENT });
    y += measure(title, { font: F.heading, size: SIZE.title, width: CONTENT }) + 2;
    if (sheet.description) {
      write(sheet.description, LEFT, y, { font: F.regular, size: SIZE.lead, color: C.muted, width: CONTENT });
      y += measure(sheet.description, { font: F.regular, size: SIZE.lead, width: CONTENT });
    }
    y += 12;

    // Parâmetros do cálculo: rótulo em Grafite e valor em Marinho, no painel com o fundo de campo
    if (sheet.headerLines.length) {
      const pairs = sheet.headerLines.map((line) => {
        const i = line.indexOf(':');
        return i > 0 ? { label: line.slice(0, i), value: line.slice(i + 1).trim() } : { label: '', value: line };
      });
      const labelW = Math.min(150, Math.max(0, ...pairs.map((p) => measure(p.label, { font: F.regular, size: SIZE.label }))) + 12);
      const valueW = CONTENT - 2 * 10 - labelW;
      const heights = pairs.map((p) => measure(p.value, { font: F.regular, size: SIZE.body, width: valueW }));
      const panelH = heights.reduce((a, h) => a + h + 3, 0) - 3 + 2 * 9;
      ensure(panelH);
      doc.roundedRect(LEFT, y, CONTENT, panelH, RADIUS).fill(C.field);
      let py = y + 9;
      pairs.forEach((p, i) => {
        if (p.label) write(p.label, LEFT + 10, py + 0.4, { font: F.regular, size: SIZE.label, color: C.muted, width: labelW - 8 });
        write(p.value, LEFT + 10 + labelW, py, { font: F.regular, size: SIZE.body, width: valueW });
        py += heights[i] + 3;
      });
      y += panelH + 16;
    }

    // Larguras pelo conteúdo: números, datas e nº numa linha; descrição e período dos juros com o que sobra
    const cols = sheet.columns;
    const cellsOf = (c: SheetColumn) => [...sheet.rows.map((r) => r.cells[c.key] ?? ''), c.key === 'description' ? '' : sheet.totals[c.key] ?? ''];
    const headWidth = (c: SheetColumn) => Math.max(...c.label.split(/\s+/).map((w) => measure(w, { font: F.semibold, size: SIZE.head })));
    /** Menor largura em que o cabeçalho cabe em até duas linhas ("Juros" / "(1,00% a.m.)"). */
    const headTwoLines = (c: SheetColumn) => {
      const words = c.label.split(/\s+/);
      const width = (part: string[]) => measure(part.join(' '), { font: F.semibold, size: SIZE.head });
      return words.length < 2 ? width(words) : Math.min(...words.slice(1).map((_, k) => Math.max(width(words.slice(0, k + 1)), width(words.slice(k + 1)))));
    };
    const natural = cols.map((c) => {
      const content = Math.max(0, ...cellsOf(c).map((t) => measure(t, { font: F.semibold, size: SIZE.body, tabular: true })));
      const full = Math.max(content, headTwoLines(c)) + 2 * PAD_X;
      return FLEX.includes(c.key) ? Math.min(full, FLEX_MAX[c.key] ?? full) : full;
    });
    const minimum = cols.map((c, i) => {
      if (!FLEX.includes(c.key)) return natural[i];
      // Período: cada data numa linha ("31/01/2024 a" / "01/10/2024"); descrição: a maior palavra.
      const words = cellsOf(c).flatMap((t) => t.split(/\s+/)).filter(Boolean);
      const widest = Math.max(headWidth(c), ...words.map((w) => measure(c.key === 'interestPeriod' ? `${w} a` : w, { font: F.regular, size: SIZE.body })));
      return Math.min(natural[i], widest + 2 * PAD_X);
    });
    let ws = [...minimum];
    let spare = CONTENT - ws.reduce((a, w) => a + w, 0);
    for (const key of ['interestPeriod', 'description'] as ColumnKey[]) {
      const i = cols.findIndex((c) => c.key === key);
      if (i < 0 || spare <= 0) continue;
      const add = Math.min(spare, natural[i] - ws[i]);
      ws[i] += add;
      spare -= add;
    }
    if (spare > 0) {
      const total = ws.reduce((a, w) => a + w, 0);
      ws = ws.map((w) => w + (spare * w) / total);
    } else if (spare < 0) {
      // Valores muito largos para A4: reduz todas na mesma proporção (as células quebram linha).
      const factor = CONTENT / ws.reduce((a, w) => a + w, 0);
      ws = ws.map((w) => w * factor);
    }
    const xs: number[] = [];
    ws.reduce((x, w) => (xs.push(x), x + w), LEFT);

    const drawHeader = () => {
      const h = Math.max(...cols.map((c, i) => measure(c.label, { font: F.semibold, size: SIZE.head, width: ws[i] - 2 * PAD_X }))) + 2 * PAD_Y;
      doc.rect(LEFT, y, CONTENT, h).fill(C.field);
      cols.forEach((c, i) =>
        write(c.label, xs[i] + PAD_X, y + PAD_Y, { font: F.semibold, size: SIZE.head, color: C.muted, width: ws[i] - 2 * PAD_X, align: c.numeric ? 'right' : 'left' }),
      );
      doc.rect(LEFT, y + h - 0.75, CONTENT, 0.75).fill(C.line);
      y += h;
    };
    /** Linha da tabela; `span` junta as primeiras colunas numa célula (o rótulo "Totais" ocupa nº e descrição). */
    const drawRow = (cells: string[], opts: { bold?: boolean; fill?: string; rule?: string; span?: number } = {}) => {
      const font = opts.bold ? F.semibold : F.regular;
      const span = opts.span ?? 1;
      const widthOf = (i: number) => (i === 0 ? ws.slice(0, span).reduce((a, w) => a + w, 0) : ws[i]);
      const visible = cells.map((t, i) => (i > 0 && i < span ? null : t));
      const h = Math.max(...visible.map((t, i) => (t === null ? 0 : measure(t, { font, size: SIZE.body, width: widthOf(i) - 2 * PAD_X, tabular: cols[i].numeric })))) + 2 * PAD_Y;
      if (ensure(h)) drawHeader();
      if (opts.fill) doc.rect(LEFT, y, CONTENT, h).fill(opts.fill);
      visible.forEach((t, i) => {
        if (!t) return;
        write(t, xs[i] + PAD_X, y + PAD_Y, { font, size: SIZE.body, width: widthOf(i) - 2 * PAD_X, align: cols[i].numeric ? 'right' : 'left', tabular: cols[i].numeric });
      });
      doc.rect(LEFT, y + h - 0.5, CONTENT, 0.5).fill(opts.rule ?? C.divider);
      y += h;
    };

    ensure(60);
    drawHeader();
    for (const r of sheet.rows) drawRow(cols.map((c) => r.cells[c.key] ?? ''));
    const descriptionAt = cols.findIndex((c) => c.key === 'description');
    const span = descriptionAt >= 0 ? descriptionAt + 1 : 1;
    doc.rect(LEFT, y - 0.5, CONTENT, 0.75).fill(C.line);
    drawRow(
      cols.map((c, i) => (i === 0 ? sentence(sheet.totals.description ?? '') : c.key === 'description' ? '' : sheet.totals[c.key] ?? '')),
      { bold: true, fill: C.field, rule: C.line, span },
    );

    // Resumo à direita: subtotais em Marinho, acréscimos em Grafite e o total geral em Bruma
    y += 14;
    const boxW = Math.min(300, CONTENT);
    const boxX = RIGHT - boxW;
    const valueW = 92;
    const labelW = boxW - valueW - 2 * 8;
    for (const s of sheet.summary) {
      const total = s.emphasis === 'total';
      const strong = s.emphasis !== 'normal';
      const size = total ? SIZE.total : SIZE.body + 0.5;
      const font = strong ? F.semibold : F.regular;
      const label = sentence(s.label);
      const value = s.sign ? `${s.sign} ${s.value}` : s.value;
      const h = Math.max(measure(label, { font, size, width: labelW }), measure(value, { font, size, width: valueW, tabular: true })) + (total ? 2 * 7 : 2 * 3.5);
      ensure(h + 4);
      if (total) {
        y += 4;
        doc.roundedRect(boxX, y, boxW, h, RADIUS).fill(C.mist);
      } else if (s.emphasis === 'subtotal') {
        doc.rect(boxX, y, boxW, 0.5).fill(C.divider);
      }
      const ty = y + (total ? 7 : 3.5);
      write(label, boxX + 8, ty, { font, size, color: strong ? C.text : C.muted, width: labelW });
      write(value, boxX + 8 + labelW, ty, { font, size, width: valueW, align: 'right', tabular: true });
      y += h;
    }

    // Notas (parcelas a vencer, data do cálculo e cobertura dos índices)
    if (sheet.notes.length) y += 12;
    for (const note of sheet.notes) {
      const h = measure(note, { font: F.regular, size: SIZE.note, width: CONTENT });
      ensure(h);
      write(note, LEFT, y, { font: F.regular, size: SIZE.note, color: C.muted, width: CONTENT });
      y += h + 3;
    }

    // Rodapé em todas as páginas: quem gerou e a paginação
    const range = doc.bufferedPageRange();
    for (let p = range.start; p < range.start + range.count; p++) {
      doc.switchToPage(p);
      const margin = doc.page.margins.bottom;
      doc.page.margins.bottom = 0; // escrever abaixo da margem sem abrir página nova
      doc.rect(LEFT, FOOTER - 8, CONTENT, 0.5).fill(C.divider);
      write(`Gerado por ${user} no Orvya`, LEFT, FOOTER - 2, { font: F.regular, size: SIZE.note, color: C.muted, width: CONTENT / 2 });
      write(`Página ${p - range.start + 1} de ${range.count}`, LEFT + CONTENT / 2, FOOTER - 2, { font: F.regular, size: SIZE.note, color: C.muted, width: CONTENT / 2, align: 'right' });
      doc.page.margins.bottom = margin;
    }
    doc.end();
  });
}
