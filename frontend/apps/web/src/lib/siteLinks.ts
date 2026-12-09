/**
 * Links do app para o site público e a central de ajuda, que ficam fora deste repositório
 * (`docs/modulos/site-externo.md`). O domínio vem do build (`VITE_SITE_ORIGIN`, padrão https://orvya.net), e os links
 * são sempre absolutos.
 */

function originOf(value: string | undefined, fallback: string): string {
  try {
    return new URL(value?.trim() || fallback).origin;
  } catch {
    return fallback;
  }
}

/** Domínio do site e da central de ajuda. */
export const SITE_ORIGIN = originOf(import.meta.env.VITE_SITE_ORIGIN, 'https://orvya.net');

/** Endereço absoluto de uma página do site (`/ajuda`, `/termos`, `/planos`…). */
export const siteUrl = (path = '/') => SITE_ORIGIN + (path.startsWith('/') ? path : `/${path}`);

/** O site está no mesmo host do app (desenvolvimento)? Então um endereço fora do app não tem para onde ir. */
export const siteOnThisHost = () =>
  typeof window !== 'undefined' && new URL(SITE_ORIGIN).host === window.location.host;

/** Destinos aceitos para voltar depois de sair pelo site: só o próprio domínio do site ou um caminho local. */
export function safeReturnUrl(value: string | null): string {
  if (!value) return '/';
  if (/^\/(?!\/)/.test(value)) return value;
  try {
    const url = new URL(value);
    return url.origin === SITE_ORIGIN ? url.href : '/';
  } catch {
    return '/';
  }
}
