import { existsSync } from 'node:fs';
import { join } from 'node:path';

/** Faces registradas no documento e se cobrem Unicode (fontes embutidas) ou só WinAnsi (Helvetica). */
export interface BrandFaces {
  regular: string;
  semibold: string;
  heading: string;
  unicode: boolean;
}

/**
 * Museo Sans da identidade visual, em public/fonts: o corte 300 no texto e o 700 nos destaques e títulos, a mesma escala
 * do app (400 → 300 e 600 → 700). Cobre o sinal de menos tipográfico, travessões, §, º e os acentos do português.
 */
const FILES = { regular: 'MuseoSans-300.ttf', semibold: 'MuseoSans-700.ttf', heading: 'MuseoSans-700.ttf' } as const;

/**
 * Registra as fontes do design system no documento. Sem os arquivos (ambiente sem public/fonts), cai na Helvetica, que
 * não tem o sinal de menos tipográfico nem caracteres fora do WinAnsi.
 */
export function brandFonts(doc: PDFKit.PDFDocument): BrandFaces {
  const dir = join(process.cwd(), 'public/fonts');
  if (!Object.values(FILES).every((file) => existsSync(join(dir, file)))) {
    return { regular: 'Helvetica', semibold: 'Helvetica-Bold', heading: 'Helvetica-Bold', unicode: false };
  }
  doc.registerFont('MuseoSans', join(dir, FILES.regular));
  doc.registerFont('MuseoSans-Bold', join(dir, FILES.semibold));
  return { regular: 'MuseoSans', semibold: 'MuseoSans-Bold', heading: 'MuseoSans-Bold', unicode: true };
}
