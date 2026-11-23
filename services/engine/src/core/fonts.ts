import { join } from 'node:path';
import PDFDocument from 'pdfkit';

/** Faces da SF Pro Text registradas no documento, pelo nome usado em `doc.font()`. */
export interface BrandFaces {
  regular: string;
  italic: string;
  semibold: string;
  semiboldItalic: string;
  heading: string;
}

/**
 * SF Pro Text, a fonte única da identidade visual, em public/fonts (WOFF2 do kit estendido, lido direto pelo PDFKit):
 * Regular 400 no texto e nos títulos, SemiBold 600 nos destaques e cabeçalhos de tabela e as itálicas dos dois pesos.
 * Cobrem o sinal de menos tipográfico, travessões, §, º, ✓, ○ e os acentos do português, com algarismos tabulares (`tnum`).
 */
const FILES = {
  regular: 'SF-Pro-Text-Regular.woff2',
  italic: 'SF-Pro-Text-RegularItalic.woff2',
  semibold: 'SF-Pro-Text-Semibold.woff2',
  semiboldItalic: 'SF-Pro-Text-SemiboldItalic.woff2',
} as const;

export const FONT_DIR = join(process.cwd(), 'public/fonts');
export const fontPath = (face: keyof typeof FILES) => join(FONT_DIR, FILES[face]);

/** Registra a SF Pro Text no documento; sem os arquivos, o PDFKit falha em vez de trocar de fonte. */
export function brandFonts(doc: PDFKit.PDFDocument): BrandFaces {
  doc.registerFont('SFProText', fontPath('regular'));
  doc.registerFont('SFProText-Italic', fontPath('italic'));
  doc.registerFont('SFProText-Semibold', fontPath('semibold'));
  doc.registerFont('SFProText-SemiboldItalic', fontPath('semiboldItalic'));
  return { regular: 'SFProText', italic: 'SFProText-Italic', semibold: 'SFProText-Semibold', semiboldItalic: 'SFProText-SemiboldItalic', heading: 'SFProText' };
}

/** Gera um PDF com o PDFKit tendo a SF Pro Text como fonte padrão do documento e devolve o arquivo pronto. */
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
