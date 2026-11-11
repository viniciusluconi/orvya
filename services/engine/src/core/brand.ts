import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Proporção do logo horizontal oficial (Identidade visual › Arquivos da marca › logo). */
export const LOGO_RATIO = 10373.08 / 3020.24;

let logo: Buffer | null | undefined;

/** Logo horizontal em Azul Orvya (PNG gerado por scripts/tools/brand-assets.cjs), lido uma vez; null sem o arquivo. */
export function brandLogo(): Buffer | null {
  if (logo === undefined) {
    try {
      logo = readFileSync(join(process.cwd(), 'public/brand/orvya-logo.png'));
    } catch {
      logo = null;
    }
  }
  return logo;
}
