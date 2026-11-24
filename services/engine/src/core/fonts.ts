import { join } from 'node:path';
import PDFDocument from 'pdfkit';

/** Faces da Akzidenz-Grotesk BE registradas no documento, pelo nome usado em `doc.font()`. */
export interface BrandFaces {
  regular: string;
  italic: string;
  semibold: string;
  semiboldItalic: string;
  heading: string;
}

/**
 * Akzidenz-Grotesk BE (Berthold), a fonte única da identidade visual, em public/fonts: os TrueType lidos direto pelo
 * PDFKit e embutidos em subconjunto. Regular 400 no texto e nos títulos, Bold nos destaques e cabeçalhos de tabela e as
 * itálicas dos dois pesos. Cobrem o sinal de menos tipográfico, travessões, §, º, ª, reticências e os acentos do
 * português; não têm setas, ○ nem ✓.
 */
const FILES = {
  regular: 'AkzidenzGroteskBE-Regular.ttf',
  italic: 'AkzidenzGroteskBE-Italic.ttf',
  semibold: 'AkzidenzGroteskBE-Bold.ttf',
  semiboldItalic: 'AkzidenzGroteskBE-BoldItalic.ttf',
} as const;

export const FONT_DIR = join(process.cwd(), 'public/fonts');
export const fontPath = (face: keyof typeof FILES) => join(FONT_DIR, FILES[face]);

/** Nome da fonte indicado nos DOCX e nas planilhas XLSX (onde não estiver instalada, o editor usa a de substituição). */
export const FONT_NAME = 'Akzidenz-Grotesk BE';

/** Registra a Akzidenz-Grotesk BE no documento; sem os arquivos, o PDFKit falha em vez de trocar de fonte. */
export function brandFonts(doc: PDFKit.PDFDocument): BrandFaces {
  doc.registerFont('AkzidenzGroteskBE', fontPath('regular'));
  doc.registerFont('AkzidenzGroteskBE-Italic', fontPath('italic'));
  doc.registerFont('AkzidenzGroteskBE-Bold', fontPath('semibold'));
  doc.registerFont('AkzidenzGroteskBE-BoldItalic', fontPath('semiboldItalic'));
  return { regular: 'AkzidenzGroteskBE', italic: 'AkzidenzGroteskBE-Italic', semibold: 'AkzidenzGroteskBE-Bold', semiboldItalic: 'AkzidenzGroteskBE-BoldItalic', heading: 'AkzidenzGroteskBE' };
}

/** Gera um PDF com o PDFKit tendo a Akzidenz-Grotesk BE como fonte padrão do documento e devolve o arquivo pronto. */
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
