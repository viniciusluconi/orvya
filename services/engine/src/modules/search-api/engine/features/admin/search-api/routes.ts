/**
 * Endereços das buscas judiciais no painel (Super Admin › Integrações › Buscas judiciais,
 * `/superadmin/integrations/courts`; até 11/2026 em `/superadmin/api-buscas`, que redireciona): as consultas
 * públicas dos tribunais e as fontes de busca da plataforma (JUS.BR, DataJud, DJEN e a lista diária do CNJ),
 * o 2Captcha e as credenciais. Saíram de Integrações (Integrações › Tribunais ›
 * "Consultas públicas", `/admin/integracoes/consultas-publicas/**`, e os cards `?integracao=`) em
 * 18/10/2026; os endereços antigos redirecionam (`legacyPublicCourtsHref` e
 * `movedIntegrationHref`). As APIs continuam em `/api/platform/**`. Módulo sem dependências do
 * Next.js: o servidor (Início, credenciais) e o navegador usam as mesmas constantes.
 */

export const SEARCH_API_HREF = '/superadmin/integrations/courts';

export const SEARCH_API_ROUTES = {
  /** Visão geral das consultas públicas (a raiz da área). */
  overview: SEARCH_API_HREF,
  coverage: `${SEARCH_API_HREF}/cobertura`,
  /** Raiz dos tribunais: redireciona à Visão geral (`tribunais/page.tsx`). */
  courts: `${SEARCH_API_HREF}/tribunais`,
  jusbr: `${SEARCH_API_HREF}/jusbr`,
  datajud: `${SEARCH_API_HREF}/datajud`,
  djen: `${SEARCH_API_HREF}/djen`,
  dailyList: `${SEARCH_API_HREF}/lista-diaria`,
  captcha: `${SEARCH_API_HREF}/2captcha`,
  credentials: `${SEARCH_API_HREF}/credenciais`,
} as const;

/** Página de um conector (`/superadmin/integrations/courts/tribunais/tjpr`; o Projudi do TJPR em `tjpr-projudi`). */
export function courtHref(slug: string): string {
  return `${SEARCH_API_ROUTES.courts}/${slug}`;
}

/** Âncora do card "Acesso com conta" na página do tribunal (Credenciais › Editar). */
export const COURT_ACCOUNT_ANCHOR = 'acesso-com-conta';

/**
 * Destino de um endereço antigo das consultas públicas, pelos segmentos depois de
 * `/admin/integracoes/consultas-publicas`: a raiz vai à Visão geral; `cobertura`, `2captcha` e
 * `jusbr` às páginas novas; um tribunal (`tjpr`, `tjpr-projudi`, `trt2`…) à página dele em
 * Tribunais. Segmento desconhecido também vai à Visão geral (o link antigo nunca dá 404).
 */
export function legacyPublicCourtsHref(
  segments: readonly string[],
  isCourtSlug: (slug: string) => boolean,
): string {
  const [first, ...rest] = segments;
  if (!first || rest.length > 0) return SEARCH_API_ROUTES.overview;
  if (first === 'cobertura') return SEARCH_API_ROUTES.coverage;
  if (first === '2captcha') return SEARCH_API_ROUTES.captcha;
  if (first === 'jusbr') return SEARCH_API_ROUTES.jusbr;
  return isCourtSlug(first) ? courtHref(first) : SEARCH_API_ROUTES.overview;
}
