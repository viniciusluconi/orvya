import { AlignmentType, Document as DocxDocument, Footer, Header, ImageRun, Packer, Paragraph, TextRun } from 'docx';
import PizZip from 'pizzip';
import { DocxReadError, fillDocx, imageSize, type DocxImage } from './docx';

/**
 * Peça do Assistente no padrão da base jurídica (Parte 11): a marcação da 11.3 vira o corpo de um .docx escrito dentro do
 * timbrado do escritório (11.7), com o padrão visual da 11.2.
 *
 * - Com o modelo Word do timbrado: as variáveis do modelo são preenchidas (cabeçalho, rodapé, logotipo) e o corpo dele
 *   é trocado pela peça; cabeçalho, rodapé, margens e estilos ficam como o escritório fez.
 * - Sem modelo: um timbrado montado com o cadastro do escritório (logotipo centralizado no cabeçalho; endereço,
 *   telefone, e-mail e site no rodapé), A4, margens de 2,5 cm, Arial 12 e entrelinhas 1,3.
 *
 * Fecho, local e data e as assinaturas entram sozinhos no fim (ou em `@ENCERRAMENTO`), com os signatários do cadastro.
 */

export interface PieceSigner {
  name: string;
  oab: string;
  /** ALL assina toda peça; WHEN_INDICATED só quando a peça pede (`@ASSINATURA: nome`). */
  signs: 'ALL' | 'WHEN_INDICATED';
}

export interface PieceOffice {
  name: string;
  /** Cidade das peças (bloco 0.1). */
  city: string;
  /** Data de hoje por extenso ("15 de dezembro de 2026"). */
  dateLong: string;
  /** Linhas do rodapé do timbrado montado (sem modelo). */
  footer: string[];
  signers: PieceSigner[];
  /** Bloco de assinaturas do modelo de timbrado (a tabela com as OABs), usado quando o cadastro não tem signatários. */
  signatureBlock?: string | null;
}

export interface PieceInput {
  /** Modelo Word do timbrado do escritório; null monta o timbrado com o cadastro. */
  template: Buffer | null;
  /** Variáveis do modelo (dados do escritório, do processo e da pessoa). */
  values: ReadonlyMap<string, string>;
  logo: DocxImage | null;
  markup: string;
  office: PieceOffice;
}

export interface PieceResult {
  docx: Buffer;
  warnings: string[];
}

/** 2 cm, 5 cm e a largura útil da página A4 com margens de 2,5 cm, em twips. */
const CM2 = 1134;
const CM5 = 2835;
const TEXT_WIDTH = 9070;
/** Uma linha de Arial 12 com entrelinhas 1,3: o "uma linha em branco entre parágrafos". */
const GAP = 240;
const LINE = 312;

// ---------- XML ----------

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

interface RunStyle {
  b?: boolean;
  i?: boolean;
  size?: number;
}

function run(text: string, s: RunStyle = {}): string {
  if (!text) return '';
  const rPr = [
    s.b ? '<w:b/><w:bCs/>' : '',
    s.i ? '<w:i/><w:iCs/>' : '',
    s.size ? `<w:sz w:val="${s.size}"/><w:szCs w:val="${s.size}"/>` : '',
  ].join('');
  return `<w:r>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ''}<w:t xml:space="preserve">${esc(text)}</w:t></w:r>`;
}

interface ParaStyle {
  jc?: 'both' | 'center' | 'left' | 'right';
  firstLine?: number;
  left?: number;
  before?: number;
  after?: number;
  line?: number;
  keepNext?: boolean;
  keepLines?: boolean;
}

function para(runs: string, p: ParaStyle = {}): string {
  const pPr = [
    p.keepNext ? '<w:keepNext/>' : '',
    p.keepLines ? '<w:keepLines/>' : '',
    `<w:spacing w:before="${p.before ?? 0}" w:after="${p.after ?? 0}" w:line="${p.line ?? LINE}" w:lineRule="auto"/>`,
    p.firstLine || p.left ? `<w:ind w:left="${p.left ?? 0}" w:firstLine="${p.firstLine ?? 0}"/>` : '<w:ind w:left="0" w:firstLine="0"/>',
    `<w:jc w:val="${p.jc ?? 'both'}"/>`,
  ].join('');
  return `<w:p><w:pPr>${pPr}</w:pPr>${runs}</w:p>`;
}

const blank = (keepNext = false) => para('', { after: 0, keepNext });

// ---------- Texto com negrito e itálico ----------

/** Espaço inseparável entre "R$", "§", "nº" ou "art." e o número (11.2). */
export function noBreaks(text: string): string {
  return text.replace(/(R\$|§§?|\bn[º°]|\bN[º°]|\barts?\.|\bArts?\.|\binc\.|\bfls?\.)[ \t]+(?=[\dIVXLC])/g, '$1 ');
}

/** `***ambos***`, `**negrito**` e `*itálico*` em trechos. Marcação sem fechamento vale até o fim da linha. */
export function inline(text: string, base: RunStyle = {}): string {
  const parts = noBreaks(text).split(/(\*\*\*|\*\*|\*(?=\S)|(?<=\S)\*)/);
  let b = false;
  let i = false;
  let out = '';
  for (const part of parts) {
    if (part === '***') {
      b = !b;
      i = !i;
    } else if (part === '**') b = !b;
    else if (part === '*') i = !i;
    else out += run(part, { ...base, b: base.b || b, i: base.i || i });
  }
  return out;
}

/** Caixa alta (a marcação de negrito e itálico não muda). */
const upperText = (s: string) => s.toLocaleUpperCase('pt-BR');

// ---------- Marcação (11.3) ----------

type Line =
  | { kind: 'address' | 'preamble' | 'title' | 'h1' | 'h2' | 'h3' | 'quote' | 'center' | 'flat' | 'indent' | 'text'; text: string }
  | { kind: 'autos'; text: string }
  | { kind: 'row'; cells: string[] }
  | { kind: 'break' | 'space' | 'closing' };

interface Settings {
  closing: string | null;
  date: string | null;
  city: string | null;
  placeDate: string | null;
  signature: string | null;
}

const TAGS: Record<string, Line['kind']> = {
  ENDERECAMENTO: 'address',
  AUTOS: 'autos',
  PREAMBULO: 'preamble',
  TITULO: 'title',
  CENTRO: 'center',
  SEMRECUO: 'flat',
  RECUO: 'indent',
};

const ascii = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();

export function parseMarkup(markup: string): { lines: Line[]; settings: Settings; warnings: string[] } {
  const settings: Settings = { closing: null, date: null, city: null, placeDate: null, signature: null };
  const lines: Line[] = [];
  const warnings: string[] = [];
  for (const raw of markup.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const tag = /^@([A-Za-zÇçÃãÉéÍíÕõÔôÂâÊê]+)\s*(?::\s*(.*))?$/.exec(line);
    if (tag) {
      const name = ascii(tag[1]);
      const value = (tag[2] ?? '').trim();
      if (name === 'FECHO') settings.closing = value;
      else if (name === 'DATA') settings.date = value;
      else if (name === 'CIDADE') settings.city = value;
      else if (name === 'LOCALDATA') settings.placeDate = value;
      else if (name === 'ASSINATURA' || name === 'ASSINATURAS') settings.signature = value;
      else if (name === 'QUEBRA') lines.push({ kind: 'break' });
      else if (name === 'ESPACO') lines.push({ kind: 'space' });
      else if (name === 'ENCERRAMENTO') lines.push({ kind: 'closing' });
      else if (TAGS[name] && value) lines.push({ kind: TAGS[name], text: value } as Line);
      else if (!TAGS[name]) lines.push({ kind: 'text', text: line });
      continue;
    }
    if (line.startsWith('|')) {
      if (/^\|?[\s:|-]+\|?$/.test(line) && line.includes('-')) continue;
      lines.push({ kind: 'row', cells: line.replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim()) });
      continue;
    }
    const heading = /^(#{1,3})\s+(.*)$/.exec(line);
    if (heading) {
      lines.push({ kind: (['h1', 'h2', 'h3'] as const)[heading[1].length - 1], text: heading[2] });
      continue;
    }
    if (line.startsWith('>')) {
      lines.push({ kind: 'quote', text: line.replace(/^>\s?/, '') });
      continue;
    }
    // Marcador de lista do Markdown vira o "•" do texto (11.3: itens ficam como parágrafos).
    lines.push({ kind: 'text', text: line.replace(/^[-–]\s+/, '• ') });
  }
  for (const l of lines) {
    if ('text' in l && (l.text.match(/\*\*/g)?.length ?? 0) % 2 === 1) {
      warnings.push(`Negrito sem fechamento em «${l.text.slice(0, 60)}».`);
    }
  }
  return { lines, settings, warnings };
}

// ---------- Corpo ----------

function table(rows: string[][]): string {
  const cols = Math.max(...rows.map((r) => r.length));
  const width = Math.floor(TEXT_WIDTH / cols);
  const border = (side: string) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="A6A6A6"/>`;
  const numeric = (s: string) => /^[\s(]*-?(?:R\$\s?)?[\d.,]+%?\)?$/.test(s.replace(/ /g, ' '));
  const body = rows
    .map((row, r) => {
      const header = r === 0;
      const cells = Array.from({ length: cols }, (_, c) => row[c] ?? '')
        .map((cell) => {
          const shd = header ? '<w:shd w:val="clear" w:color="auto" w:fill="EDEDED"/>' : '';
          const jc = !header && numeric(cell) ? 'right' : 'left';
          return `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/>${shd}</w:tcPr>${para(inline(cell, { b: header, size: 20 }), { jc, before: 40, after: 40, line: 240 })}</w:tc>`;
        })
        .join('');
      return `<w:tr><w:trPr><w:cantSplit/>${header ? '<w:tblHeader/>' : ''}</w:trPr>${cells}</w:tr>`;
    })
    .join('');
  const borders = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(border).join('');
  const grid = Array.from({ length: cols }, () => `<w:gridCol w:w="${width}"/>`).join('');
  return (
    `<w:tbl><w:tblPr><w:tblW w:w="${width * cols}" w:type="dxa"/><w:jc w:val="center"/><w:tblBorders>${borders}</w:tblBorders>` +
    `<w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="80" w:type="dxa"/><w:right w:w="80" w:type="dxa"/></w:tblCellMar></w:tblPr>` +
    `<w:tblGrid>${grid}</w:tblGrid>${body}</w:tbl>`
  );
}

/** Quem assina: todos os que assinam sempre, ou os indicados em `@ASSINATURA` (pelo nome ou pela OAB). */
function chooseSigners(rule: string | null, signers: PieceSigner[], warnings: string[]): PieceSigner[] {
  const r = (rule ?? '').trim();
  const key = ascii(r);
  if (key === 'NENHUMA' || key === 'NENHUM') return [];
  if (!r || key === 'TODOS' || key === 'TODAS') {
    const always = signers.filter((s) => s.signs === 'ALL');
    return always.length ? always : signers;
  }
  const wanted = r.split(/\s*(?:[;,]|\se\s)\s*/).filter(Boolean);
  const picked: PieceSigner[] = [];
  for (const w of wanted) {
    const k = ascii(w).replace(/[^A-Z0-9]/g, '');
    const found = signers.find((s) => {
      const name = ascii(s.name).replace(/[^A-Z0-9]/g, '');
      const oab = ascii(s.oab).replace(/[^A-Z0-9]/g, '');
      return (k.length >= 3 && (name.includes(k) || k.includes(name))) || (oab && k.includes(oab.replace(/^OAB/, '')));
    });
    if (found && !picked.includes(found)) picked.push(found);
    else if (!found) warnings.push(`Signatário «${w}» não está no cadastro do escritório.`);
  }
  return picked;
}

function closing(settings: Settings, office: PieceOffice, warnings: string[]): string {
  const out: string[] = [];
  const closingText = settings.closing === null || settings.closing === '' ? 'Termos em que, pede deferimento.' : settings.closing;
  const hasClosing = ascii(closingText) !== 'NENHUM';
  if (hasClosing) out.push(para(inline(closingText), { jc: 'center', before: GAP, after: GAP, keepNext: true }));
  const city = settings.city || office.city;
  const date = settings.date || office.dateLong;
  const placeDate = settings.placeDate ?? '';
  if (ascii(placeDate) !== 'NENHUM') {
    const text = placeDate || (city ? `${city}, ${date}.` : `${date}.`);
    if (!placeDate && !city) warnings.push('Cidade das peças não cadastrada: o local ficou de fora da data.');
    out.push(para(inline(text), { jc: 'center', before: hasClosing ? 0 : GAP, after: GAP, keepNext: true }));
  }
  const noSignature = ['NENHUMA', 'NENHUM'].includes(ascii(settings.signature ?? ''));
  if (!office.signers.length && !noSignature && office.signatureBlock) {
    // Sem signatários no cadastro: as assinaturas do próprio modelo de timbrado, como o escritório as escreveu.
    out.push(office.signatureBlock);
    return out.join('');
  }
  const signers = chooseSigners(settings.signature, office.signers, warnings);
  if (!signers.length && !noSignature) {
    warnings.push('Sem advogados signatários no cadastro do escritório: a peça saiu sem assinaturas.');
  }
  if (signers.length) {
    const perRow = signers.length === 1 ? 1 : 2;
    const width = Math.floor(TEXT_WIDTH / perRow);
    const none = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((s) => `<w:${s} w:val="none" w:sz="0" w:space="0" w:color="auto"/>`).join('');
    const rows: string[] = [];
    for (let i = 0; i < signers.length; i += perRow) {
      const group = signers.slice(i, i + perRow);
      const cells = Array.from({ length: perRow }, (_, c) => group[c])
        .map((s) => {
          const content = s
            ? para(run(s.name, { b: true }), { jc: 'center', keepNext: true, keepLines: true }) + (s.oab ? para(run(s.oab, { b: true }), { jc: 'center', keepLines: true }) : '')
            : para('', { jc: 'center' });
          return `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/><w:vAlign w:val="bottom"/></w:tcPr>${content}</w:tc>`;
        })
        .join('');
      rows.push(`<w:tr><w:trPr><w:cantSplit/><w:trHeight w:val="1134"/><w:jc w:val="center"/></w:trPr>${cells}</w:tr>`);
    }
    const grid = Array.from({ length: perRow }, () => `<w:gridCol w:w="${width}"/>`).join('');
    out.push(
      `<w:tbl><w:tblPr><w:tblW w:w="${width * perRow}" w:type="dxa"/><w:jc w:val="center"/><w:tblBorders>${none}</w:tblBorders><w:tblLayout w:type="fixed"/>` +
        `<w:tblCellMar><w:left w:w="0" w:type="dxa"/><w:right w:w="0" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${grid}</w:tblGrid>${rows.join('')}</w:tbl>`,
    );
  }
  return out.join('');
}

/** O corpo da peça em WordprocessingML (filhos de `<w:body>`, sem o `<w:sectPr>`). */
export function pieceBody(markup: string, office: PieceOffice): { xml: string; warnings: string[] } {
  const { lines, settings, warnings } = parseMarkup(markup);
  const out: string[] = [];
  let closed = false;
  for (let n = 0; n < lines.length; n++) {
    const l = lines[n];
    const next = lines[n + 1];
    switch (l.kind) {
      case 'address':
        out.push(para(inline(upperText(l.text), { b: true }), { jc: 'both', after: 0 }), blank(), blank(), blank());
        break;
      case 'autos': {
        const text = /\bn\.?\s?[º°]|:/i.test(l.text) ? l.text : `Autos nº ${l.text}`;
        out.push(para(inline(text, { b: true }), { jc: 'left', after: 0, keepNext: next?.kind === 'autos' }));
        if (next?.kind !== 'autos') out.push(blank(), blank(), blank());
        break;
      }
      case 'title':
        out.push(para(inline(upperText(l.text), { b: true }), { jc: 'center', before: GAP, after: GAP, keepNext: true }));
        break;
      case 'h1':
        out.push(para(inline(upperText(l.text), { b: true }), { firstLine: CM2, before: GAP, after: GAP, keepNext: true }));
        break;
      case 'h2':
        out.push(para(inline(l.text, { b: true }), { firstLine: CM2, after: GAP, keepNext: true }));
        break;
      case 'h3':
        out.push(para(inline(l.text, { b: true, i: true }), { firstLine: CM2, after: GAP, keepNext: true }));
        break;
      case 'quote':
        out.push(para(inline(l.text, { size: 20 }), { left: CM5, after: GAP, line: 240 }));
        break;
      case 'center':
        out.push(para(inline(l.text), { jc: 'center', after: GAP }));
        break;
      case 'flat':
        out.push(para(inline(l.text), { after: next?.kind === 'flat' ? 0 : GAP, keepNext: next?.kind === 'flat' }));
        break;
      case 'indent':
        out.push(para(inline(l.text), { left: CM2, after: GAP }));
        break;
      case 'row': {
        const rows = [l.cells];
        while (lines[n + 1]?.kind === 'row') rows.push((lines[++n] as { cells: string[] }).cells);
        out.push(table(rows), blank());
        break;
      }
      case 'break':
        out.push('<w:p><w:r><w:br w:type="page"/></w:r></w:p>');
        break;
      case 'space':
        out.push(blank());
        break;
      case 'closing':
        out.push(closing(settings, office, warnings));
        closed = true;
        break;
      default:
        out.push(para(inline(l.text), { firstLine: CM2, after: GAP }));
    }
  }
  if (!closed) out.push(closing(settings, office, warnings));
  // O corpo termina num parágrafo (o Word exige um depois da última tabela).
  out.push(blank());
  return { xml: out.join(''), warnings };
}

// ---------- Timbrado ----------

/** Troca o corpo do documento pelo da peça, mantendo a seção final (margens, cabeçalho e rodapé). */
export function replaceBody(documentXml: string, bodyXml: string): string {
  const open = /<w:body(?:\s[^>]*)?>/.exec(documentXml);
  const close = documentXml.lastIndexOf('</w:body>');
  if (!open || close < 0) throw new DocxReadError();
  const start = open.index + open[0].length;
  const inner = documentXml.slice(start, close);
  const at = inner.lastIndexOf('<w:sectPr');
  const section = at >= 0 && /^<w:sectPr\b[\s\S]*(?:<\/w:sectPr>|\/>)\s*$/.test(inner.slice(at)) ? inner.slice(at) : '';
  return documentXml.slice(0, start) + bodyXml + section + documentXml.slice(close);
}

/** A última tabela do corpo do modelo que traz uma OAB: o bloco de assinaturas do escritório. */
export function signatureTable(documentXml: string): string | null {
  const tables = documentXml.match(/<w:tbl>[\s\S]*?<\/w:tbl>/g) ?? [];
  const text = (xml: string) => (xml.match(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g) ?? []).map((t) => t.replace(/<[^>]+>/g, '')).join(' ');
  const found = tables.filter((t) => !t.includes('<w:tbl>', 1) && /\bOAB\b/i.test(text(t)));
  return found.length ? found[found.length - 1] : null;
}

/** Logotipo em no máximo 6 cm × 2 cm, em pixels a 96 dpi. */
function logoPixels(logo: DocxImage): { width: number; height: number } | null {
  const size = imageSize(logo);
  if (!size || size.width <= 0 || size.height <= 0) return null;
  const scale = Math.min(227 / size.width, 76 / size.height);
  return { width: Math.round(size.width * scale), height: Math.round(size.height * scale) };
}

/** Timbrado montado com o cadastro, para o escritório que não tem modelo Word de timbrado. */
async function officeLetterhead(office: PieceOffice, logo: DocxImage | null): Promise<Buffer> {
  const pixels = logo ? logoPixels(logo) : null;
  const headerChildren =
    logo && pixels
      ? [new ImageRun({ type: logo.extension === 'jpeg' ? 'jpg' : logo.extension, data: logo.data, transformation: pixels })]
      : [new TextRun({ text: office.name, bold: true, size: 26 })];
  const doc = new DocxDocument({
    creator: office.name,
    styles: {
      default: {
        document: { run: { font: 'Arial', size: 24 }, paragraph: { spacing: { line: LINE, after: 0 }, alignment: AlignmentType.JUSTIFIED } },
      },
    },
    sections: [
      {
        properties: {
          page: { size: { width: 11906, height: 16838 }, margin: { top: 1418, right: 1418, bottom: 1418, left: 1418, header: 709, footer: 709 } },
        },
        headers: { default: new Header({ children: [new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 240 }, children: headerChildren })] }) },
        footers: {
          default: new Footer({
            children: office.footer
              .filter(Boolean)
              .map((text) => new Paragraph({ alignment: AlignmentType.CENTER, spacing: { line: 240 }, children: [new TextRun({ text, size: 16, color: '595959' })] })),
          }),
        },
        children: [new Paragraph({ children: [] })],
      },
    ],
  });
  return Buffer.from(await Packer.toBuffer(doc));
}

/** Gera o .docx da peça no timbrado. Lança `DocxReadError`/`DocxVariablesError` se o modelo do timbrado não servir. */
export async function buildPiece(input: PieceInput): Promise<PieceResult> {
  const base = input.template
    ? await fillDocx(input.template, input.values, async () => input.logo)
    : await officeLetterhead(input.office, input.logo);
  const zip = new PizZip(base);
  const document = zip.file('word/document.xml');
  if (!document) throw new DocxReadError();
  const original = document.asText();
  const office = input.template && !input.office.signers.length ? { ...input.office, signatureBlock: signatureTable(original) } : input.office;
  const { xml, warnings } = pieceBody(input.markup, office);
  zip.file('word/document.xml', replaceBody(original, xml));
  // Sem controle de alterações (11.1).
  const settings = zip.file('word/settings.xml');
  if (settings) zip.file('word/settings.xml', settings.asText().replace(/<w:trackRevisions\b[^>]*\/>/g, ''));
  return { docx: zip.generate({ type: 'nodebuffer', compression: 'DEFLATE' }), warnings };
}
