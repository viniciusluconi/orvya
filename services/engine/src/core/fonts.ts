import { join } from 'node:path';
import PDFDocument from 'pdfkit';

/** Faces da Akzidenz Grotesk registradas no documento, pelo nome usado em `doc.font()`. */
export interface BrandFaces {
  regular: string;
  italic: string;
  semibold: string;
  semiboldItalic: string;
  heading: string;
}

/**
 * Akzidenz Grotesk (Berthold), a fonte única da identidade visual, em public/fonts: os TrueType da Roman e da Bold, lidos
 * direto pelo PDFKit e embutidos em subconjunto. Roman no texto e nos títulos e Bold nos destaques e cabeçalhos de
 * tabela; a família não tem itálicas, e o itálico usa o mesmo desenho reto. Cobrem travessões, §, º, ª, reticências e os
 * acentos do português; não têm o sinal de menos tipográfico (−), setas, ○ nem ✓.
 */
const FILES = {
  regular: 'AkzidenzGrotesk-Roman.ttf',
  italic: 'AkzidenzGrotesk-Roman.ttf',
  semibold: 'AkzidenzGrotesk-Bold.ttf',
  semiboldItalic: 'AkzidenzGrotesk-Bold.ttf',
} as const;

export const FONT_DIR = join(process.cwd(), 'public/fonts');
export const fontPath = (face: keyof typeof FILES) => join(FONT_DIR, FILES[face]);

/** Nome da fonte indicado nos DOCX e nas planilhas XLSX (onde não estiver instalada, o editor usa a de substituição). */
export const FONT_NAME = 'Akzidenz Grotesk';

/** Registra a Akzidenz Grotesk no documento; sem os arquivos, o PDFKit falha em vez de trocar de fonte. */
export function brandFonts(doc: PDFKit.PDFDocument): BrandFaces {
  doc.registerFont('AkzidenzGrotesk', fontPath('regular'));
  doc.registerFont('AkzidenzGrotesk-Italic', fontPath('italic'));
  doc.registerFont('AkzidenzGrotesk-Bold', fontPath('semibold'));
  doc.registerFont('AkzidenzGrotesk-BoldItalic', fontPath('semiboldItalic'));
  return { regular: 'AkzidenzGrotesk', italic: 'AkzidenzGrotesk-Italic', semibold: 'AkzidenzGrotesk-Bold', semiboldItalic: 'AkzidenzGrotesk-BoldItalic', heading: 'AkzidenzGrotesk' };
}

/** Gera um PDF com o PDFKit tendo a Akzidenz Grotesk como fonte padrão do documento e devolve o arquivo pronto. */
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
