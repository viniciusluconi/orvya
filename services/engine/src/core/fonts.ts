import { join } from 'node:path';
import PDFDocument from 'pdfkit';

/** Faces da Source Sans 3 registradas no documento, pelo nome usado em `doc.font()`. */
export interface BrandFaces {
  regular: string;
  italic: string;
  semibold: string;
  semiboldItalic: string;
  heading: string;
}

/**
 * Source Sans 3 (Adobe, versão 3.052R), a fonte única da identidade visual, em public/fonts: os WOFF2 estáticos do pacote
 * da Adobe, sem alteração e lidos direto pelo PDFKit (licença SIL OFL 1.1, em SourceSans3-OFL.md, que permite embutir
 * nos PDFs e usar nos documentos dos escritórios). Regular 400 no texto e nos títulos, SemiBold 600 nos destaques e
 * cabeçalhos de tabela e as itálicas dos dois pesos. Cobrem o sinal de menos tipográfico, travessões, §, º, ª, ✓, ○,
 * setas e os acentos do português; os algarismos já são tabulares, da largura do sinal de menos.
 */
const FILES = {
  regular: 'SourceSans3-Regular.ttf.woff2',
  italic: 'SourceSans3-It.ttf.woff2',
  semibold: 'SourceSans3-Semibold.ttf.woff2',
  semiboldItalic: 'SourceSans3-SemiboldIt.ttf.woff2',
} as const;

export const FONT_DIR = join(process.cwd(), 'public/fonts');
export const fontPath = (face: keyof typeof FILES) => join(FONT_DIR, FILES[face]);

/** Nome da fonte indicado nos DOCX e nas planilhas XLSX (onde não estiver instalada, o editor usa a de substituição). */
export const FONT_NAME = 'Source Sans 3';

/** Registra a Source Sans 3 no documento; sem os arquivos, o PDFKit falha em vez de trocar de fonte. */
export function brandFonts(doc: PDFKit.PDFDocument): BrandFaces {
  doc.registerFont('SourceSans3', fontPath('regular'));
  doc.registerFont('SourceSans3-Italic', fontPath('italic'));
  doc.registerFont('SourceSans3-Semibold', fontPath('semibold'));
  doc.registerFont('SourceSans3-SemiboldItalic', fontPath('semiboldItalic'));
  return { regular: 'SourceSans3', italic: 'SourceSans3-Italic', semibold: 'SourceSans3-Semibold', semiboldItalic: 'SourceSans3-SemiboldItalic', heading: 'SourceSans3' };
}

/** Gera um PDF com o PDFKit tendo a Source Sans 3 como fonte padrão do documento e devolve o arquivo pronto. */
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
