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
 * Fontes da identidade visual, em public/fonts (licença OFL ao lado): Inter Regular 400 no texto e SemiBold 600 nos
 * destaques e cabeçalhos da tabela, e Outfit SemiBold 600 no título, a mesma escala do app. Cobrem o sinal de menos
 * tipográfico, travessões, §, º e os acentos do português, e a Inter tem algarismos tabulares (`tnum`).
 */
const FILES = { regular: 'Inter-Regular.ttf', semibold: 'Inter-SemiBold.ttf', heading: 'Outfit-SemiBold.ttf' } as const;

/**
 * Registra as fontes do design system no documento. Sem os arquivos (ambiente sem public/fonts), cai na Helvetica, que
 * não tem o sinal de menos tipográfico nem caracteres fora do WinAnsi.
 */
export function brandFonts(doc: PDFKit.PDFDocument): BrandFaces {
  const dir = join(process.cwd(), 'public/fonts');
  if (!Object.values(FILES).every((file) => existsSync(join(dir, file)))) {
    return { regular: 'Helvetica', semibold: 'Helvetica-Bold', heading: 'Helvetica-Bold', unicode: false };
  }
  doc.registerFont('Inter', join(dir, FILES.regular));
  doc.registerFont('Inter-SemiBold', join(dir, FILES.semibold));
  doc.registerFont('Outfit-SemiBold', join(dir, FILES.heading));
  return { regular: 'Inter', semibold: 'Inter-SemiBold', heading: 'Outfit-SemiBold', unicode: true };
}
