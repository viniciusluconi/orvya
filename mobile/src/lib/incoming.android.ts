import { ORVYA_URL } from './config';
import type { Incoming } from './incoming';
import { hrefFor } from './links';

/**
 * No Android, um link de app.orvya.net abre a tela do app que corresponde à página do web. A volta da entrada com o Google
 * também chega por aqui: quem a espera é a tela de entrada, e nada muda de lugar.
 */
export function redirectSystemPath({ path, initial }: Incoming): string | null {
  if (/^orvya:\/\/auth(?:\/|$)/.test(path)) return initial ? '/' : null;
  if (!path.startsWith(`${ORVYA_URL}/`)) return path;
  const href = hrefFor(path);
  return href === null ? (initial ? '/' : '/agenda') : String(href);
}
