import { hrefFor, openAppLink, openExternalLink } from '@/lib/links';
import type { MentionType } from './types';

/**
 * Destino aceito num link do Assistente: página da internet, e-mail ou tela que o app tem (`/app/…` e `?activity=ID`, que
 * no web abre por cima de qualquer página). Qualquer outro vira texto, na tela e na cópia.
 */
export function safeHref(raw: string | null | undefined): string | null {
  const href = (raw ?? '').trim().replace(/^<|>$/g, '');
  if (/^https?:\/\/\S+$/i.test(href) || /^mailto:\S+$/i.test(href)) return href;
  return hrefFor(href) ? href : null;
}

/** Abre um destino que passou por `safeHref`. */
export function openAnswerLink(href: string) {
  if (!openAppLink(href)) void openExternalLink(href).catch(() => undefined);
}

/** Página do web de um registro citado. */
export const MENTION_LINK: Record<MentionType, (id: string) => string> = {
  matter: (id) => `/app/matters/${id}`,
  contact: (id) => `/app/contacts/${id}`,
  document: (id) => `/app/documents/${id}/edit`,
  publication: (id) => `/app/publications/${id}`,
  activity: (id) => `?activity=${id}`,
};
