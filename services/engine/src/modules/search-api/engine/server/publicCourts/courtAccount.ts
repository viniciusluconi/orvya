import { searchApiAccountUpdateSchema as courtAccountSchema } from '@orvya/shared';
import type { IntegrationKind } from '../integration-kind';
import type { PublicCourt } from '@prisma/client';
import { createHash } from 'node:crypto';
import { isValidCpf } from '../../lib/documents';
import { decryptJson, encryptJson } from '../crypto';
import { db } from '../db';
import { AppError, badRequest } from '../errors';
import { getIntegration, saveIntegration, type IntegrationState } from '../integrationConfig';
import { withOperationLease } from '../operationLease';
import { readLimitedText } from '../outbound';
import { readRateHeaders } from '../cnj/headers';
import { logServerFailure } from '../securityLog';
import { SEARCH_POLICY } from '../searchPolicy';
import { decodeBase32, msUntilNextStep, TOTP_STEP_SECONDS, totpCode, totpStep } from '../totp';
import { PUBLIC_COURT_DEFS, type PublicGrade } from './courts';
import { attribute, decodeEntities, htmlText, inputTags } from './html';
import { projudiLoggedIn, projudiLoggedOut } from './parsers';
import { BROWSER_USER_AGENT, CourtSession, networkFailure, serverFailure, type FetchLike } from './session';
import { PUBLIC_ERROR_MESSAGES, PublicCourtError, type PublicCourtErrorCode } from './types';

/**
 * Consulta com a conta da plataforma (usuário, senha e chave TOTP) nos sistemas com login por
 * Keycloak: o Projudi do TJPR e o eproc do TJPR, do TJSC, do TJRS, do TJRJ e das seções da Justiça
 * Federal da 4ª Região (JFPR, JFSC e JFRS); no TJMS, o login nativo do eproc, com usuário, senha e
 * TOTP (`performNativeEprocLogin`). Painel › API Buscas › Tribunais › <tribunal> ›
 * "Acesso com conta" (a lista de todas as contas fica em API Buscas › Credenciais,
 * `accountCredentialView`). Cada tribunal tem o seu perfil
 * (`ACCOUNT_PROFILES`): hosts do sistema e do SSO, página de entrada e como reconhecer a sessão.
 *
 * Login, sem navegador: a página de entrada do sistema (no Projudi, o link "Advogados, Partes…"
 * da `home.do`; no eproc, a própria raiz, que redireciona) → Keycloak → formulário `kc-form-login`
 * (`username` = CPF ou CNPJ no Projudi; no eproc, o usuário do sistema, como "PR094049", campo
 * "Usuário" observado nos três tribunais em 13/10/2026; `password`) → formulário do código TOTP
 * (`kc-otp-login-form`), quando
 * o SSO pede → `code` devolvido ao sistema, que cria a sessão → escolha do perfil de usuário, se o
 * sistema pedir (o de Advogado ou, sem ele, o primeiro). No TJRS, no TJRJ e nas seções do TRF4 o
 * Keycloak do tribunal passa pelo broker do PDPJ (`sso.cloud.pje.jus.br`); no TRF4, o realm `eproc`
 * de `eproc-sso.trf4.jus.br`, comum às três seções (observado em 15/10/2026); no TJRJ, a raiz do
 * eproc → `externo_controlador.php?acao=SSO/login` → broker (`kc_idp_hint=eproc-tjrj`) → realm `eproc`
 * de `eproc-sso.tjrj.jus.br`, com o `kc-form-login` padrão (`username`, `password`), observado em
 * 15/10/2026. Os cookies do sistema e do SSO ficam cifrados
 * (`encryptJson`) em `PlatformSetting[<perfil>.settingKey]` e são reaproveitados enquanto valem;
 * com o sistema expirado e o SSO ainda válido, o retorno ao SSO devolve o `code` sem pedir a senha
 * (renovação silenciosa, `ssoRenewal`). Nas seções do TRF4 não há renovação silenciosa: cada sessão
 * nova do eproc exige usuário, senha e código (`TRF4_SSO_REALM`).
 *
 * Uma sessão do sistema por vaga (`sessionLanes` do perfil, reservada por `withOperationLease`):
 * o Projudi guarda na sessão o processo aberto (as abas `visualizacaoProcesso.do` seguem o último
 * aberto), então duas consultas nunca dividem a mesma sessão. Os cookies do SSO são comuns às
 * vagas; os do host do sistema ficam por vaga (`lanes`). A vaga sem sessão entra pelo SSO ainda
 * válido, sem senha nem código; só a que encontra o SSO expirado envia as credenciais. Sem
 * renovação silenciosa (TRF4), cada vaga entra com as credenciais.
 *
 * No tema do Projudi do TJPR o código vai no campo oculto `otp`, preenchido por script a partir de
 * seis caixas sem nome; no tema padrão do Keycloak, `otp` é visível. Os dois valem.
 *
 * Proteções da conta (tentativas erradas seguidas bloqueiam a conta no tribunal):
 * - um login por vez por tribunal em todo o Orvya (`withOperationLease`), ou por realm comum (as
 *   três seções do TRF4, `ssoRealm`); a vaga que encontra outro login em andamento espera por ele e
 *   segue pelo SSO que ele deixou;
 * - recusa do usuário/senha ou do código, ou pedido de ação na conta, suspende o login automático até
 *   salvar a conta de novo ou clicar em "Testar conexão";
 * - no máximo um envio de credenciais a cada `loginCooldownMs` por perfil fora do teste (15 min; 2
 *   min por vaga no TRF4; a renovação silenciosa pelo SSO não conta), 15 min em qualquer perfil (por
 *   vaga no TRF4) depois de um login cuja sessão caiu sem servir uma consulta (o laço) e, no TRF4,
 *   até `loginsPerHour` envios por hora somadas as seções e as vagas; sem renovação silenciosa
 *   (TRF4), no intervalo a consulta é `LOGIN_COOLDOWN` sem pedido ao SSO;
 * - o mesmo passo TOTP nunca é enviado duas vezes, nem por dois perfis do mesmo realm;
 * - a sessão de uma vaga derrubada logo depois do login de outra (`KNOCKOUT_WINDOW_MS`) faz o perfil
 *   voltar a uma vaga (`singleLaneSince`) até salvar a conta de novo.
 * A sessão parada do TRF4 é mantida viva por `keepCourtSessionsAlive` (um pedido à página inicial a
 * cada ~15 min, até 8 h sem consulta): ela nunca envia credenciais, só usa a sessão que já existe.
 * Senha, chave TOTP, código e cookies nunca vão para o log nem para as respostas.
 */

/**
 * Intervalo entre envios de credenciais: o padrão de todos os perfis (`loginCooldownMs`) e, em
 * qualquer perfil, o que vale depois de um login cuja sessão caiu sem servir uma consulta (sinal de
 * laço: a sessão nova morre a cada login).
 */
const LOGIN_COOLDOWN_MS = 15 * 60_000;
/** Janela do teto de logins por hora do realm (`loginsPerHour`). */
const LOGIN_WINDOW_MS = 60 * 60_000;
/** Vaga ocupada por todas as sessões: espera por uma livre até isto (`BUSY`). */
const LANE_WAIT_MS = 30_000;
/** Teto de uma consulta na vaga: passado, a sessão é abortada antes de a reserva vencer. */
const LANE_MAX_MS = 6 * 60_000;
/** Login de outra vaga em andamento: espera por ele até isto (o login tem 120 s e a espera do TOTP). */
const LOGIN_WAIT_MS = 150_000;
const POLL_MS = 1_000;
/**
 * Sessão guardada usada há mais tempo que isto passa por um novo login (os sistemas expiram em
 * ~30 min), onde o SSO renova sem senha; sem a renovação (`ssoRenewal`), ela é tentada antes.
 */
const SESSION_IDLE_MS = 25 * 60_000;
/** Keep-alive (`keepCourtSessionsAlive`) só enquanto a sessão foi usada por uma consulta há menos disto. */
const KEEP_ALIVE_MAX_IDLE_MS = 8 * 60 * 60_000;
const STEP_TIMEOUT_MS = 20_000;
const MAX_HTML_BYTES = 4 * 1024 * 1024;
const TOTP_EDGE_MS = 3_000;
const OTP_FIELD = /^(otp|totp|code|codigo)$/i;
/** Campo oculto do código (tema do TJPR); `code` oculto é outra coisa e não conta. */
const HIDDEN_OTP_FIELD = /^(otp|totp)$/i;
/** Tipos de campo que não levam o código. */
const NOT_TYPED = new Set(['hidden', 'submit', 'button', 'reset', 'image', 'checkbox', 'radio', 'file']);

// ---------- Perfis ----------

export type AccountCourt =
  'TJPR_PROJUDI' | 'TJPR' | 'TJSC' | 'TJRS' | 'TJRJ' | 'TJMS' | 'JFPR' | 'JFSC' | 'JFRS' | 'TRF4';
/**
 * Perfil da conta: o do conector (`AccountCourt`) ou o do 2º grau do mesmo tribunal
 * (`<TRIBUNAL>_G2`, eproc do 2º grau com a mesma conta; 17/10/2026).
 */
export type AccountKey = AccountCourt | 'TJPR_G2' | 'TJSC_G2' | 'TJRS_G2' | 'TJRJ_G2' | 'TJMS_G2';

export type AccountProfile = {
  court: AccountKey;
  integration: IntegrationKind;
  /** "Projudi" ou "eproc", nas mensagens. */
  system: string;
  /** Origem do sistema (a sessão da consulta usa só ela). */
  appOrigin: string;
  /** Raiz das páginas internas (base da `CourtSession`). */
  appBase: string;
  /** Hosts do login (Keycloak do tribunal e, no TJRS e no TRF4, o broker do PDPJ). */
  ssoOrigins: string[];
  /** Página de entrada do login. */
  entryUrl: string;
  /** Login no próprio eproc (TJMS), sem redirecionar ao Keycloak. */
  nativeEprocLogin?: boolean;
  /**
   * Login do SSO: `document` = CPF ou CNPJ (Projudi); `user` = o usuário do sistema, texto livre
   * ("PR094049" no eproc).
   */
  username: 'document' | 'user';
  /** Exemplo do usuário nas mensagens e no painel, quando o formato foi observado ("PR094049"). */
  usernameExample?: string;
  /** Página interna que confere a sessão (`loggedIn`) no "Testar conexão". */
  checkUrl: string;
  settingKey: string;
  lease: string;
  /**
   * Sessões do sistema abertas ao mesmo tempo com a conta (uma por vaga do limitador; teto do
   * `courtConcurrency`). Onde não se confirmou que a nova sessão do mesmo usuário não derruba a
   * anterior (TRF4), a queda logo depois do login de outra vaga faz o perfil voltar a uma
   * (`singleLaneSince`); sem isso, as vagas se derrubariam uma à outra a cada login (sem misturar
   * processos, porque a página sem sessão é `LOGIN_REQUIRED`).
   */
  sessionLanes: number;
  /**
   * O SSO ainda válido devolve o `code` sem senha nem código (renovação silenciosa). Falso no
   * TJMS (login nativo) e no TRF4: cada sessão nova exige as credenciais, então a sessão parada
   * é tentada antes de um login novo, no intervalo entre logins o SSO nem é procurado e o intervalo
   * e o laço contam por vaga (cada uma entra com as próprias credenciais).
   */
  ssoRenewal: boolean;
  /**
   * Realm do SSO (ou conta nativa do TJMS) comum a mais de um perfil: o login é um por
   * vez entre eles (`<ssoRealm>-login`) e o passo TOTP enviado por um não se repete no outro.
   */
  ssoRealm?: string;
  /**
   * Intervalo mínimo entre dois envios de credenciais do perfil fora do "Testar conexão" (15 min;
   * 2 min no TRF4, onde a sessão que cai só volta com as credenciais). Depois de um login cuja
   * sessão caiu sem servir uma consulta, vale `LOGIN_COOLDOWN_MS`.
   */
  loginCooldownMs: number;
  /**
   * Intervalo (ms) do pedido que mantém a sessão do sistema viva enquanto ninguém a usa
   * (`keepCourtSessionsAlive`). Sem ele, a sessão parada só é conferida na próxima consulta.
   */
  keepAliveMs?: number;
  /**
   * Teto de envios de credenciais por hora, somados os perfis do mesmo realm (`ssoRealm`), fora do
   * "Testar conexão". Sem ele, só o intervalo.
   */
  loginsPerHour?: number;
  /** Link que leva da entrada ao SSO (Projudi); sem ele, a entrada já redireciona. */
  loginLink?: (html: string) => string | null;
  /** Página do sistema sem sessão (escolha de acesso, formulário de login). */
  loggedOut: (page: { url: URL; html: string }) => boolean;
  /** Página interna da sessão aberta. */
  loggedIn: (html: string) => boolean;
  /** Link do perfil escolhido depois do SSO, quando o sistema pede a escolha. */
  profileLink: (html: string) => string | null;
};

/** Perfil escolhido em "Selecione o Perfil de Usuário" do Projudi: o de Advogado ou o primeiro. */
function projudiProfileLink(html: string): string | null {
  const profiles = [...html.matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/gi)].flatMap((match) => {
    const href = attribute(match[0], 'href');
    return href && /actionType=selectLogin/.test(href) ? [{ href, label: htmlText(match[1]) }] : [];
  });
  return (profiles.find((profile) => /^advogad[oa]$/i.test(profile.label)) ?? profiles[0])?.href ?? null;
}

/** Link "Advogados, Partes…" da página de entrada do Projudi. */
function projudiLoginLink(html: string): string | null {
  const external = html.match(
    /class\s*=\s*["']externo["'][^>]*onclick\s*=\s*["'][^"']*?href\s*=\s*'([^']+)'/i,
  );
  if (external) return decodeEntities(external[1]);
  const any = html.match(/['"](\/projudi\/autenticacao\.do\?_tj=[0-9a-f]+)['"]/i);
  return any ? any[1] : null;
}

/**
 * Sessão aberta do eproc: as páginas internas (`controlador.php`) trazem os links assinados do menu
 * (`controlador.php?acao=…&hash=…`) e a saída (`acao=sair`/`logout`).
 */
export function eprocLoggedIn(html: string): boolean {
  return (
    /controlador\.php\?acao=[^"'&]+&(?:amp;)?[^"']*hash=/i.test(html) &&
    /acao=(?:sair|logout|usuario_sair)|infraSair|lnkSairSistema/i.test(html)
  );
}

/**
 * Escolha do perfil do eproc depois do SSO (usuário com mais de um papel): o link de Advogado ou o
 * primeiro (`acao=…selecionar_perfil…`/`usuario_perfil…`, com a assinatura `hash`).
 */
function eprocProfileLink(html: string): string | null {
  const links = [...html.matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/gi)].flatMap((match) => {
    const href =
      attribute(match[0], 'href') ??
      attribute(match[0], 'onclick')?.match(/['"]([^'"]*controlador\.php\?acao=[^'"]+)['"]/)?.[1] ??
      null;
    return href && /acao=[^&"']*perfil/i.test(href)
      ? [{ href: decodeEntities(href), label: htmlText(match[1]) }]
      : [];
  });
  return (links.find((link) => /advogad/i.test(link.label)) ?? links[0])?.href ?? null;
}

/**
 * Quatro sessões por perfil, conforme a política de buscas da plataforma. Cada vaga mantém os
 * próprios cookies e tokens para que consultas concorrentes não troquem o processo aberto.
 * O Keycloak do TRF4 pede usuário e senha a cada sessão nova; o intervalo entre logins e o laço
 * contam por vaga, e o keep-alive mantém as sessões.
 * Se o login de uma vaga derrubar a sessão da outra (`singleLaneSince`), o perfil volta a uma.
 */
const ACCOUNT_SESSION_LANES = SEARCH_POLICY.concurrency;
/**
 * Sessão da vaga que caiu menos que isto depois da última atividade, logo depois do login de outra
 * vaga: derrubada por ele, não expirada (o eproc expira a sessão parada em mais de 15 min).
 */
const KNOCKOUT_WINDOW_MS = 10 * 60_000;

const PROJUDI_ORIGIN = 'https://projudi.tjpr.jus.br';
export const PROJUDI_APP_BASE = `${PROJUDI_ORIGIN}/projudi`;
/** Busca de processos do advogado no Projudi (`parseProjudiAccountForm`): também confere a sessão. */
export const PROJUDI_ACCOUNT_SEARCH_URL = `${PROJUDI_APP_BASE}/processo/buscaProcessosQualquerInstancia.do?actionType=iniciar`;

function eprocProfile(
  court: Exclude<AccountCourt, 'TJPR_PROJUDI'>,
  ssoOrigins: string[],
  sessionLanes: number,
  usernameExample?: string,
): AccountProfile {
  const base = PUBLIC_COURT_DEFS[court].accountBaseUrl ?? PUBLIC_COURT_DEFS[court].baseUrl;
  return eprocProfileAt(
    court,
    base,
    PUBLIC_COURT_DEFS[court].integration,
    ssoOrigins,
    sessionLanes,
    usernameExample,
  );
}

function eprocProfileAt(
  court: Exclude<AccountKey, 'TJPR_PROJUDI'>,
  base: string,
  integration: IntegrationKind,
  ssoOrigins: string[],
  sessionLanes: number,
  usernameExample?: string,
): AccountProfile {
  const appOrigin = new URL(base).origin;
  const key = court.toLowerCase().replace(/_(\w)/g, (_, letter: string) => letter.toUpperCase());
  return {
    court,
    integration,
    system: 'eproc',
    appOrigin,
    appBase: base,
    ssoOrigins,
    username: 'user',
    usernameExample,
    // A raiz leva à página inicial da sessão (`controlador.php?acao=principal&hash=…`) ou ao SSO.
    entryUrl: `${base}/`,
    checkUrl: `${base}/`,
    settingKey: `eproc${key[0].toUpperCase()}${key.slice(1)}Session`,
    lease: `eproc-${court.toLowerCase().replace(/_/g, '-')}-login`,
    sessionLanes,
    ssoRenewal: true,
    loginCooldownMs: LOGIN_COOLDOWN_MS,
    loggedOut: (page) =>
      page.url.origin === appOrigin && !eprocLoggedIn(page.html) && !eprocProfileLink(page.html),
    loggedIn: eprocLoggedIn,
    profileLink: eprocProfileLink,
  };
}

/** Raiz do eproc das seções do TRF4 → broker do PDPJ → Keycloak do TRF4 (15/10/2026). */
const TRF4_SSO_ORIGINS = ['https://sso.cloud.pje.jus.br', 'https://eproc-sso.trf4.jus.br'];

/**
 * Realm `eproc` do TRF4, comum às três seções e à mesma conta. Sem renovação silenciosa (16/10/2026):
 * dois minutos depois de um login completo, o retorno ao SSO mostrou de novo o `kc-form-login`, com
 * `KEYCLOAK_IDENTITY` e `KEYCLOAK_SESSION` guardados e sem `prompt` nem `max_age` nos
 * redirecionamentos. Não é o `HostCookies`: o TJRJ tem o mesmo broker (realm `pje`), a mesma versão
 * do Keycloak do tribunal (`KC_AUTH_SESSION_HASH`), os mesmos cookies e caminhos, e lá a sessão nova
 * sai do SSO sem senha. A única diferença nos cookies é o `Domain=.trf4.jus.br` que o proxy do TRF4
 * acrescenta, e todos os pedidos do login vão ao próprio `eproc-sso.trf4.jus.br`, que os grava. A
 * causa é a política do lado do servidor (nem o realm `pje` para o cliente `eproc-trf4` nem o
 * realm `eproc` do TRF4 reaproveitam a sessão do SSO); a página de login do TRF4 ainda volta
 * sozinha ao eproc em 2 min. Cada sessão nova envia as credenciais, dentro das proteções da conta;
 * para não precisar de uma a cada expiração por inatividade, a sessão aberta recebe um pedido à
 * página inicial a cada ~15 min (`TRF4_KEEP_ALIVE_MS`), como o navegador do advogado faria, até
 * 8 h sem consulta (`KEEP_ALIVE_MAX_IDLE_MS`). O pedido só usa a sessão que já existe: não entra de
 * novo nem envia credenciais.
 */
const TRF4_SSO_REALM = 'eproc-trf4';
/**
 * Intervalo entre logins de cada vaga das seções do TRF4 (16/10/2026): a sessão do eproc que cai
 * volta em 2 min, não em 15. A recusa da senha ou do código já suspende o login automático, cada login usa
 * um passo TOTP novo e o Keycloak só conta as falhas na proteção contra força bruta; o laço (a
 * sessão nova que cai a cada login) fica com os 15 min e com o teto do realm.
 */
const TRF4_LOGIN_COOLDOWN_MS = 2 * 60_000;
/** Teto de logins por hora somadas as três seções (a mesma conta no realm do TRF4). */
const TRF4_LOGINS_PER_HOUR = 10;
/**
 * Pedido que mantém a sessão do eproc do TRF4 viva: a rotina confere a cada 1 min, então o intervalo
 * real fica entre 14 e 15 min (os sistemas expiram a sessão parada em ~30 min).
 */
const TRF4_KEEP_ALIVE_MS = 14 * 60_000;
/**
 * Quatro sessões de busca por seção: cada uma custa um login com
 * senha e código, mas o keep-alive as mantém, então o custo é o login inicial de cada vaga.
 */
const TRF4_SESSION_LANES = ACCOUNT_SESSION_LANES;

/**
 * Entrada do login no eproc da 4ª Região (03/12/2026): a raiz deixou de redirecionar ao SSO e mostra
 * o login nativo do eproc (`frmLogin`); o caminho pelo broker do PDPJ e pelo Keycloak do TRF4 segue
 * igual a partir de `externo_controlador.php?acao=SSO/login` (o mesmo do TJRJ). Com a sessão aberta,
 * a raiz continua mostrando a página logada (conferência do keep-alive).
 */
const trf4Entry = (base: string) => `${base}/externo_controlador.php?acao=SSO/login`;

function trf4Profile(court: 'JFPR' | 'JFSC' | 'JFRS'): AccountProfile {
  const profile = eprocProfile(court, TRF4_SSO_ORIGINS, TRF4_SESSION_LANES, EPROC_USERNAME_EXAMPLE);
  return {
    ...profile,
    entryUrl: trf4Entry(profile.appBase),
    ssoRenewal: false,
    ssoRealm: TRF4_SSO_REALM,
    loginCooldownMs: TRF4_LOGIN_COOLDOWN_MS,
    loginsPerHour: TRF4_LOGINS_PER_HOUR,
    keepAliveMs: TRF4_KEEP_ALIVE_MS,
  };
}

/**
 * 2º grau do TRF4 (`eproc.trf4.jus.br/eproc2trf4`, 17/10/2026): o mesmo realm `eproc` das seções e a
 * conta da JFPR (as três seções usam a mesma conta; `credentialsFrom`), com o teto de logins por hora
 * somado às seções. Cada sessão nova do eproc do TRF4 custa usuário, senha e código.
 */
function trf4AppealProfile(): AccountProfile {
  const profile = eprocProfileAt(
    'TRF4',
    PUBLIC_COURT_DEFS.TRF4.accountBaseUrl!,
    PUBLIC_COURT_DEFS.JFPR.integration,
    TRF4_SSO_ORIGINS,
    ACCOUNT_SESSION_LANES,
    EPROC_USERNAME_EXAMPLE,
  );
  return {
    ...profile,
    entryUrl: trf4Entry(profile.appBase),
    ssoRenewal: false,
    ssoRealm: TRF4_SSO_REALM,
    loginCooldownMs: TRF4_LOGIN_COOLDOWN_MS,
    loginsPerHour: TRF4_LOGINS_PER_HOUR,
    keepAliveMs: TRF4_KEEP_ALIVE_MS,
  };
}

/**
 * eproc do 2º grau com a conta do 1º grau (TJPR, TJSC, TJRS, TJRJ e TJMS): a mesma
 * integração (credenciais, suspensão), cookies e vagas próprios do host do 2º grau e o mesmo realm
 * (`ssoRealm`): um login por vez entre as duas instâncias e o passo TOTP nunca repetido.
 * As sessões do 2º grau só são abertas quando há recurso ou ação originária a ler.
 */
function eprocAppealProfile(
  court: 'TJPR' | 'TJSC' | 'TJRS' | 'TJRJ' | 'TJMS',
  first: AccountProfile,
): AccountProfile {
  const base = PUBLIC_COURT_DEFS[court].appellate?.find((profile) => profile.accountBaseUrl)?.accountBaseUrl;
  if (!base) throw new Error(`Perfil de 2º grau sem o eproc da conta: ${court}.`);
  return {
    ...eprocProfileAt(`${court}_G2`, base, first.integration, first.ssoOrigins, ACCOUNT_SESSION_LANES, first.usernameExample),
    ssoRealm: first.ssoRealm,
    ssoRenewal: first.ssoRenewal,
    nativeEprocLogin: first.nativeEprocLogin,
  };
}

/** Raiz do eproc do TJRJ → broker do PDPJ → Keycloak do TJRJ (15/10/2026). */
const TJRJ_SSO_ORIGINS = ['https://sso.cloud.pje.jus.br', 'https://eproc-sso.tjrj.jus.br'];

/** Login do eproc observado no TJPR, no TJSC, no TJRS e no TRF4 (a OAB com a UF). */
const EPROC_USERNAME_EXAMPLE = 'PR094049';

/**
 * Perfis do eproc do 1º grau dos tribunais estaduais: `ssoRealm` comum ao 2º grau, também no TJMS,
 * onde a conta é nativa e a chave só serializa o login e impede repetir o passo TOTP.
 */
const FIRST_GRADE = {
  TJPR: {
    ...eprocProfile('TJPR', ['https://sso.tjpr.jus.br'], ACCOUNT_SESSION_LANES, EPROC_USERNAME_EXAMPLE),
    ssoRealm: 'eproc-tjpr',
  },
  TJSC: {
    ...eprocProfile('TJSC', ['https://sso.tjsc.jus.br'], ACCOUNT_SESSION_LANES, EPROC_USERNAME_EXAMPLE),
    ssoRealm: 'eproc-tjsc',
  },
  TJRS: {
    ...eprocProfile(
      'TJRS',
      ['https://keycloak-eks.tjrs.jus.br', 'https://sso.cloud.pje.jus.br'],
      ACCOUNT_SESSION_LANES,
      EPROC_USERNAME_EXAMPLE,
    ),
    ssoRealm: 'eproc-tjrs',
  },
  // Sem o formato do usuário observado: o painel pede o login como digitado na entrada do eproc.
  TJRJ: { ...eprocProfile('TJRJ', TJRJ_SSO_ORIGINS, ACCOUNT_SESSION_LANES), ssoRealm: 'eproc-tjrj' },
  // Login nativo: cada sessão nova exige as credenciais, dentro do intervalo padrão.
  TJMS: { ...eprocProfile('TJMS', [], ACCOUNT_SESSION_LANES), nativeEprocLogin: true, ssoRenewal: false, ssoRealm: 'eproc-tjms' },
} satisfies Record<string, AccountProfile>;

/**
 * Hosts observados em 13/10/2026 (raiz do eproc de cada tribunal → Keycloak, realm `eproc`; TJRJ e
 * TRF4 em 15/10/2026; eproc do 2º grau em 17/10/2026). TJMS: perfil baseado no tutorial oficial
 * de 2FA, ainda sem homologação autenticada (20/10/2026).
 */
export const ACCOUNT_PROFILES: Record<AccountKey, AccountProfile> = {
  TJPR_PROJUDI: {
    court: 'TJPR_PROJUDI',
    integration: 'PUBLIC_TJPR_PROJUDI',
    system: 'Projudi',
    appOrigin: PROJUDI_ORIGIN,
    appBase: PROJUDI_APP_BASE,
    ssoOrigins: ['https://sso.projudi.tjpr.jus.br'],
    username: 'document',
    entryUrl: `${PROJUDI_APP_BASE}/home.do`,
    checkUrl: PROJUDI_ACCOUNT_SEARCH_URL,
    settingKey: 'projudiTjprSession',
    lease: 'projudi-tjpr-login',
    sessionLanes: ACCOUNT_SESSION_LANES,
    ssoRenewal: true,
    loginCooldownMs: LOGIN_COOLDOWN_MS,
    loginLink: projudiLoginLink,
    // A `home.do` mostra a escolha de acesso mesmo com a sessão aberta: confere-se numa página interna.
    loggedOut: (page) => projudiLoggedOut(page.html),
    loggedIn: projudiLoggedIn,
    profileLink: projudiProfileLink,
  },
  TJPR: FIRST_GRADE.TJPR,
  TJSC: FIRST_GRADE.TJSC,
  TJRS: FIRST_GRADE.TJRS,
  TJRJ: FIRST_GRADE.TJRJ,
  TJMS: FIRST_GRADE.TJMS,
  JFPR: trf4Profile('JFPR'),
  JFSC: trf4Profile('JFSC'),
  JFRS: trf4Profile('JFRS'),
  TRF4: trf4AppealProfile(),
  TJPR_G2: eprocAppealProfile('TJPR', FIRST_GRADE.TJPR),
  TJSC_G2: eprocAppealProfile('TJSC', FIRST_GRADE.TJSC),
  TJRS_G2: eprocAppealProfile('TJRS', FIRST_GRADE.TJRS),
  TJRJ_G2: eprocAppealProfile('TJRJ', FIRST_GRADE.TJRJ),
  TJMS_G2: eprocAppealProfile('TJMS', FIRST_GRADE.TJMS),
};

export function isAccountCourt(court: PublicCourt): court is AccountCourt {
  return court in ACCOUNT_PROFILES;
}

/**
 * Perfil da conta para a instância lida: o 2º grau do eproc usa o perfil `<TRIBUNAL>_G2` (a mesma
 * conta); o 1º grau, o TRF4 e o Projudi (um só sistema para as instâncias), o do conector.
 */
export function accountKeyFor(court: AccountCourt, grade: PublicGrade | undefined): AccountKey {
  const appeal = `${court}_G2`;
  return grade && grade !== 'G1' && appeal in ACCOUNT_PROFILES ? (appeal as AccountKey) : court;
}

/** Perfis que usam as credenciais da integração (a do conector e a do 2º grau). */
function profilesOfIntegration(integration: IntegrationKind): AccountProfile[] {
  return Object.values(ACCOUNT_PROFILES).filter((profile) => profile.integration === integration);
}

// ---------- Conta ----------

export type CourtAccount = {
  username: string;
  password: string;
  totpSecret: string | null;
  /** Hash das credenciais: outra conta invalida a sessão guardada. */
  fingerprint: string;
};

/**
 * `document`: CPF (11 dígitos) ou CNPJ (numérico ou alfanumérico, 14 caracteres), como o `pattern`
 * do SSO do Projudi, sem a máscara. `user`: o usuário como digitado, sem espaços.
 */
function normalizeUsername(profile: AccountProfile, value: unknown): string {
  if (typeof value !== 'string') return '';
  return profile.username === 'document'
    ? value.replace(/[^0-9A-Za-z]/g, '').toUpperCase()
    : value.replace(/\s+/g, '');
}

/** Usuário aceito pelo perfil (o do eproc: letras, números e `._@-`, de 3 a 60 caracteres). */
function validUsername(profile: AccountProfile, username: string): boolean {
  return profile.username === 'document'
    ? (username.length === 11 && isValidCpf(username)) || /^[A-Z0-9]{12}\d{2}$/.test(username)
    : /^[A-Za-z0-9._@-]{3,60}$/.test(username);
}

/** Rótulo do usuário nas mensagens e no painel. */
function usernameLabel(profile: AccountProfile): string {
  return profile.username === 'document' ? 'CPF/CNPJ' : 'usuário';
}

export function readCourtAccount(
  state: IntegrationState,
  profile: AccountProfile = ACCOUNT_PROFILES.TJPR_PROJUDI,
): CourtAccount | null {
  const username = normalizeUsername(profile, state.config.accountUsername);
  const password = state.secrets.accountPassword ?? '';
  const totpSecret = state.secrets.accountTotpSecret?.trim() || null;
  if (
    !(profile.username === 'document'
      ? /^(\d{11}|[A-Z0-9]{12}\d{2})$/.test(username)
      : validUsername(profile, username)) ||
    !password
  )
    return null;
  return {
    username,
    password,
    totpSecret,
    fingerprint: createHash('sha256')
      .update([username, password, totpSecret ?? ''].join('\u0000'))
      .digest('hex')
      .slice(0, 32),
  };
}

async function currentAccount(profile: AccountProfile): Promise<CourtAccount> {
  const account = readCourtAccount(await getIntegration(profile.integration), profile);
  if (!account)
    throw new PublicCourtError(
      'ACCOUNT_REFUSED',
      `Cadastre a conta do ${profile.system} (${usernameLabel(profile)} e senha) no painel.`,
    );
  return account;
}

// ---------- Sessão guardada ----------

type Refusal = { code: Extract<PublicCourtErrorCode, 'ACCOUNT_REFUSED' | 'ACCOUNT_ACTION'>; at: number };

/** Sessão do sistema de uma vaga (cookies do host do sistema). */
type Lane = {
  cookies: Record<string, string>;
  loggedAt: number | null;
  lastUsedAt: number | null;
  /** Último pedido de `keepCourtSessionsAlive` que encontrou a sessão aberta. */
  keptAliveAt?: number | null;
  /**
   * Último envio de credenciais e se a sessão dele já serviu uma consulta, na vaga: sem renovação
   * silenciosa (TRF4), o intervalo entre logins e o laço contam por vaga (`credentialWait`).
   */
  lastLoginAttemptAt?: number | null;
  lastLoginServed?: boolean;
};

/** Última atividade da sessão da vaga: login, consulta ou pedido do keep-alive. */
function laneActivity(lane: Lane): number {
  return Math.max(lane.loggedAt ?? 0, lane.lastUsedAt ?? 0, lane.keptAliveAt ?? 0);
}

type StoredSession = {
  v: 1;
  fingerprint: string;
  /**
   * Cookies por host do SSO, comuns às vagas. Gravações anteriores às vagas traziam aqui também o
   * host do sistema: lidas como a vaga 0 (`readSession`).
   */
  cookies: Record<string, Record<string, string>>;
  /** Sessão do sistema por vaga (`"0"`, `"1"`…). */
  lanes?: Record<string, Lane>;
  /** Último login e último uso de qualquer vaga (o painel). */
  loggedAt: number | null;
  lastUsedAt: number | null;
  lastLoginAttemptAt: number | null;
  /** Envios de credenciais da última hora (o teto `loginsPerHour`). */
  loginAttempts?: number[];
  /**
   * A sessão do último login com credenciais já serviu uma consulta. `false` até lá: se ela cair
   * antes, o próximo login espera `LOGIN_COOLDOWN_MS`, não o `loginCooldownMs` do perfil.
   */
  lastLoginServed?: boolean;
  lastTotpStep: number | null;
  refused: Refusal | null;
  /**
   * O login de uma vaga derrubou a sessão de outra (`KNOCKOUT_WINDOW_MS`): desde então, uma vaga só.
   * Sai ao salvar a conta de novo (`resetCourtSession`) ou com outra conta.
   */
  singleLaneSince?: number | null;
};

/** Vagas em uso pelo perfil: as do perfil ou, depois de uma vaga derrubar a outra, uma. */
function laneCount(profile: AccountProfile, stored: StoredSession): number {
  return stored.singleLaneSince ? 1 : Math.max(1, profile.sessionLanes);
}

function emptySession(fingerprint: string, previous?: StoredSession | null): StoredSession {
  return {
    v: 1,
    fingerprint,
    cookies: {},
    lanes: {},
    loggedAt: null,
    lastUsedAt: null,
    lastLoginAttemptAt: previous?.lastLoginAttemptAt ?? null,
    loginAttempts: previous?.loginAttempts ?? [],
    lastLoginServed: previous?.lastLoginServed,
    lastTotpStep: previous?.lastTotpStep ?? null,
    refused: null,
  };
}

/**
 * Sessão guardada da conta `fingerprint`; `sameAccount` falso quando a linha é de outra conta (ou
 * ilegível) e o resultado é a sessão vazia.
 */
function readSession(
  profile: AccountProfile,
  value: unknown,
  fingerprint: string,
): { stored: StoredSession; sameAccount: boolean } {
  const sealed = typeof value === 'object' && value !== null ? (value as { sealed?: unknown }).sealed : null;
  if (typeof sealed !== 'string') return { stored: emptySession(fingerprint), sameAccount: false };
  let stored: StoredSession;
  try {
    stored = decryptJson<StoredSession>(sealed);
  } catch (error) {
    logServerFailure('publicCourts/courtAccount:decrypt', error);
    return { stored: emptySession(fingerprint), sameAccount: false };
  }
  // Outra conta (usuário, senha ou chave trocados): a sessão antiga não vale, o último passo TOTP sim.
  if (stored?.v !== 1 || stored.fingerprint !== fingerprint)
    return { stored: emptySession(fingerprint, stored), sameAccount: false };
  const appHost = new URL(profile.appOrigin).host;
  const { [appHost]: legacy, ...sso } = stored.cookies ?? {};
  const lanes = { ...stored.lanes };
  if (legacy && !lanes['0'])
    lanes['0'] = { cookies: legacy, loggedAt: stored.loggedAt, lastUsedAt: stored.lastUsedAt };
  return { stored: { ...stored, cookies: sso, lanes }, sameAccount: true };
}

async function readStored(profile: AccountProfile, fingerprint: string): Promise<StoredSession> {
  const row = await db.globalSetting.findUnique({ where: { key: profile.settingKey } });
  return readSession(profile, row?.value, fingerprint).stored;
}

/**
 * Altera a sessão guardada com a linha travada (`FOR UPDATE`): as vagas gravam cookies, tentativas
 * e o passo TOTP ao mesmo tempo, e uma não apaga a gravação da outra. `change` devolve `null` para
 * não gravar (a linha passou a outra conta, por exemplo).
 */
async function updateStored(
  profile: AccountProfile,
  fingerprint: string,
  change: (stored: StoredSession, sameAccount: boolean) => StoredSession | null,
): Promise<StoredSession> {
  const key = profile.settingKey;
  return db.$transaction(
    async (tx) => {
      // A linha vazia (lida como sessão vazia) existe antes da trava: dois criadores não se sobrepõem.
      await tx.$executeRaw`INSERT INTO "GlobalSetting" ("key", "value", "updatedAt") VALUES (${key}, '{}'::jsonb, now()) ON CONFLICT ("key") DO NOTHING`;
      const rows = await tx.$queryRaw<
        { value: unknown }[]
      >`SELECT "value" FROM "GlobalSetting" WHERE "key" = ${key} FOR UPDATE`;
      const { stored, sameAccount } = readSession(profile, rows[0]?.value, fingerprint);
      const next = change(stored, sameAccount);
      if (!next) return stored;
      await tx.globalSetting.update({ where: { key }, data: { value: { sealed: encryptJson(next) } } });
      return next;
    },
    { maxWait: 10_000, timeout: 15_000 },
  );
}

/** Conta salva de novo no painel: a mesma conta só retira a suspensão; outra descarta a sessão. */
export async function resetCourtSession(
  court: AccountCourt,
  options: { keepSession: boolean },
): Promise<void> {
  // A mesma conta serve o 1º e o 2º grau: as sessões dos dois perfis seguem a conta salva.
  for (const profile of profilesOfIntegration(ACCOUNT_PROFILES[court].integration)) {
    const account = readCourtAccount(await getIntegration(profile.integration, { fresh: true }), profile);
    if (!account) {
      await db.globalSetting.deleteMany({ where: { key: profile.settingKey } });
      continue;
    }
    await updateStored(profile, account.fingerprint, (stored) =>
      options.keepSession
        ? { ...stored, refused: null, singleLaneSince: null }
        : emptySession(account.fingerprint, stored),
    );
  }
}

// ---------- Pedidos do login (sistema e SSO) ----------

class HostCookies {
  constructor(readonly hosts: Record<string, Record<string, string>> = {}) {}
  store(url: URL, response: Response): void {
    const jar = (this.hosts[url.host] ??= {});
    for (const line of response.headers.getSetCookie()) {
      const pair = line.split(';')[0];
      const at = pair.indexOf('=');
      if (at <= 0) continue;
      const name = pair.slice(0, at).trim();
      const value = pair.slice(at + 1).trim();
      if (value && !/max-age=0|expires=Thu, 01 Jan 1970/i.test(line)) jar[name] = value;
      else delete jar[name];
    }
  }
  header(url: URL): string {
    return Object.entries(this.hosts[url.host] ?? {})
      .map(([name, value]) => `${name}=${value}`)
      .join('; ');
  }
}

type Page = { url: URL; html: string };

/** Antes do envio da senha: manutenção do login ou página nova. */
const UNKNOWN_LOGIN_PAGE = 'A página de login do tribunal não abriu como esperado (manutenção ou mudança).';

class LoginStepError extends Error {
  constructor(
    readonly code: PublicCourtErrorCode,
    readonly retryAfterMs: number | null = null,
    /** Causa, quando difere da frase geral do código. */
    reason?: string,
  ) {
    super(reason ?? PUBLIC_ERROR_MESSAGES[code]);
  }
}

function allowed(profile: AccountProfile, url: URL): boolean {
  return (
    url.protocol === 'https:' && (url.origin === profile.appOrigin || profile.ssoOrigins.includes(url.origin))
  );
}

/** Um pedido seguindo os redirecionamentos entre o sistema e o SSO (só os hosts do perfil). */
async function go(
  profile: AccountProfile,
  jar: HostCookies,
  start: URL,
  init: { method?: 'GET' | 'POST'; body?: URLSearchParams; referer?: string } = {},
): Promise<Page> {
  let url = start;
  let method = init.method ?? 'GET';
  let body = init.body;
  let referer = init.referer;
  for (let hop = 0; hop < 12; hop++) {
    if (!allowed(profile, url)) throw new LoginStepError('UNAVAILABLE', null, 'O login do tribunal levou a outro endereço.');
    let response: Response;
    try {
      response = await fetch(url, {
        method,
        redirect: 'manual',
        headers: {
          'User-Agent': BROWSER_USER_AGENT,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'pt-BR,pt;q=0.9',
          ...(body ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
          ...(referer ? { Referer: referer } : {}),
          ...(jar.header(url) ? { Cookie: jar.header(url) } : {}),
        },
        body: body?.toString(),
        signal: AbortSignal.timeout(STEP_TIMEOUT_MS),
      });
    } catch (error) {
      throw loginNetworkError(error);
    }
    jar.store(url, response);
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      await response.body?.cancel().catch(() => undefined);
      if (!location) throw new LoginStepError('UNAVAILABLE', null, UNKNOWN_LOGIN_PAGE);
      referer = url.toString();
      url = new URL(location, url);
      method = 'GET';
      body = undefined;
      continue;
    }
    if (response.status >= 400) {
      await response.body?.cancel().catch(() => undefined);
      if (response.status === 403) throw new LoginStepError('BLOCKED');
      if (response.status === 429)
        throw new LoginStepError(
          'RATE_LIMITED',
          readRateHeaders(Object.fromEntries(response.headers), Date.now(), Infinity).retryAfterMs,
        );
      throw new LoginStepError(
        'UNAVAILABLE',
        null,
        response.status >= 500 ? serverFailure(response.status).message : UNKNOWN_LOGIN_PAGE,
      );
    }
    try {
      const raw = await readLimitedText(response, MAX_HTML_BYTES);
      return { url, html: raw };
    } catch (error) {
      throw loginNetworkError(error);
    }
  }
  throw new LoginStepError('UNAVAILABLE', null, 'O login do tribunal redirecionou demais.');
}

function loginNetworkError(error: unknown): LoginStepError {
  if ((error as Error | null)?.name === 'TimeoutError') return new LoginStepError('TIMEOUT');
  return new LoginStepError('UNAVAILABLE', null, networkFailure(error).message);
}

type LoginField = { name: string; type: string; value: string; checked: boolean };
type LoginForm = { action: URL; fields: LoginField[] };

/** Formulários do login: SSO do perfil ou, no login nativo, POST ao próprio eproc. */
function loginForms(profile: AccountProfile, page: Page): LoginForm[] {
  const forms: LoginForm[] = [];
  for (const match of page.html.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi)) {
    const action = attribute(`<form ${match[1]}>`, 'action');
    if (!action && !profile.nativeEprocLogin) continue;
    if (
      profile.nativeEprocLogin &&
      (attribute(`<form ${match[1]}>`, 'method') ?? 'get').toLowerCase() !== 'post'
    )
      continue;
    let url: URL;
    try {
      url = new URL(decodeEntities(action || page.url.toString()), page.url);
    } catch {
      continue;
    }
    if (
      profile.nativeEprocLogin
        ? url.origin !== profile.appOrigin || url.protocol !== 'https:'
        : !profile.ssoOrigins.includes(url.origin)
    )
      continue;
    const tags = inputTags(match[2]);
    if (profile.nativeEprocLogin)
      tags.push(...[...match[2].matchAll(/<button\b[^>]*>/gi)].map((button) => button[0]));
    const fields = tags.flatMap((tag) => {
      const name = attribute(tag, 'name');
      if (!name) return [];
      if (profile.nativeEprocLogin && /\sdisabled(?:\s|=|>)/i.test(tag)) return [];
      const type = (attribute(tag, 'type') ?? (/^<button\b/i.test(tag) ? 'submit' : 'text')).toLowerCase();
      return [{ name, type, value: attribute(tag, 'value') ?? '', checked: /\schecked\b/i.test(tag) }];
    });
    forms.push({ action: url, fields });
  }
  return forms;
}

/**
 * Login nativo do eproc do TJMS, conforme o tutorial oficial de 2FA (20/10/2026): usuário/senha,
 * depois o código do autenticador. Só envia formulários POST da própria origem, conserva os
 * ocultos e só conclui com os marcadores da sessão aberta. Um formulário repetido suspende a conta,
 * como no Keycloak; página desconhecida ou firewall nunca é interpretado como login concluído.
 * O contrato ainda depende de homologação autenticada no portal (a entrada respondeu 403).
 */
async function performNativeEprocLogin(
  profile: AccountProfile,
  account: CourtAccount,
  jar: HostCookies,
  options: LoginOptions,
): Promise<void> {
  let page = await go(profile, jar, new URL(profile.entryUrl));
  let sentAccount = false;
  let step: number | null = null;
  for (let round = 0; round < 6; round++) {
    if (profile.loggedIn(page.html)) return;
    const choice = profile.profileLink(page.html);
    if (choice) {
      page = await go(profile, jar, new URL(choice, page.url), { referer: page.url.toString() });
      continue;
    }
    const forms = loginForms(profile, page);
    const otp = (form: LoginForm) =>
      form.fields.find(
        (field) =>
          !NOT_TYPED.has(field.type) &&
          /^(?:otp|totp|txtAcessoCodigo|txtCodigoAcesso|txtCodigoAutenticacao|txtCodigo|txtToken)$/i.test(
            field.name,
          ),
      );
    const username = (form: LoginForm) =>
      form.fields.find(
        (field) =>
          !NOT_TYPED.has(field.type) && /^(?:txtUsuario|txtLogin|username|usuario)$/i.test(field.name),
      );
    const password = (form: LoginForm) =>
      form.fields.find(
        (field) => field.type === 'password' && /^(?:pwdSenha|txtSenha|password|senha)$/i.test(field.name),
      );
    const form = forms.find((candidate) => otp(candidate) || (username(candidate) && password(candidate)));
    if (!form)
      throw sentAccount || step !== null
        ? new LoginStepError('ACCOUNT_ACTION')
        : new LoginStepError('UNAVAILABLE', null, UNKNOWN_LOGIN_PAGE);
    const body = new URLSearchParams();
    for (const field of form.fields)
      if (field.type === 'hidden' || (field.type === 'radio' && field.checked))
        body.set(field.name, field.value);
    const code = otp(form);
    if (code) {
      if (step !== null) throw new LoginStepError('ACCOUNT_REFUSED');
      if (!account.totpSecret)
        throw new PublicCourtError(
          'ACCOUNT_ACTION',
          'O eproc pediu o código do segundo fator. Cadastre a chave TOTP da conta no painel.',
        );
      if (!options.allowCredentials) throw new LoginStepError('LOGIN_COOLDOWN');
      step = await nextTotpStep(options.lastStep);
      await options.onStep(step);
      body.set(code.name, totpCode(account.totpSecret, step));
    } else {
      if (sentAccount || step !== null) throw new LoginStepError('ACCOUNT_REFUSED');
      if (!options.allowCredentials) throw new LoginStepError('LOGIN_COOLDOWN');
      await options.beforeCredentials();
      sentAccount = true;
      body.set(username(form)!.name, account.username);
      body.set(password(form)!.name, account.password);
    }
    const submit = form.fields.find((field) => field.type === 'submit');
    if (submit) body.set(submit.name, submit.value);
    page = await go(profile, jar, form.action, { method: 'POST', body, referer: page.url.toString() });
  }
  throw new LoginStepError('ACCOUNT_ACTION');
}

type LoginOptions = {
  allowCredentials: boolean;
  lastStep: number | null;
  beforeCredentials: () => Promise<void>;
  onStep: (step: number) => Promise<void>;
};

/** Campo do código TOTP no formulário: o oculto do tema do TJPR ou o visível do tema padrão. */
function otpField(form: LoginForm): LoginField | undefined {
  return (
    form.fields.find((field) => !NOT_TYPED.has(field.type) && OTP_FIELD.test(field.name)) ??
    form.fields.find((field) => field.type === 'hidden' && HIDDEN_OTP_FIELD.test(field.name))
  );
}

/** Mensagem de erro do Keycloak (`input-error`, `alert-error`), sem HTML. */
function ssoMessage(html: string): string {
  const match = html.match(
    /<(span|div)\b[^>]*(?:id|class)\s*=\s*["'][^"']*(?:input-error|alert-error|kc-feedback-text)[^"']*["'][^>]*>([\s\S]*?)<\/\1>/i,
  );
  return match ? htmlText(match[2]).slice(0, 200) : '';
}

async function nextTotpStep(lastStep: number | null): Promise<number> {
  if (totpStep(Date.now()) === lastStep || msUntilNextStep(Date.now()) < TOTP_EDGE_MS)
    await new Promise((resolve) => setTimeout(resolve, msUntilNextStep(Date.now()) + 500));
  if (totpStep(Date.now()) === lastStep)
    await new Promise((resolve) => setTimeout(resolve, TOTP_STEP_SECONDS * 1000));
  return totpStep(Date.now());
}

/**
 * Login completo (ou a renovação silenciosa pelo SSO). `allowCredentials` falso: só segue o SSO;
 * se ele pedir senha, para sem enviar nada (`LOGIN_COOLDOWN`). `beforeCredentials`/`onStep` gravam
 * a tentativa e o passo TOTP antes de os dados saírem.
 */
async function performLogin(
  profile: AccountProfile,
  account: CourtAccount,
  jar: HostCookies,
  options: LoginOptions,
): Promise<void> {
  if (profile.nativeEprocLogin) return performNativeEprocLogin(profile, account, jar, options);
  const entry = await go(profile, jar, new URL(profile.entryUrl));
  const link = profile.loginLink?.(entry.html) ?? null;
  if (
    entry.url.origin === profile.appOrigin &&
    !profile.loggedOut(entry) &&
    !link &&
    !/kc-form-login/.test(entry.html)
  )
    return;
  if (profile.loginLink && !link && entry.url.origin === profile.appOrigin)
    throw new LoginStepError('UNAVAILABLE', null, UNKNOWN_LOGIN_PAGE);
  let page = link
    ? await go(profile, jar, new URL(link, entry.url), { referer: entry.url.toString() })
    : entry;
  let sentAccount = false;
  let step: number | null = null;
  for (let round = 0; round < 6; round++) {
    if (page.url.origin === profile.appOrigin) {
      const choice = profile.profileLink(page.html);
      if (choice) {
        const chosen = await go(profile, jar, new URL(choice, page.url), { referer: page.url.toString() });
        if (profile.loggedOut(chosen)) throw new LoginStepError('ACCOUNT_ACTION');
        return;
      }
      if (!profile.loggedOut(page)) return;
      throw sentAccount
        ? new LoginStepError('ACCOUNT_ACTION')
        : new LoginStepError('UNAVAILABLE', null, UNKNOWN_LOGIN_PAGE);
    }
    const form = loginForms(profile, page).find(
      (candidate) => candidate.fields.some((field) => field.name === 'password') || otpField(candidate),
    );
    // Página do SSO sem formulário conhecido: depois do envio dos dados, ação pedida na conta
    // (troca de senha, termo, cadastro do segundo fator, vínculo no broker); antes, manutenção.
    if (!form)
      throw sentAccount || step !== null
        ? new LoginStepError('ACCOUNT_ACTION')
        : new LoginStepError('UNAVAILABLE', null, UNKNOWN_LOGIN_PAGE);
    const body = new URLSearchParams();
    // Ocultos e a opção marcada (`selectedCredentialId`, com mais de um autenticador na conta).
    for (const field of form.fields)
      if (field.type === 'hidden' || (field.type === 'radio' && field.checked))
        body.set(field.name, field.value);
    const otp = otpField(form);
    if (form.fields.some((field) => field.name === 'password') && !otp) {
      // O formulário de login de novo: o SSO recusou o usuário e a senha.
      if (sentAccount) throw new LoginStepError('ACCOUNT_REFUSED');
      if (!options.allowCredentials) throw new LoginStepError('LOGIN_COOLDOWN');
      await options.beforeCredentials();
      sentAccount = true;
      body.set('username', account.username);
      body.set('password', account.password);
      if (form.fields.some((field) => field.name === 'credentialId')) body.set('credentialId', '');
    } else if (otp) {
      // O formulário do código de novo: o SSO recusou o código TOTP.
      if (step !== null) throw new LoginStepError('ACCOUNT_REFUSED');
      if (!account.totpSecret)
        throw new PublicCourtError(
          'ACCOUNT_ACTION',
          `O ${profile.system} pediu o código do segundo fator. Cadastre a chave TOTP da conta no painel.`,
        );
      if (!options.allowCredentials) throw new LoginStepError('LOGIN_COOLDOWN');
      step = await nextTotpStep(options.lastStep);
      await options.onStep(step);
      body.set(otp.name, totpCode(account.totpSecret, step));
      const submit = form.fields.find((field) => field.type === 'submit' && field.name);
      if (submit) body.set(submit.name, submit.value);
    }
    const before = page.url.toString();
    page = await go(profile, jar, form.action, { method: 'POST', body, referer: before });
    if (
      profile.ssoOrigins.includes(page.url.origin) &&
      ssoMessage(page.html) &&
      /bloquead|desabilitad|disabled|locked/i.test(ssoMessage(page.html))
    )
      throw new LoginStepError('ACCOUNT_ACTION');
  }
  throw new LoginStepError('ACCOUNT_ACTION');
}

// ---------- Uso da sessão ----------

function refusalError(profile: AccountProfile, refused: Refusal): PublicCourtError {
  const message = PUBLIC_ERROR_MESSAGES[refused.code].replace('O Projudi', `O ${profile.system}`);
  return new PublicCourtError(
    refused.code,
    profile.username === 'user' ? message.replace('o CPF/CNPJ', 'o usuário') : message,
  );
}

/** Reserva já detida por outra chamada (vaga ocupada ou login em andamento). */
class LeaseBusy extends Error {}

function wait(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener('abort', done, { once: true });
  });
}

/** Lease do login: o do perfil ou, num realm comum a mais de um perfil (`ssoRealm`), o do realm. */
function loginLease(profile: AccountProfile): string {
  return profile.ssoRealm ? `${profile.ssoRealm}-login` : profile.lease;
}

/**
 * Último passo TOTP enviado com a conta: o do perfil e, num realm comum (`ssoRealm`), o dos outros
 * perfis dele (a mesma conta e a mesma chave; o Keycloak recusa o código já usado). A linha de
 * outro perfil com outra conta guarda o passo do mesmo jeito (`readSession`).
 */
function lastTotpStep(realm: StoredSession[]): number | null {
  const known = realm.map((stored) => stored.lastTotpStep).filter((step): step is number => step !== null);
  return known.length ? Math.max(...known) : null;
}

/**
 * Sessões guardadas do realm: a do perfil e as dos outros perfis do mesmo `ssoRealm` (passo TOTP e
 * envios de credenciais; os cookies de outro perfil não são usados).
 */
async function realmSessions(profile: AccountProfile, stored: StoredSession): Promise<StoredSession[]> {
  const peers = Object.values(ACCOUNT_PROFILES).filter(
    (peer) => peer !== profile && peer.ssoRealm !== undefined && peer.ssoRealm === profile.ssoRealm,
  );
  if (!peers.length) return [stored];
  const rows = await db.globalSetting.findMany({
    where: { key: { in: peers.map((peer) => peer.settingKey) } },
  });
  return [
    stored,
    ...rows.map(
      (row) =>
        readSession(
          peers.find((peer) => peer.settingKey === row.key) ?? profile,
          row.value,
          stored.fingerprint,
        ).stored,
    ),
  ];
}

/**
 * Último envio de credenciais e o laço que contam para a vaga: os do perfil ou, sem renovação
 * silenciosa (cada vaga entra com as próprias credenciais), os da vaga. Gravações anteriores às
 * vagas com credenciais guardavam só os do perfil: valem para a vaga 0.
 */
function loginRecord(
  profile: AccountProfile,
  stored: StoredSession,
  lane: number,
): { at: number | null; served: boolean | undefined } {
  const own = stored.lanes?.[lane];
  if (profile.ssoRenewal || (lane === 0 && own?.lastLoginAttemptAt === undefined))
    return { at: stored.lastLoginAttemptAt, served: stored.lastLoginServed };
  return { at: own?.lastLoginAttemptAt ?? null, served: own?.lastLoginServed };
}

/**
 * Espera (ms) até a vaga poder enviar as credenciais, ou 0: o intervalo do perfil (ou os 15 min,
 * se a sessão do último login caiu sem servir uma consulta), contado por vaga sem renovação
 * silenciosa (`loginRecord`), e o teto por hora do realm, somadas as vagas.
 */
function credentialWait(
  profile: AccountProfile,
  stored: StoredSession,
  realm: StoredSession[],
  now: number,
  lane: number,
): number {
  const record = loginRecord(profile, stored, lane);
  const interval = record.served === false ? LOGIN_COOLDOWN_MS : profile.loginCooldownMs;
  const cooling = record.at === null ? 0 : record.at + interval - now;
  if (!profile.loginsPerHour) return Math.max(0, cooling);
  const recent = realm
    .flatMap((session) => session.loginAttempts ?? [])
    .filter((at) => now - at < LOGIN_WINDOW_MS)
    .sort((a, b) => a - b);
  const capped =
    recent.length >= profile.loginsPerHour
      ? recent[recent.length - profile.loginsPerHour] + LOGIN_WINDOW_MS - now
      : 0;
  return Math.max(0, cooling, capped);
}

/**
 * Entra (ou renova a sessão da vaga) sob o lease do login (`loginLease`), gravando a tentativa e o
 * resultado. `diagnostic` ("Testar conexão"): vale com a suspensão e sem o intervalo entre logins.
 * Com outro login em andamento (outra vaga ou outro perfil do realm), espera por ele e segue depois,
 * pelo SSO que ele deixou (ou, sem `ssoRenewal`, com as credenciais).
 */
async function ensureLogin(
  profile: AccountProfile,
  account: CourtAccount,
  lane: number,
  diagnostic: boolean,
  signal: AbortSignal,
): Promise<StoredSession> {
  const deadline = Date.now() + LOGIN_WAIT_MS;
  for (;;) {
    try {
      return await withOperationLease(
        loginLease(profile),
        { maxMs: 120_000, busy: () => new LeaseBusy() },
        () => login(profile, account, lane, diagnostic),
      );
    } catch (error) {
      if (!(error instanceof LeaseBusy)) throw error;
    }
    if (signal.aborted) throw new PublicCourtError('TIMEOUT');
    if (Date.now() + POLL_MS > deadline) throw new PublicCourtError('BUSY');
    await wait(POLL_MS, signal);
  }
}

async function login(
  profile: AccountProfile,
  account: CourtAccount,
  lane: number,
  diagnostic: boolean,
): Promise<StoredSession> {
  const fingerprint = account.fingerprint;
  const stored = await readStored(profile, fingerprint);
  if (stored.refused && !diagnostic) throw refusalError(profile, stored.refused);
  // Só os cookies do SSO: a vaga recebe uma sessão nova do sistema (a expirada ou nenhuma).
  const jar = new HostCookies(structuredClone(stored.cookies));
  const appHost = new URL(profile.appOrigin).host;
  const realm = await realmSessions(profile, stored);
  const waitMs = credentialWait(profile, stored, realm, Date.now(), lane);
  // Sem renovação silenciosa (TRF4 ou login nativo do TJMS), no intervalo nem abre o login.
  if (waitMs > 0 && !diagnostic && !profile.ssoRenewal)
    throw new PublicCourtError(
      'LOGIN_COOLDOWN',
      PUBLIC_ERROR_MESSAGES.LOGIN_COOLDOWN.replace('Projudi', profile.system),
      waitMs,
    );
  let sentCredentials = false;
  try {
    await performLogin(profile, account, jar, {
      allowCredentials: diagnostic || waitMs === 0,
      lastStep: lastTotpStep(realm),
      beforeCredentials: async () => {
        sentCredentials = true;
        await updateStored(profile, fingerprint, (latest) => {
          const now = Date.now();
          const own: Lane = latest.lanes?.[lane] ?? { cookies: {}, loggedAt: null, lastUsedAt: null };
          return {
            ...latest,
            lastLoginAttemptAt: now,
            loginAttempts: [...(latest.loginAttempts ?? []).filter((at) => now - at < LOGIN_WINDOW_MS), now],
            lanes: { ...latest.lanes, [lane]: { ...own, lastLoginAttemptAt: now } },
          };
        });
      },
      onStep: async (step) => {
        await updateStored(profile, fingerprint, (latest) => ({ ...latest, lastTotpStep: step }));
      },
    });
  } catch (error) {
    const code = error instanceof LoginStepError || error instanceof PublicCourtError ? error.code : null;
    if (code === 'ACCOUNT_REFUSED' || code === 'ACCOUNT_ACTION')
      await updateStored(profile, fingerprint, (latest) => ({
        ...latest,
        cookies: {},
        lanes: {},
        loggedAt: null,
        refused: { code, at: Date.now() },
      }));
    if (error instanceof LoginStepError)
      throw code === 'ACCOUNT_REFUSED' || code === 'ACCOUNT_ACTION'
        ? refusalError(profile, { code, at: Date.now() })
        : new PublicCourtError(error.code, error.message, error.retryAfterMs);
    throw error;
  }
  const { [appHost]: appCookies = {}, ...sso } = jar.hosts;
  const now = Date.now();
  return updateStored(profile, fingerprint, (latest) => ({
    ...latest,
    cookies: sso,
    lanes: {
      ...latest.lanes,
      [lane]: {
        lastLoginAttemptAt: latest.lanes?.[lane]?.lastLoginAttemptAt,
        lastLoginServed: sentCredentials ? false : latest.lanes?.[lane]?.lastLoginServed,
        cookies: appCookies,
        loggedAt: now,
        lastUsedAt: now,
      },
    },
    loggedAt: now,
    lastUsedAt: now,
    // Login com credenciais: a sessão nova ainda não serviu (o laço é medido a partir daqui).
    lastLoginServed: sentCredentials ? false : latest.lastLoginServed,
    refused: null,
  }));
}

/**
 * Reserva uma vaga de sessão do tribunal (`lanes`, de `laneCount`; a primeira livre) e roda `task` nela. A
 * reserva aborta o `signal` da vaga se vencer (`LANE_MAX_MS`) ou passar a outra chamada: a consulta
 * para antes de outra usar a mesma sessão. Sem vaga livre em `LANE_WAIT_MS`, `BUSY`.
 */
async function withSessionLane<T>(
  profile: AccountProfile,
  lanes: number,
  signal: AbortSignal | undefined,
  task: (lane: number, signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const deadline = Date.now() + LANE_WAIT_MS;
  const name = profile.lease.replace(/-login$/, '');
  for (;;) {
    for (let lane = 0; lane < lanes; lane++) {
      try {
        return await withOperationLease(
          `${name}-session-${lane}`,
          { maxMs: LANE_MAX_MS, busy: () => new LeaseBusy() },
          (lease) => {
            const signals = [lease.signal, signal].filter((item): item is AbortSignal => Boolean(item));
            return task(lane, AbortSignal.any(signals));
          },
        );
      } catch (error) {
        if (!(error instanceof LeaseBusy)) throw error;
      }
    }
    if (signal?.aborted) throw new PublicCourtError('TIMEOUT');
    if (Date.now() + POLL_MS > deadline) throw new PublicCourtError('BUSY');
    await wait(POLL_MS, signal);
  }
}

/**
 * A sessão guardada da vaga caiu (`LOGIN_REQUIRED`) menos de `KNOCKOUT_WINDOW_MS` depois da última
 * atividade, e outra vaga entrou depois dela: o login da outra a derrubou. O perfil passa a uma vaga
 * (`singleLaneSince`) e o log registra a troca; a consulta segue com um login nesta vaga.
 */
async function detectKnockout(
  profile: AccountProfile,
  account: CourtAccount,
  lane: number,
  lastActivity: number,
): Promise<void> {
  if (profile.sessionLanes < 2 || Date.now() - lastActivity >= KNOCKOUT_WINDOW_MS) return;
  let changed = false;
  await updateStored(profile, account.fingerprint, (latest, sameAccount) => {
    if (!sameAccount || latest.singleLaneSince) return null;
    const otherLogin = Object.entries(latest.lanes ?? {}).some(
      ([key, other]) => Number(key) !== lane && (other.loggedAt ?? 0) > lastActivity,
    );
    if (!otherLogin) return null;
    changed = true;
    return { ...latest, singleLaneSince: Date.now() };
  });
  if (changed)
    logServerFailure(
      'publicCourts/courtAccount:singleLane',
      new Error(
        `${profile.court}: o login de uma vaga derrubou a sessão da outra; o perfil passa a uma sessão por vez.`,
      ),
    );
}

/**
 * Executa `task` com uma sessão autenticada do sistema do tribunal, na vaga reservada
 * (`withSessionLane`): a sessão guardada da vaga (se usada há pouco ou, sem `ssoRenewal`, enquanto
 * existir) ou uma nova; se a página mostrar
 * a sessão encerrada (`LOGIN_REQUIRED`), entra de novo uma vez. Os cookies atualizados da vaga
 * voltam cifrados para o banco. `fetch` é o da consulta (conta as requisições da busca no
 * registro); o login segue pelo próprio cliente.
 */
export async function withCourtAccount<T>(
  court: AccountKey,
  task: (session: CourtSession) => Promise<T>,
  options: { signal?: AbortSignal; diagnostic?: boolean; fetch?: FetchLike } = {},
): Promise<T> {
  const profile = ACCOUNT_PROFILES[court];
  const account = await currentAccount(profile);
  const diagnostic = Boolean(options.diagnostic);
  const initial = await readStored(profile, account.fingerprint);
  if (initial.refused && !diagnostic) throw refusalError(profile, initial.refused);
  return withSessionLane(profile, laneCount(profile, initial), options.signal, async (lane, signal) => {
    let stored = await readStored(profile, account.fingerprint);
    if (stored.refused && !diagnostic) throw refusalError(profile, stored.refused);
    const current = stored.lanes?.[lane];
    // Sem renovação silenciosa, a sessão parada é tentada antes: o login novo custa senha e código, e
    // a sessão que já expirou volta como `LOGIN_REQUIRED` (o login segue abaixo).
    const fresh =
      current !== undefined &&
      Object.keys(current.cookies).length > 0 &&
      (!profile.ssoRenewal ||
        (current.lastUsedAt != null && Date.now() - current.lastUsedAt < SESSION_IDLE_MS));
    if (!fresh) stored = await ensureLogin(profile, account, lane, diagnostic, signal);
    for (let attempt = 1; ; attempt++) {
      const session = new CourtSession(profile.appBase, {
        signal,
        fetch: options.fetch,
        foreignRedirect: 'LOGIN_REQUIRED',
      });
      session.importCookies(stored.lanes?.[lane]?.cookies ?? {});
      try {
        const result = await task(session);
        const now = Date.now();
        await updateStored(profile, account.fingerprint, (latest, sameAccount) =>
          sameAccount
            ? {
                ...latest,
                lanes: {
                  ...latest.lanes,
                  [lane]: {
                    ...latest.lanes?.[lane],
                    loggedAt: latest.lanes?.[lane]?.loggedAt ?? null,
                    cookies: session.exportCookies(),
                    lastUsedAt: now,
                    lastLoginServed: true,
                  },
                },
                lastUsedAt: now,
                lastLoginServed: true,
              }
            : null,
        );
        return result;
      } catch (error) {
        // "Não encontrado" veio de páginas da sessão: ela serviu a consulta (não é o laço).
        if (error instanceof PublicCourtError && error.code === 'NOT_FOUND')
          await updateStored(profile, account.fingerprint, (latest, sameAccount) => {
            const own = latest.lanes?.[lane];
            if (!sameAccount || (latest.lastLoginServed !== false && own?.lastLoginServed !== false))
              return null;
            return {
              ...latest,
              lastLoginServed: true,
              lanes: own ? { ...latest.lanes, [lane]: { ...own, lastLoginServed: true } } : latest.lanes,
            };
          });
        if (!(error instanceof PublicCourtError && error.code === 'LOGIN_REQUIRED') || attempt > 1)
          throw error;
        if (fresh && current) await detectKnockout(profile, account, lane, laneActivity(current));
        stored = await ensureLogin(profile, account, lane, diagnostic, signal);
      }
    }
  });
}

/**
 * Mantém viva a sessão do sistema das contas com `keepAliveMs` (eproc do TRF4): para cada vaga com
 * sessão guardada e parada há mais que o intervalo (último login, uso ou pedido desta rotina), pede a
 * página inicial e grava os cookies renovados. Passadas 8 h sem consulta (`KEEP_ALIVE_MAX_IDLE_MS`),
 * deixa a sessão expirar: a próxima consulta faz o login. Nunca entra de novo nem envia credenciais: se a página
 * mostrar a sessão encerrada, só descarta a da vaga (a próxima consulta faz o login, dentro das
 * proteções da conta). A vaga em uso por uma consulta é pulada, porque a consulta já a mantém. Conta
 * desligada, sem cadastro ou suspensa não recebe pedido. Falha de um perfil não impede os outros.
 */
export async function keepCourtSessionsAlive(): Promise<void> {
  for (const profile of Object.values(ACCOUNT_PROFILES)) {
    const interval = profile.keepAliveMs;
    if (!interval) continue;
    try {
      const state = await getIntegration(profile.integration);
      const account = state.config.useAccount === true ? readCourtAccount(state, profile) : null;
      if (!account) continue;
      const initial = await readStored(profile, account.fingerprint);
      for (let lane = 0; lane < laneCount(profile, initial); lane++) {
        const stored = await readStored(profile, account.fingerprint);
        if (!stored.refused && keepAliveDue(interval, stored.lanes?.[lane], Date.now()))
          await keepLaneAlive(profile, account, lane);
      }
    } catch (error) {
      logServerFailure('publicCourts/courtAccount:keepAlive', error);
    }
  }
}

/**
 * A vaga tem sessão, parada há `interval` desde a última atividade (`laneActivity`) e usada por uma
 * consulta (ou aberta pelo login) há menos de `KEEP_ALIVE_MAX_IDLE_MS`: depois disso, a sessão
 * sem uso é deixada expirar.
 */
function keepAliveDue(interval: number, lane: Lane | undefined, now: number): boolean {
  if (!lane || Object.keys(lane.cookies).length === 0) return false;
  const lastUse = Math.max(lane.loggedAt ?? 0, lane.lastUsedAt ?? 0);
  return now - laneActivity(lane) >= interval && now - lastUse < KEEP_ALIVE_MAX_IDLE_MS;
}

async function keepLaneAlive(profile: AccountProfile, account: CourtAccount, lane: number): Promise<void> {
  const name = profile.lease.replace(/-login$/, '');
  try {
    await withOperationLease(
      `${name}-session-${lane}`,
      { maxMs: LANE_MAX_MS, busy: () => new LeaseBusy() },
      async (lease) => {
        // Relê com a vaga reservada: a consulta que acabou de usá-la já renovou a sessão.
        const stored = await readStored(profile, account.fingerprint);
        const current = stored.lanes?.[lane];
        if (stored.refused || !current || !keepAliveDue(profile.keepAliveMs ?? 0, current, Date.now()))
          return;
        const session = new CourtSession(profile.appBase, {
          signal: lease.signal,
          foreignRedirect: 'LOGIN_REQUIRED',
        });
        session.importCookies(current.cookies);
        let open = false;
        try {
          open = profile.loggedIn((await session.get(profile.checkUrl)).text);
        } catch (error) {
          // Sessão encerrada: descarta a da vaga. Indisponibilidade do tribunal: tenta de novo no próximo ciclo.
          if (!(error instanceof PublicCourtError && error.code === 'LOGIN_REQUIRED')) throw error;
        }
        const now = Date.now();
        await updateStored(profile, account.fingerprint, (latest, sameAccount) => {
          if (!sameAccount) return null;
          const laneNow = latest.lanes?.[lane];
          if (!laneNow) return null;
          return {
            ...latest,
            lanes: {
              ...latest.lanes,
              [lane]: open
                ? { ...laneNow, cookies: session.exportCookies(), keptAliveAt: now }
                : { ...laneNow, cookies: {}, loggedAt: null },
            },
          };
        });
      },
    );
  } catch (error) {
    if (error instanceof LeaseBusy) return;
    if (error instanceof PublicCourtError) {
      // Falha do tribunal (fora do ar, firewall): não é da rotina; o próximo ciclo tenta de novo.
      logServerFailure('publicCourts/courtAccount:keepAlive', error);
      return;
    }
    throw error;
  }
}

// ---------- Painel ----------

export type CourtAccountView = {
  /** "Projudi" ou "eproc". */
  system: string;
  configured: boolean;
  useAccount: boolean;
  /** CPF/CNPJ com o meio oculto ("123.•••.•••-09") ou o usuário com o meio oculto ("PR0•••49"). */
  username: string | null;
  /** `document` (CPF ou CNPJ, Projudi) ou `user` (usuário do sistema, eproc). */
  usernameKind: AccountProfile['username'];
  /** Exemplo do usuário no eproc ("PR094049"), quando observado no tribunal. */
  usernameExample: string | null;
  /**
   * Sessões do sistema ao mesmo tempo com a conta (`sessionLanes`, ou 1 depois de uma vaga derrubar a
   * outra, `singleLaneSince`): o teto das consultas simultâneas.
   */
  sessionLanes: number;
  hasPassword: boolean;
  hasTotp: boolean;
  loggedAt: string | null;
  lastUsedAt: string | null;
  lastLoginAttemptAt: string | null;
  refused: string | null;
};

function maskUsername(profile: AccountProfile, value: string): string {
  if (profile.username === 'user')
    return value.length > 5 ? `${value.slice(0, 3)}•••${value.slice(-2)}` : '•••';
  return value.length === 11
    ? `${value.slice(0, 3)}.•••.•••-${value.slice(9)}`
    : `${value.slice(0, 2)}.•••.•••/••••-${value.slice(12)}`;
}

export async function courtAccountView(court: AccountCourt): Promise<CourtAccountView> {
  const profile = ACCOUNT_PROFILES[court];
  const state = await getIntegration(profile.integration);
  const username = normalizeUsername(profile, state.config.accountUsername);
  const account = readCourtAccount(state, profile);
  const stored = account ? await readStored(profile, account.fingerprint) : null;
  const iso = (value: number | null | undefined) => (value ? new Date(value).toISOString() : null);
  return {
    system: profile.system,
    configured: account !== null,
    useAccount: state.config.useAccount === true,
    username: username ? maskUsername(profile, username) : null,
    usernameKind: profile.username,
    usernameExample: profile.usernameExample ?? null,
    sessionLanes: stored ? laneCount(profile, stored) : profile.sessionLanes,
    hasPassword: Boolean(state.secrets.accountPassword),
    hasTotp: Boolean(state.secrets.accountTotpSecret),
    loggedAt: iso(stored?.loggedAt),
    lastUsedAt: iso(stored?.lastUsedAt),
    lastLoginAttemptAt: iso(stored?.lastLoginAttemptAt),
    refused: stored?.refused ? refusalError(profile, stored.refused).message : null,
  };
}

/**
 * Conta de tribunal em API Buscas › Credenciais, sem segredo nem documento completo: a integração
 * que guarda a conta (`PUBLIC_<TRIBUNAL>`), o perfil dono (o do conector), quem a usa (`usedBy`: o
 * 1º e o 2º grau do eproc estaduais; a conta da JFPR também no 2º grau do TRF4), o usuário com o
 * meio oculto, se há a chave TOTP, o último login e a última consulta com a conta (o mais recente
 * entre as sessões guardadas dos perfis), a recusa que suspendeu o login, o último "Testar conexão"
 * do conector e a data da troca (`credentialsChangedAt`, gravada por `saveIntegration`).
 */
export type AccountCredentialView = {
  court: AccountCourt;
  integration: IntegrationKind;
  /** "Projudi" ou "eproc". */
  system: string;
  configured: boolean;
  useAccount: boolean;
  username: string | null;
  hasTotp: boolean;
  usedBy: AccountKey[];
  loggedAt: string | null;
  lastUsedAt: string | null;
  refused: string | null;
  changedAt: string | null;
  lastTest: { at: string; ok: boolean; message: string } | null;
};

/**
 * Uma conta por integração, na ordem de `ACCOUNT_PROFILES` (Projudi do TJPR, eproc do TJPR, TJSC,
 * TJRS, TJRJ e TJMS e as seções JFPR, JFSC e JFRS): os perfis de 2º grau e o do TRF4 usam a conta de outro.
 */
export const ACCOUNT_CREDENTIAL_COURTS: AccountCourt[] = Object.values(ACCOUNT_PROFILES)
  .filter(
    (profile, index, all) => all.findIndex((other) => other.integration === profile.integration) === index,
  )
  .map((profile) => profile.court as AccountCourt);

/** Visão da conta para a lista de credenciais (só leitura do banco; nenhum pedido ao tribunal). */
export async function accountCredentialView(court: AccountCourt): Promise<AccountCredentialView> {
  const profile = ACCOUNT_PROFILES[court];
  const state = await getIntegration(profile.integration);
  const username = normalizeUsername(profile, state.config.accountUsername);
  const account = readCourtAccount(state, profile);
  const profiles = profilesOfIntegration(profile.integration);
  const sessions = account
    ? await Promise.all(profiles.map((item) => readStored(item, account.fingerprint)))
    : [];
  const latest = (pick: (stored: StoredSession) => number | null) => {
    const times = sessions
      .map(pick)
      .filter((value): value is number => typeof value === 'number' && value > 0);
    return times.length ? new Date(Math.max(...times)).toISOString() : null;
  };
  const refused = sessions.find((stored) => stored.refused)?.refused ?? null;
  const changedAt = state.config.credentialsChangedAt;
  return {
    court,
    integration: profile.integration,
    system: profile.system,
    configured: account !== null,
    useAccount: state.config.useAccount === true,
    username: username ? maskUsername(profile, username) : null,
    hasTotp: Boolean(state.secrets.accountTotpSecret),
    usedBy: profiles.map((item) => item.court),
    loggedAt: latest((stored) => stored.loggedAt),
    lastUsedAt: latest((stored) => stored.lastUsedAt),
    refused: refused ? refusalError(profile, refused).message : null,
    changedAt: typeof changedAt === 'string' ? changedAt : null,
    lastTest: state.lastTestAt
      ? {
          at: state.lastTestAt.toISOString(),
          ok: state.lastTestOk === true,
          message: state.lastTestMessage ?? '',
        }
      : null,
  };
}

export { searchApiAccountUpdateSchema as courtAccountSchema } from '@orvya/shared';

/** Chave TOTP como colada: base32 (espaços e hífens ignorados) ou o link `otpauth://…?secret=` do QR code. */
function normalizeTotpSecret(value: string | undefined): string | undefined {
  let raw = value?.trim();
  if (raw && /^otpauth:\/\//i.test(raw)) {
    try {
      raw = new URL(raw).searchParams.get('secret') ?? '#';
    } catch {
      raw = '#';
    }
  }
  return raw?.replace(/[\s-]/g, '').toUpperCase();
}

/** Campos da conta: trocar algum grava a data "Trocada em" (`credentialsChangedAt`). */
const ACCOUNT_CREDENTIAL_KEYS = ['accountUsername', 'accountPassword', 'accountTotpSecret'];

/** "Salvar" da conta: senha e chave em branco mantêm as atuais. */
export async function saveCourtAccount(court: AccountCourt, body: unknown): Promise<CourtAccountView> {
  const profile = ACCOUNT_PROFILES[court];
  const input = courtAccountSchema.parse(body);
  const current = await getIntegration(profile.integration, { fresh: true });
  const before = readCourtAccount(current, profile)?.fingerprint ?? null;
  const username = normalizeUsername(
    profile,
    input.username?.trim() ? input.username : current.config.accountUsername,
  );
  if (username && !validUsername(profile, username)) {
    const message =
      profile.username === 'document'
        ? 'CPF ou CNPJ inválido.'
        : `Usuário inválido: use o login do ${profile.system}${profile.usernameExample ? `, como ${profile.usernameExample}` : ''}.`;
    throw badRequest(message, { username: message });
  }
  const totp = normalizeTotpSecret(input.totpSecret);
  if (totp) {
    try {
      decodeBase32(totp);
    } catch {
      throw badRequest('Chave TOTP inválida (base32).', { totpSecret: 'Chave TOTP inválida (base32).' });
    }
  }
  const password = input.password?.trim() ? input.password : undefined;
  if (input.useAccount && (!username || (!password && !current.secrets.accountPassword)))
    throw badRequest(`Informe o ${usernameLabel(profile)} e a senha da conta.`, {
      password: 'Informe a senha da conta.',
    });
  const saved = await saveIntegration(profile.integration, {
    config: { useAccount: input.useAccount, accountUsername: username },
    secrets: { accountPassword: password, accountTotpSecret: totp },
    credentialKeys: ACCOUNT_CREDENTIAL_KEYS,
  });
  const after = readCourtAccount(saved, profile)?.fingerprint ?? null;
  await resetCourtSession(court, { keepSession: after !== null && after === before });
  return courtAccountView(court);
}

/** "Remover conta": apaga usuário, senha, chave e a sessão guardada; volta à consulta pública. */
export async function deleteCourtAccount(court: AccountCourt): Promise<CourtAccountView> {
  const profile = ACCOUNT_PROFILES[court];
  await saveIntegration(profile.integration, {
    config: { useAccount: false, accountUsername: '' },
    removeSecrets: ['accountPassword', 'accountTotpSecret'],
    credentialKeys: ACCOUNT_CREDENTIAL_KEYS,
  });
  await db.globalSetting.deleteMany({
    where: { key: { in: profilesOfIntegration(profile.integration).map((item) => item.settingKey) } },
  });
  return courtAccountView(court);
}

/** Etapa "Login" do "Testar conexão" (sondagem explícita: retira a suspensão se entrar). */
export async function testCourtLogin(court: AccountKey): Promise<{ ok: boolean; message: string }> {
  const profile = ACCOUNT_PROFILES[court];
  try {
    await withCourtAccount(
      court,
      async (session) => {
        const page = await session.get(profile.checkUrl);
        if (!profile.loggedIn(page.text)) throw new PublicCourtError('LOGIN_REQUIRED');
      },
      { diagnostic: true },
    );
    return { ok: true, message: 'Login com a conta funcionando.' };
  } catch (error) {
    if (error instanceof PublicCourtError) return { ok: false, message: error.message };
    if (error instanceof AppError) return { ok: false, message: error.message };
    logServerFailure('publicCourts/courtAccount:test', error);
    return { ok: false, message: PUBLIC_ERROR_MESSAGES.INTERNAL };
  }
}
