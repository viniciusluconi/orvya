/** Endereços de buscas judiciais no Super Admin. */
export const SEARCH_API_HREF = '/superadmin/integrations/courts';

export const SEARCH_API_ROUTES = {
  /** Visão geral das consultas públicas (a raiz da área). */
  overview: SEARCH_API_HREF,
  coverage: `${SEARCH_API_HREF}/cobertura`,
  /** Visão geral dos tribunais. */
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
