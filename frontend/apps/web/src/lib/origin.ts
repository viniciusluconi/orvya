import { arrivalOrigin, originFromSearch, withOrigin, type Origin } from '@orvya/shared';

/**
 * Origem do acesso no app (cadastro, entrada e checkout): lida da URL na primeira página aberta, guardada só em
 * memória (sem cookie e sem armazenamento do navegador) e somada à que chegar depois na URL. Vai no corpo do
 * cadastro e do checkout e na ida ao Google, que a guarda no servidor.
 */
let arrival: Origin | null = null;

/** Lê a chegada uma vez por carregamento da página (chamado na inicialização do app). */
export function captureOrigin(
  location: { pathname: string; search: string } = window.location,
  referrer = document.referrer,
): Origin {
  arrival ??= arrivalOrigin(location, referrer);
  return arrival;
}

/** A origem da chegada mais a da URL atual (a da URL vale mais: é o link mais recente que a pessoa seguiu). */
export function currentOrigin(
  search: string = typeof window === 'undefined' ? '' : window.location.search,
): Origin {
  return { ...(arrival ?? {}), ...originFromSearch(search) };
}

/** Link com a origem atual (ex.: a ida ao Google no cadastro). */
export function hrefWithOrigin(href: string): string {
  return withOrigin(href, currentOrigin());
}

/** Só para os testes. */
export function resetOriginForTests(): void {
  arrival = null;
}
