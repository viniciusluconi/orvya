import type { CourtSession, FetchLike } from './session';
import {
  testCourtLogin,
  withCourtAccount
} from './courtAccount';

/**
 * Projudi do TJPR com a conta da plataforma (CPF/CNPJ, senha e chave TOTP), no lugar da consulta
 * pública (que exige um reCAPTCHA Enterprise que o 2Captcha não passa): o perfil `TJPR_PROJUDI` de
 * `courtAccount.ts`, onde ficam o login, a sessão guardada e as proteções da conta.
 *
 * Login (observado em 13/10/2026): `projudi.tjpr.jus.br/projudi/home.do` → "Advogados, Partes…"
 * (`autenticacao.do?_tj=…`) → Keycloak `sso.projudi.tjpr.jus.br` (realm `projudi`) → CPF/CNPJ e
 * senha → código TOTP → `code` devolvido ao Projudi (`JSESSIONID`) → com mais de um perfil no CPF,
 * "Selecione o Perfil de Usuário" (`autenticacao.do?actionType=selectLogin…`): o de Advogado ou,
 * sem ele, o primeiro. A sessão é conferida numa página interna (`projudiLoggedIn`): o `home.do`
 * mostra a escolha de acesso mesmo logado. Sessão cifrada em `PlatformSetting["projudiTjprSession"]`.
 */

export { PROJUDI_ACCOUNT_SEARCH_URL } from './courtAccount';

export function withProjudiAccount<T>(
  task: (session: CourtSession) => Promise<T>,
  options: { signal?: AbortSignal; diagnostic?: boolean; fetch?: FetchLike } = {},
): Promise<T> {
  return withCourtAccount('TJPR_PROJUDI', task, options);
}

/** Etapa "Login no Projudi" do "Testar conexão" (sondagem explícita: retira a suspensão se entrar). */
export function testProjudiLogin(): Promise<{ ok: boolean; message: string }> {
  return testCourtLogin('TJPR_PROJUDI');
}
