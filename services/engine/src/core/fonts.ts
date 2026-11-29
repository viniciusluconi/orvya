import { join } from 'node:path';
import PDFDocument from 'pdfkit';

/** Faces da Inter registradas no documento, pelo nome usado em `doc.font()`. */
export interface BrandFaces {
  regular: string;
  italic: string;
  medium: string;
  mediumItalic: string;
  heading: string;
}

/** Inter Regular (400) para texto, Inter Display Regular nos títulos, com Inter Medium para ênfase e cabeçalhos de tabela (licença OFL em Inter-OFL.txt). */
const FILES = {
  regular: 'Inter-Regular.ttf',
  italic: 'Inter-Italic.ttf',
  medium: 'Inter-Medium.ttf',
  mediumItalic: 'Inter-MediumItalic.ttf',
  heading: 'InterDisplay-Regular.ttf',
} as const;

/**
 * Reserva só para o que a Inter não desenha (como o ○): o trecho sai na Roboto do mesmo peso e estilo
 * (licença OFL em Roboto-OFL.txt), no meio da mesma linha.
 */
const FALLBACK_FILES: Record<keyof typeof FILES, string> = {
  regular: 'Roboto-Regular.ttf',
  italic: 'Roboto-Italic.ttf',
  medium: 'Roboto-Medium.ttf',
  mediumItalic: 'Roboto-MediumItalic.ttf',
  heading: 'Roboto-Regular.ttf',
};

const FACES = {
  regular: 'Inter-Regular',
  italic: 'Inter-Italic',
  medium: 'Inter-Medium',
  mediumItalic: 'Inter-MediumItalic',
  heading: 'InterDisplay-Regular',
} as const;

const FALLBACK_FACES: Record<string, string> = {
  [FACES.regular]: 'Roboto-Regular',
  [FACES.italic]: 'Roboto-Italic',
  [FACES.medium]: 'Roboto-Medium',
  [FACES.mediumItalic]: 'Roboto-MediumItalic',
  [FACES.heading]: 'Roboto-Regular',
};

/**
 * Espaços e hífens que a fonte não tiver, desenhados com o espaço e o hífen dela: o espaço não separável dos valores em
 * reais (o `Intl` põe um entre "R$" e o número) continua sem quebrar a linha, só muda o desenho.
 */
const ALIASES: Record<number, number> = {
  0x00a0: 0x20, 0x2007: 0x20, 0x2008: 0x20, 0x2009: 0x20, 0x202f: 0x20,
  0x2010: 0x2d, 0x2011: 0x2d, 0x2012: 0x2d, 0x2215: 0x2f,
};

export const FONT_DIR = join(process.cwd(), 'public/fonts');
export const fontPath = (face: keyof typeof FILES) => join(FONT_DIR, FILES[face]);
export const fallbackFontPath = (face: keyof typeof FILES) => join(FONT_DIR, FALLBACK_FILES[face]);

/** Nome da fonte indicado nos DOCX e nas planilhas XLSX (onde não estiver instalada, o editor usa a de substituição). */
export const FONT_NAME = 'Inter';

interface FontkitFont {
  hasGlyphForCodePoint(codePoint: number): boolean;
  _cmapProcessor: { lookup(codePoint: number, variationSelector?: number): number };
}
type Doc = PDFKit.PDFDocument & { _font?: { font?: FontkitFont; lineGap: number } };

const aliased = new WeakSet<object>();

/**
 * Prepara a face da Inter carregada, em memória (o arquivo da fonte não muda): sem o espaço entre linhas do hhea
 * (a Inter já vem com 0, como no app), e com os ALIASES no mapa de caracteres.
 */
function prepareFace(doc: Doc) {
  const embedded = doc._font;
  const cmap = embedded?.font?._cmapProcessor;
  if (!embedded || !cmap || aliased.has(cmap)) return;
  aliased.add(cmap);
  embedded.lineGap = 0;
  const lookup = cmap.lookup.bind(cmap);
  cmap.lookup = (codePoint, variationSelector) => lookup(codePoint, variationSelector) || (ALIASES[codePoint] ? lookup(ALIASES[codePoint], variationSelector) : 0);
}

/** Divide o texto em trechos da Inter e da reserva, pelo que a fonte atual desenha. */
function splitByCoverage(text: string, font: FontkitFont): { text: string; fallback: boolean }[] {
  const parts: { text: string; fallback: boolean }[] = [];
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    const fallback = code > 0x20 && char !== '\n' && !font.hasGlyphForCodePoint(code);
    const last = parts[parts.length - 1];
    if (last && last.fallback === fallback) last.text += char;
    else parts.push({ text: char, fallback });
  }
  return parts;
}

/**
 * Faz o documento trocar para a reserva só nos caracteres que a Inter não tem, em `text()` e `widthOfString()`: o
 * trecho sem cobertura sai na Roboto do mesmo peso e o resto continua na Inter, na mesma linha (`continued`).
 */
function withFallback(doc: Doc) {
  const font = doc.font.bind(doc);
  const text = doc.text.bind(doc);
  const widthOfString = doc.widthOfString.bind(doc);
  let current: string = FACES.regular;
  const coverage = () => {
    const fallback = FALLBACK_FACES[current];
    const loaded = doc._font?.font;
    return fallback && loaded ? { fallback, loaded } : null;
  };
  doc.font = ((src: PDFKit.Mixins.PDFFontSource, family?: string | number, size?: number) => {
    if (typeof src === 'string') current = src;
    font(src, family as string, size);
    if (FALLBACK_FACES[current]) prepareFace(doc);
    return doc;
  }) as typeof doc.font;
  doc.text = ((value: string | number, x?: number | PDFKit.Mixins.TextOptions, y?: number, options?: PDFKit.Mixins.TextOptions) => {
    const c = coverage();
    const parts = c && value != null ? splitByCoverage(String(value), c.loaded) : [];
    if (!c || parts.length < 2 && !parts[0]?.fallback) return text(value as string, x as number, y as number, options);
    const opts = (typeof x === 'object' ? x : options) ?? {};
    const face = current;
    parts.forEach((part, i) => {
      font(part.fallback ? c.fallback : face);
      const partOpts = { ...opts, continued: i < parts.length - 1 ? true : opts.continued };
      if (i === 0 && typeof x === 'number') text(part.text, x, y as number, partOpts);
      else text(part.text, partOpts);
    });
    font(face);
    current = face;
    return doc;
  }) as typeof doc.text;
  doc.widthOfString = ((value: string, options?: PDFKit.Mixins.TextOptions) => {
    const c = coverage();
    const parts = c ? splitByCoverage(value, c.loaded) : [];
    if (!c || !parts.some((p) => p.fallback)) return widthOfString(value, options);
    const face = current;
    const width = parts.reduce((sum, part) => {
      font(part.fallback ? c.fallback : face);
      return sum + widthOfString(part.text, options);
    }, 0);
    font(face);
    return width;
  }) as typeof doc.widthOfString;
}

/** Registra a Inter (e a reserva) no documento; sem os arquivos, o PDFKit falha em vez de trocar de fonte. */
export function brandFonts(doc: PDFKit.PDFDocument): BrandFaces {
  for (const face of Object.keys(FILES) as (keyof typeof FILES)[]) {
    doc.registerFont(FACES[face], fontPath(face));
    doc.registerFont(FALLBACK_FACES[FACES[face]], fallbackFontPath(face));
  }
  withFallback(doc as Doc);
  doc.font(FACES.regular);
  return { regular: FACES.regular, italic: FACES.italic, medium: FACES.medium, mediumItalic: FACES.mediumItalic, heading: FACES.heading };
}

/** Gera um PDF com o PDFKit tendo a Inter como fonte padrão do documento e devolve o arquivo pronto. */
export function brandPdf(options: PDFKit.PDFDocumentOptions, draw: (doc: PDFKit.PDFDocument, F: BrandFaces) => void): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ ...options, font: fontPath('regular') });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    try {
      draw(doc, brandFonts(doc));
      doc.end();
    } catch (e) {
      reject(e);
    }
  });
}
