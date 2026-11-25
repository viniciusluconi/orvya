import { join } from 'node:path';
import PDFDocument from 'pdfkit';

/** Faces da Roboto registradas no documento, pelo nome usado em `doc.font()`. */
export interface BrandFaces {
  regular: string;
  italic: string;
  semibold: string;
  semiboldItalic: string;
  heading: string;
}

/**
 * Roboto, a fonte única da identidade visual, em public/fonts (licença OFL ao lado): Regular 400 no texto e nos títulos,
 * SemiBold 600 nos destaques e cabeçalhos de tabela e as itálicas dos dois pesos, lidos direto pelo PDFKit e embutidos em
 * subconjunto. Cobrem o sinal de menos tipográfico, travessões, §, º, ª, reticências e os acentos do português.
 */
const FILES = {
  regular: 'Roboto-Regular.ttf',
  italic: 'Roboto-Italic.ttf',
  semibold: 'Roboto-SemiBold.ttf',
  semiboldItalic: 'Roboto-SemiBoldItalic.ttf',
} as const;

export const FONT_DIR = join(process.cwd(), 'public/fonts');
export const fontPath = (face: keyof typeof FILES) => join(FONT_DIR, FILES[face]);

/** Nome da fonte indicado nos DOCX e nas planilhas XLSX (onde não estiver instalada, o editor usa a de substituição). */
export const FONT_NAME = 'Roboto';

/** Registra a Roboto no documento; sem os arquivos, o PDFKit falha em vez de trocar de fonte. */
export function brandFonts(doc: PDFKit.PDFDocument): BrandFaces {
  doc.registerFont('Roboto', fontPath('regular'));
  doc.registerFont('Roboto-Italic', fontPath('italic'));
  doc.registerFont('Roboto-SemiBold', fontPath('semibold'));
  doc.registerFont('Roboto-SemiBoldItalic', fontPath('semiboldItalic'));
  return { regular: 'Roboto', italic: 'Roboto-Italic', semibold: 'Roboto-SemiBold', semiboldItalic: 'Roboto-SemiBoldItalic', heading: 'Roboto' };
}

/** Gera um PDF com o PDFKit tendo a Roboto como fonte padrão do documento e devolve o arquivo pronto. */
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
