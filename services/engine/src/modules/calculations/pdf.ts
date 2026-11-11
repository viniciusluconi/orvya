import PDFDocument from 'pdfkit';
import { brandLogo } from '../../core/brand';
import { tokenValues } from '../../core/tokens';
import type { ColumnKey, Sheet } from '@orvya/shared/calc/presentation/sheet';

// Planilha de débitos em A4 retrato, no layout do modelo aprovado: marca, título centralizado,
// cabeçalho do cálculo, tabela das parcelas com totais e o resumo alinhado à direita.

// Cores da identidade visual: texto em Marinho, secundário em Grafite, linhas e fundo do cabeçalho da tabela nos cinzas
// frios da marca.
const TEXT = tokenValues['color-text'];
const MUTED = tokenValues['color-text-muted'];
const FAINT = tokenValues['identity-neutral-500'];
const RULE = tokenValues['identity-line'];
const BORDER = tokenValues['identity-neutral-300'];
const HEAD_BG = tokenValues['identity-field'];
const REGULAR = 'Helvetica'; // métricas idênticas às da Arial do modelo
const BOLD = 'Helvetica-Bold';
const ASCENT = 718; // das duas Helvetica; o pdfkit posiciona o texto pelo topo dessa altura

const LEFT = 48;
const RIGHT = 547.42;
const BOTTOM = 841.92 - 48;
const BODY = 6.96; // corpo do texto
const SMALL = 6; // "Gerado por" e cabeçalho da tabela
const STEP = 8.68; // entrelinha do corpo
const PAD_X = 3.48; // recuo do texto nas células
const PAD_TOP = 4.08;
const PAD_BOTTOM = 2.28;
const LINE = 0.96; // borda inferior das linhas da tabela

/** Larguras do modelo (pt); outras combinações de colunas são escaladas à largura da página. */
const WIDTH: Record<ColumnKey, number> = {
  seq: 32.544,
  description: 62.64,
  date: 55.944,
  value: 62.4,
  updatedValue: 69.384,
  interest: 75.36,
  interestPeriod: 89.424,
  penalty: 62.4,
  total: 51.72,
};

/** As fontes padrão do PDF usam WinAnsi, que não tem o sinal de menos tipográfico. */
const ansi = (s: string) => s.replace(/−/g, '-');

export function renderCalculationPdf(sheet: Sheet, user: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: LEFT, info: { Title: sheet.title, Producer: 'Orvya' } });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    /** Escreve com a linha de base em `baseline`. */
    const write = (
      text: string,
      x: number,
      baseline: number,
      font: string,
      size: number,
      color: string,
      opts: PDFKit.Mixins.TextOptions = {},
    ) => {
      doc.font(font).fontSize(size).fillColor(color);
      const lineGap = STEP - doc.currentLineHeight(true);
      doc.text(ansi(text), x, baseline - (ASCENT * size) / 1000, {
        lineBreak: !!opts.width,
        lineGap,
        ...opts,
      });
    };
    const lines = (text: string, font: string, size: number, width: number) => {
      doc.font(font).fontSize(size);
      const h = doc.heightOfString(ansi(text) || ' ', { width, lineGap: STEP - doc.currentLineHeight(true) });
      return Math.max(1, Math.round(h / STEP));
    };

    // Marca e título
    const brand = brandLogo();
    if (brand) doc.image(brand, LEFT, 45.8, { height: 16 });
    doc.font(BOLD).fontSize(12);
    const titleW = doc.widthOfString(sheet.title);
    write(sheet.title, (LEFT + RIGHT - titleW) / 2, 59.28, BOLD, 12, TEXT, { lineBreak: false });

    let y = 96.74;
    if (sheet.description) {
      write(sheet.description, LEFT, y, REGULAR, SMALL, FAINT, { width: RIGHT - LEFT });
      y += STEP;
    }
    write(`Gerado por ${user}`, LEFT, y, REGULAR, SMALL, FAINT, { lineBreak: false });
    doc.rect(45.84, y + 4.32, 501.46, 0.48).fill(RULE);

    // Cabeçalho do cálculo: rótulo em negrito até os dois-pontos
    y += 15.24;
    for (const line of sheet.headerLines) {
      const i = line.indexOf(':');
      const label = i > 0 ? line.slice(0, i) : '';
      const rest = i > 0 ? line.slice(i) : line;
      doc.font(BOLD).fontSize(BODY);
      const lw = label ? doc.widthOfString(ansi(label)) : 0;
      if (label) write(label, LEFT, y, BOLD, BODY, TEXT, { lineBreak: false });
      write(rest, LEFT + lw, y, REGULAR, BODY, TEXT, { width: RIGHT - LEFT - lw });
      y += lines(rest, REGULAR, BODY, RIGHT - LEFT - lw) * STEP;
    }

    // Tabela
    const cols = sheet.columns;
    const scale = (RIGHT - LEFT) / cols.reduce((a, c) => a + WIDTH[c.key], 0);
    const xs: number[] = [];
    cols.reduce((x, c) => (xs.push(x), x + WIDTH[c.key] * scale), LEFT);
    const ws = cols.map((c) => WIDTH[c.key] * scale);
    const border = (at: number) => doc.rect(LEFT, at, RIGHT - LEFT, LINE).fill(BORDER);

    const drawHeader = (top: number) => {
      const n = Math.max(...cols.map((c, i) => lines(c.label.toUpperCase(), BOLD, SMALL, ws[i] - 2 * PAD_X)));
      const h = 14.76 + (n - 1) * 7.2;
      doc.rect(LEFT, top, RIGHT - LEFT, h).fill(HEAD_BG);
      cols.forEach((c, i) =>
        write(c.label.toUpperCase(), xs[i] + 3.96, top + 9.6, BOLD, SMALL, MUTED, {
          width: ws[i] - 3.96 - PAD_X,
          lineGap: 7.2 - doc.font(BOLD).fontSize(SMALL).currentLineHeight(true),
        }),
      );
      border(top + h);
      return top + h + LINE;
    };
    const cellText = (key: ColumnKey, v: string) => (key === 'interestPeriod' ? v.replace(' a ', '\na\n') : v);
    /** Linha da tabela; `extra` reproduz a folga maior da linha de totais. */
    const drawRow = (cells: string[], bold: boolean, extra: number) => {
      const font = bold ? BOLD : REGULAR;
      const n = Math.max(...cells.map((t, i) => lines(t, font, BODY, ws[i] - 2 * PAD_X)));
      const h = PAD_TOP + n * STEP + extra + PAD_BOTTOM;
      if (y + h + LINE > BOTTOM) {
        doc.addPage();
        y = drawHeader(LEFT);
      }
      cells.forEach((t, i) => {
        if (!t) return;
        const right = cols[i].key === 'total';
        write(t, xs[i] + PAD_X, y + PAD_TOP + 6.6, font, BODY, TEXT, {
          width: ws[i] - PAD_X - (right ? 4.06 : PAD_X),
          align: right ? 'right' : 'left',
        });
      });
      border(y + h);
      y += h + LINE;
    };

    y = drawHeader(y + 22.8 - STEP);
    for (const r of sheet.rows) drawRow(cols.map((c) => cellText(c.key, r.cells[c.key] ?? '')), false, 0);
    drawRow(
      cols.map((c, i) => (i === 0 ? sheet.totals.description ?? '' : c.key === 'description' ? '' : sheet.totals[c.key] ?? '')),
      true,
      STEP,
    );

    // Resumo
    y += 6.6;
    for (const s of sheet.summary) {
      if (y + 2 > BOTTOM) {
        doc.addPage();
        y = LEFT + 6.6;
      }
      const label = s.label.toUpperCase();
      write(label, LEFT, y, REGULAR, BODY, MUTED, { width: 467.4 - LEFT, align: 'right' });
      write(s.sign ? `${s.sign} ${s.value}` : s.value, 470, y, s.emphasis === 'total' ? BOLD : REGULAR, BODY, TEXT, {
        width: 545.8 - 470,
        align: 'right',
      });
      y += Math.max(lines(label, REGULAR, BODY, 467.4 - LEFT) * STEP, 9.44);
    }

    // Observação das parcelas a vencer (marcadas com * na tabela)
    for (const note of sheet.notes.filter((n) => n.startsWith('(*)'))) {
      y += 6;
      write(note, LEFT, y, REGULAR, BODY, MUTED, { width: RIGHT - LEFT });
    }
    doc.end();
  });
}
