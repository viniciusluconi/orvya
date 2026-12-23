import type { PublicCourt } from '@prisma/client';
import { formatCnjNumber } from '../../lib/cnj';
import { CaptchaError, type CaptchaSolution, type CaptchaSolver } from './captcha';
import type { PublicCourtConfig } from './config';
import { isLaborCourt, PUBLIC_COURT_DEFS, type PublicCourtDef } from './courts';
import {
  classifyEprocResult,
  classifyEsajResult,
  classifyProjudiResult,
  eprocAdditionalClaim,
  eprocAdditionalInfoRequest,
  eprocCompleteness,
  eprocMoreEventsLink,
  eprocSaysNotFound,
  keyEsajMovements,
  parseEprocDetail,
  parseEprocEvents,
  parseEprocForm,
  parseEsajDetail,
  parseEsajMovements,
  parseCaptcha,
  formFields,
  parseProjudiAccountDetail,
  parseProjudiAccountForm,
  parseProjudiDetail,
  parseProjudiForm,
  projudiLoggedIn,
  projudiPageFailed,
  type CaptchaChallenge,
  type EsajMovementPage,
  type ProjudiResult,
} from './parsers';
import { CourtSession, type FetchLike, type PageResponse } from './session';
import {
  PUBLIC_SEALED_MESSAGE,
  PublicCourtError,
  unreadableReason,
  type CaptchaTrace,
  type PublicMovement,
  type PublicProcess,
} from './types';
import { runPje, runPjeSeam } from './pje';
import { PROJUDI_ACCOUNT_SEARCH_URL, withProjudiAccount } from './projudiAccount';
import { accountKeyFor, eprocLoggedIn, isAccountCourt, withCourtAccount } from './courtAccount';
import { runRegionalPortal } from './regional';
import { runTjmt } from './tjmt';
import { runPjeJt } from './pjeJt';
import { runPjeJtAccount } from './pjeJtAccount';
import { runTjdft } from './tjdft';
import { runTjpa } from './tjpa';
import { runStj } from './stj';
import { attribute, decodeEntities, elementById, htmlText } from './html';

/**
 * Fluxos de consulta de cada sistema, como o navegador faz, numa sessão nova por consulta:
 *
 * eproc: GET da página de consulta → CAPTCHA pedido (imagem, Turnstile ou reCAPTCHA) resolvido
 * pelo solver, se houver → POST do formulário com o número → detalhe (redirecionamento para
 * `processo_seleciona_publica`), "Nenhum registro" ou a lista (abre o item do número). Código
 * recusado pelo tribunal: o provedor é avisado e a consulta termina como falha de CAPTCHA, sem
 * outro desafio (`EPROC_CAPTCHA_ATTEMPTS` = 1: no máximo uma resolução paga por coleta).
 *
 * TRF4 (JFPR, JFSC e JFRS; o eproc das seções não tem consulta pública): GET da Consulta Processual
 * Unificada → GET `consulta_processual_valida_pesquisa` pelo número e a seção (`selOrigem`) → o
 * formulário `frmValidaPesquisa` com Cloudflare Turnstile, resolvido pelo solver → POST com o token
 * → capa do eproc (lida como a do eproc), link `processo_seleciona_publica` do eproc da seção (aberto
 * numa sessão desse host), "não encontrado" ou o formulário de novo (token recusado).
 *
 * Projudi (TJPR): GET da consulta pública (`consultaPublica.do?actionType=iniciar`) → token do
 * reCAPTCHA Enterprise v3 pelo solver → POST do formulário pelo número único no destino que o
 * `onSubmit` da página define (`consultaPublica.do?_tj=…`) → lista (abre o item do número),
 * detalhe, "Nenhum registro encontrado" ou a recusa em `#errorMessages` ("Verificação do Captcha
 * inválida").
 *
 * PJe-JT (TRT1 a TRT24, `pjeJt.ts`): API JSON da consulta pública; dados básicos sem CAPTCHA
 * (inexistente e sigiloso terminam sem custo) → desafio de imagem pelo solver → detalhe com a
 * resposta; um novo desafio é a resposta recusada (uma resolução paga por coleta).
 *
 * e-SAJ (1º grau `cpopg` e 2º grau `cposg`, com os nomes de campo de cada um): GET `search.do` pelo número unificado → detalhe (ou a lista, que abre o item) → os
 * andamentos por `carregarMovimentacoesAjax.do`, página a página, até o fim, até o teto do
 * conector (a coleta seguinte continua dali, `resume`) ou até achar um andamento já gravado
 * (`knownKeys`, monitoramento). Busca que volta ao
 * formulário com `uuidCaptcha` (TJMS, 15/10/2026): o identificador de `captchaControleAcesso.do` e
 * o token do reCAPTCHA v3 da página (ação `consulta`) pelo solver, e a mesma busca com os dois;
 * o formulário de novo é o token recusado (uma resolução por coleta).
 */

export type ConnectorDeps = {
  court: PublicCourt;
  definition?: PublicCourtDef;
  config: PublicCourtConfig;
  /** `null`: resolução automática desligada (o CAPTCHA pedido encerra a consulta). */
  solver: CaptchaSolver | null;
  /** Chaves de andamentos já gravados (para a leitura das páginas do e-SAJ mais cedo). */
  knownKeys?: ReadonlySet<string>;
  /** Coleta anterior que parou no meio do histórico (e-SAJ): os andamentos já lidos e a página seguinte. */
  resume?: { cursor: string; movements: PublicMovement[] };
  signal?: AbortSignal;
  fetch?: FetchLike;
  /** Desfecho do CAPTCHA, preenchido pelo conector (vai para o registro). */
  trace: { captcha: CaptchaTrace; httpRequests?: number };
};

const CAPTCHA_FIELDS: Record<CaptchaChallenge['kind'], string> = {
  TENCENT: 'tencentCaptchaTicket',
  IMAGE: 'txtInfraCaptcha',
  TURNSTILE: 'cf-turnstile-response',
  RECAPTCHA_V2: 'g-recaptcha-response',
  RECAPTCHA_V3: 'g-recaptcha-response',
};

export async function solveChallenge(
  deps: ConnectorDeps,
  challenge: CaptchaChallenge,
  pageUrl: string,
): Promise<CaptchaSolution> {
  if (!deps.solver) {
    deps.trace.captcha = 'SKIPPED';
    throw new PublicCourtError('CAPTCHA_REQUIRED');
  }
  try {
    return await deps.solver.solve(challenge, {
      court: deps.court,
      pageUrl,
      system: (deps.definition ?? PUBLIC_COURT_DEFS[deps.court]).system,
    });
  } catch (error) {
    if (deps.signal?.aborted) throw error;
    if (error instanceof CaptchaError && error.code === 'DISABLED') {
      // Recusa das salvaguardas (finalidade, orçamento, pausa, aprovação): o motivo vai para o
      // registro, em vez de "a resolução automática está desligada" com o CAPTCHA automático ligado.
      deps.trace.captcha = 'SKIPPED';
      throw new PublicCourtError(
        'CAPTCHA_REQUIRED',
        `O tribunal pediu CAPTCHA, que não foi resolvido: ${error.message}`,
      );
    }
    // Falha do provedor (rede, saldo, fila, desafio insolúvel) ou o limite de resoluções da coleta:
    // o tribunal não chegou a responder. `CAPTCHA_REQUIRED` não conta no circuito do tribunal
    // (`CIRCUIT_FAILURES`); `CAPTCHA_FAILED` fica para o token que o próprio tribunal recusou.
    deps.trace.captcha = 'FAILED';
    throw new PublicCourtError(
      'CAPTCHA_REQUIRED',
      `O tribunal pediu CAPTCHA, que não foi resolvido: ${
        error instanceof Error && error.message ? error.message : 'falha na resolução automática.'
      }`,
    );
  }
}

// ---------- eproc ----------

const EPROC_CAPTCHA_ATTEMPTS = 1;

/** Página da consulta do eproc: a do perfil (TJTO tem rota própria) ou a padrão. */
export function eprocFormUrl(def: PublicCourtDef): string {
  return def.portalUrl.includes('externo_controlador.php')
    ? def.portalUrl
    : `${def.baseUrl}/externo_controlador.php?acao=processo_consulta_publica`;
}

/**
 * A consulta pede login: o formulário `login_consulta_publica` ou o redirecionamento à
 * `…/paginaLogin` (TJTO, com o gov.br, observado em 13/10/2026; desde 19/10/2026 a ação é
 * `tjto@md_tjto_logar_com_govbr/paginaLogin`, e as ações padrão do eproc vão ao `SSO/login`).
 */
export function eprocLoginRequired(page: PageResponse): boolean {
  return (
    /id\s*=\s*["']login_consulta_publica["']/i.test(page.text) ||
    /[?&]acao=[^&]*paginaLogin\b/i.test(page.url)
  );
}

/** Formulário da sessão do eproc com o campo do número do processo (pesquisa rápida ou consulta). */
function eprocNumberForm(
  page: PageResponse,
): { action: string; fields: [string, string][]; number: string } | null {
  for (const match of page.text.matchAll(/<form\b[^>]*>([\s\S]*?)<\/form>/gi)) {
    const fields = formFields(match[1]);
    const number = fields.find(([name]) => /num(?:ero)?_?processo|NumProcesso/i.test(name))?.[0];
    if (number) return { action: attribute(match[0], 'action') ?? page.url, fields, number };
  }
  return null;
}

/**
 * eproc com a conta da plataforma (TJPR, TJSC, TJRS, TJRJ, TJMS, JFPR, JFSC e JFRS; `courtAccount.ts`): a página inicial da
 * sessão traz a pesquisa pelo número (ou o menu leva à consulta processual, `acao=processo_consultar`
 * com a assinatura `hash`); o resultado é a capa do processo (`acao=processo_selecionar`), lida
 * como a da consulta pública, ou a lista que abre o item do número. Sem CAPTCHA. Página sem a
 * sessão é `LOGIN_REQUIRED` (a conta entra de novo uma vez).
 */
async function eprocAccountSearch(
  session: CourtSession,
  digits: string,
  deps: ConnectorDeps,
): Promise<PublicProcess> {
  const def = deps.definition ?? PUBLIC_COURT_DEFS[deps.court];
  const detail = await eprocAccountDetailPage(session, digits, def);
  const found = await eprocProcess(session, detail, digits, deps);
  if (found.claimAmount === null) found.claimAmount = await eprocAccountClaim(session, detail);
  return found;
}

/** Recusas que valem para a consulta inteira: a falha numa página seguinte não as esconde. */
const WHOLE_QUERY_CODES: ReadonlySet<PublicCourtError['code']> = new Set(['LOGIN_REQUIRED', 'RATE_LIMITED', 'BLOCKED']);

/** Falhas de uma página que a próxima coleta costuma resolver (`PublicProcess.movementsRetry`). */
const PASSING_CODES: ReadonlySet<PublicCourtError['code']> = new Set(['UNAVAILABLE', 'TIMEOUT']);

/** Demais páginas de eventos do eproc, uma a uma, pelo link de cada página; repetida ou fora do ar (`onFailure`), termina. */
export async function* eprocEventPages(
  session: CourtSession,
  first: PageResponse,
  limit: number,
  onFailure?: (error: PublicCourtError) => void,
): AsyncGenerator<PageResponse> {
  const seen = new Set<string>();
  let page = first;
  for (let index = 0; index < limit; index++) {
    const link = eprocMoreEventsLink(page.text);
    const url = link && new URL(link, page.url);
    if (!url || seen.has(url.href)) return;
    seen.add(url.href);
    try {
      page = await session.get(url, { Referer: page.url });
    } catch (error) {
      if (!(error instanceof PublicCourtError) || WHOLE_QUERY_CODES.has(error.code)) throw error;
      onFailure?.(error);
      return;
    }
    yield page;
  }
}

/** Capa do eproc com o histórico até o evento 1 ou até um evento já gravado (`knownKeys`). */
async function eprocProcess(
  session: CourtSession,
  detail: PageResponse,
  digits: string,
  deps: ConnectorDeps,
): Promise<PublicProcess> {
  const process = parseEprocDetail(detail.text, deps.court, digits);
  const reachedEnd = (movement: PublicMovement) =>
    (movement.sequence ?? 1) <= 1 || Boolean(deps.knownKeys?.has(movement.key));
  if (reachedEnd(process.movements.at(-1)!) && process.movementsComplete) return process;
  let unreadable = parseEprocEvents(detail.text, deps.court).partialReason;
  let movementsRetry = false;
  const onFailure = (error: PublicCourtError) => void (movementsRetry = PASSING_CODES.has(error.code));
  if (!reachedEnd(process.movements.at(-1)!))
    for await (const page of eprocEventPages(session, detail, deps.config.maxMovementPages, onFailure)) {
      const known = new Set(process.movements.map((movement) => movement.key));
      let more: ReturnType<typeof parseEprocEvents>;
      try {
        more = parseEprocEvents(page.text, deps.court);
      } catch (error) {
        if (!(error instanceof PublicCourtError)) throw error;
        break;
      }
      const older = more.movements.filter((movement) => !known.has(movement.key));
      if (!older.length) break;
      unreadable ??= more.partialReason;
      process.movements = [...process.movements, ...older].sort((a, b) => (b.sequence ?? 0) - (a.sequence ?? 0));
      if (reachedEnd(process.movements.at(-1)!)) break;
    }
  return reachedEnd(process.movements.at(-1)!)
    ? { ...process, movementsComplete: !unreadable, partialReason: unreadable }
    : { ...process, ...eprocCompleteness(process.movements, unreadable), movementsRetry };
}

/**
 * Valor da causa do eproc com a conta: fica nas "Informações Adicionais", que a capa carrega num POST
 * à parte. Sem o bloco ou com falha nele, a coleta segue sem o valor (nunca falha por isso).
 */
async function eprocAccountClaim(session: CourtSession, detail: PageResponse): Promise<number | null> {
  const request = eprocAdditionalInfoRequest(detail.text);
  if (!request) return null;
  try {
    const info = await session.post(new URL(request.url, detail.url), request.fields, {
      Referer: detail.url,
      'X-Requested-With': 'XMLHttpRequest',
    });
    return eprocAdditionalClaim(info.text);
  } catch (error) {
    // Cancelamento da coleta sobe como veio; recusa ou página fora do ar no bloco fica sem o valor.
    if (!(error instanceof PublicCourtError)) throw error;
    return null;
  }
}

/**
 * Capa do processo no eproc com conta (consulta pelo número na sessão autenticada). Usada pela coleta e
 * pela abertura dos documentos dos eventos (`courtDocuments.ts`), que lê os links desta mesma página.
 */
export async function eprocAccountDetailPage(
  session: CourtSession,
  digits: string,
  def: PublicCourtDef,
): Promise<PageResponse> {
  const signedIn = (page: PageResponse) => {
    if (!eprocLoggedIn(page.text)) throw new PublicCourtError('LOGIN_REQUIRED');
    return page;
  };
  const home = signedIn(await session.get(`${def.accountBaseUrl ?? def.baseUrl}/`));
  let form = eprocNumberForm(home);
  if (!form) {
    const menu = home.text.match(/["']([^"']*controlador\.php\?acao=processo_consultar[^"']*)["']/i)?.[1];
    if (!menu)
      throw new PublicCourtError(
        'INVALID_RESPONSE',
        'A página inicial do eproc mudou: sem a consulta pelo número.',
      );
    const page = signedIn(await session.get(new URL(decodeEntities(menu), home.url), { Referer: home.url }));
    form = eprocNumberForm(page);
    if (!form)
      throw new PublicCourtError('INVALID_RESPONSE', 'A consulta processual do eproc mudou de formato.');
  }
  const fields = form.fields.filter(([name]) => name !== form.number);
  fields.push([form.number, formatCnjNumber(digits)]);
  const result = signedIn(
    await session.post(new URL(decodeEntities(form.action), home.url), fields, { Referer: home.url }),
  );
  const isDetail = (page: PageResponse) =>
    /Capa do Processo|fldCapa/i.test(page.text) && htmlText(page.text).includes(formatCnjNumber(digits));
  if (isDetail(result)) return result;
  const outcome = classifyEprocResult(result.text, digits);
  if (outcome.kind === 'NOT_FOUND') throw new PublicCourtError('NOT_FOUND');
  if (outcome.kind === 'REFUSED')
    throw new PublicCourtError('INVALID_RESPONSE', `O tribunal recusou a consulta: ${outcome.message}`);
  const link = [...result.text.matchAll(/href\s*=\s*["']([^"']*acao=processo_selecionar[^"']*)["']/gi)]
    .map((match) => decodeEntities(match[1]))
    .find((href) => href.includes(digits));
  if (!link)
    throw eprocSaysNotFound(result.text)
      ? new PublicCourtError('NOT_FOUND')
      : new PublicCourtError('INVALID_RESPONSE', 'O eproc devolveu uma página não reconhecida na busca pelo número.');
  const detail = signedIn(await session.get(new URL(link, result.url), { Referer: result.url }));
  if (!isDetail(detail)) throw new PublicCourtError('INVALID_RESPONSE');
  return detail;
}

export async function runEproc(digits: string, deps: ConnectorDeps): Promise<PublicProcess> {
  const def = deps.definition ?? PUBLIC_COURT_DEFS[deps.court];
  // TJPR, TJSC, TJRS, TJRJ, TJMS, seções do TRF4 e o TRF4 com a conta da plataforma: a consulta dentro da
  // sessão autenticada do eproc, no 2º grau pelo perfil da conta do 2º grau (`accountKeyFor`, a mesma
  // conta). No TJRJ, o perfil do PJe (números 08/09) segue pela consulta pública.
  if (
    deps.config.useAccount &&
    isAccountCourt(deps.court) &&
    deps.court !== 'TJPR_PROJUDI' &&
    def.system === 'EPROC' &&
    (def.accountBaseUrl || def.grade !== 'G2')
  )
    return withCourtAccount(
      accountKeyFor(deps.court, def.grade),
      (session) => eprocAccountSearch(session, digits, deps),
      { signal: deps.signal, fetch: deps.fetch },
    );
  if (def.trf4Section) return runTrf4Public(digits, deps, def);
  const formUrl = eprocFormUrl(def);
  for (let attempt = 1; ; attempt++) {
    const session = new CourtSession(def.baseUrl, { signal: deps.signal, fetch: deps.fetch });
    const page = await session.get(formUrl);
    if (eprocLoginRequired(page)) throw new PublicCourtError('AUTH_REQUIRED');
    const form = parseEprocForm(page.text);
    let solution: CaptchaSolution | null = null;
    if (form.captcha) solution = await solveChallenge(deps, form.captcha, page.url);
    const fields = form.fields
      .filter(
        ([name]) =>
          name !== form.numberField && !(form.captcha && name === CAPTCHA_FIELDS[form.captcha.kind]),
      )
      .map(([name, value]): [string, string] => [name, name === 'hdnInfraCaptcha' && solution ? '1' : value]);
    fields.push([form.numberField, formatCnjNumber(digits)]);
    if (/name\s*=\s*["']sbmNovo["']/i.test(page.text)) fields.push(['sbmNovo', 'Consultar']);
    if (form.captcha && solution) {
      fields.push([CAPTCHA_FIELDS[form.captcha.kind], solution.value]);
      // O token do Turnstile vale para o agente que o gerou.
      if (solution.userAgent) session.userAgent = solution.userAgent;
    }
    const result = await session.post(new URL(form.action || formUrl, page.url), fields, {
      Referer: page.url,
    });
    const outcome = await eprocOutcome(session, result, digits, deps);
    if (outcome.kind === 'CAPTCHA_REJECTED') {
      if (solution) await deps.solver?.rejected(solution).catch(() => undefined);
      deps.trace.captcha = 'FAILED';
      if (attempt < EPROC_CAPTCHA_ATTEMPTS) continue;
      throw new PublicCourtError('CAPTCHA_FAILED', 'O tribunal recusou o código do CAPTCHA.');
    }
    if (solution) {
      deps.trace.captcha = 'SOLVED';
      void deps.solver?.accepted(solution).catch(() => undefined);
    }
    if (outcome.kind === 'NOT_FOUND') throw new PublicCourtError('NOT_FOUND');
    return outcome.process;
  }
}

async function eprocOutcome(
  session: CourtSession,
  page: PageResponse,
  digits: string,
  deps: ConnectorDeps,
): Promise<
  { kind: 'CAPTCHA_REJECTED' } | { kind: 'NOT_FOUND' } | { kind: 'DETAIL'; process: PublicProcess }
> {
  const result = classifyEprocResult(page.text, digits);
  switch (result.kind) {
    case 'DETAIL':
      return { kind: 'DETAIL', process: await eprocProcess(session, page, digits, deps) };
    case 'NOT_FOUND':
      return { kind: 'NOT_FOUND' };
    case 'CAPTCHA_REJECTED':
      return { kind: 'CAPTCHA_REJECTED' };
    case 'REFUSED':
      throw new PublicCourtError('INVALID_RESPONSE', 'O tribunal recusou os dados da consulta.');
    case 'LIST': {
      if (!result.links.length) throw new PublicCourtError('INVALID_RESPONSE');
      const detail = await session.get(new URL(result.links[0], page.url), { Referer: page.url });
      if (classifyEprocResult(detail.text, digits).kind !== 'DETAIL')
        throw new PublicCourtError('INVALID_RESPONSE');
      return { kind: 'DETAIL', process: await eprocProcess(session, detail, digits, deps) };
    }
  }
}

// ---------- TRF4 (Consulta Processual Unificada) ----------

/** Busca pelo número na Consulta Processual Unificada do TRF4, na seção do perfil. */
export function trf4SearchUrl(def: PublicCourtDef, digits: string): URL {
  const url = new URL(`${def.baseUrl}/controlador.php`);
  url.searchParams.set('acao', 'consulta_processual_valida_pesquisa');
  url.searchParams.set('txtOrigemPesquisa', '1');
  url.searchParams.set('seq', '');
  url.searchParams.set('selForma', 'NU');
  url.searchParams.set('txtValor', formatCnjNumber(digits));
  url.searchParams.set('txtChave', '');
  url.searchParams.set('selOrigem', def.trf4Section ?? '');
  url.searchParams.set('txtDataFase', '01/01/1970');
  return url;
}

/** Formulário de confirmação (`frmValidaPesquisa`) com o desafio: campos e destino. */
function trf4ChallengeForm(page: PageResponse): { action: string; fields: [string, string][] } | null {
  const form = page.text.match(/<form\b[^>]*id\s*=\s*["']frmValidaPesquisa["'][^>]*>[\s\S]*?<\/form>/i)?.[0];
  if (!form) return null;
  return { action: decodeEntities(attribute(form, 'action') ?? page.url), fields: formFields(form) };
}

async function runTrf4Public(
  digits: string,
  deps: ConnectorDeps,
  def: PublicCourtDef,
): Promise<PublicProcess> {
  const session = new CourtSession(def.baseUrl, { signal: deps.signal, fetch: deps.fetch });
  const portal = await session.get(def.portalUrl);
  let page = await session.get(trf4SearchUrl(def, digits), { Referer: portal.url });
  const form = trf4ChallengeForm(page);
  const challenge = form ? parseCaptcha(page.text) : null;
  if (form && challenge) {
    const solution = await solveChallenge(deps, challenge, page.url);
    if (solution.userAgent) session.userAgent = solution.userAgent;
    const field = CAPTCHA_FIELDS[challenge.kind];
    const fields = form.fields
      .filter(([name]) => name !== field)
      .map(([name, value]): [string, string] => [name, name === 'hdnInfraCaptcha' ? '1' : value]);
    fields.push([field, solution.value], ['sbmContinuar', ' Continuar ']);
    page = await session.post(new URL(form.action, page.url), fields, { Referer: page.url });
    if (trf4ChallengeForm(page)) {
      await deps.solver?.rejected(solution).catch(() => undefined);
      deps.trace.captcha = 'FAILED';
      throw new PublicCourtError('CAPTCHA_FAILED', 'O tribunal recusou o token do CAPTCHA.');
    }
    deps.trace.captcha = 'SOLVED';
    void deps.solver?.accepted(solution).catch(() => undefined);
  } else if (form) {
    throw new PublicCourtError(
      'INVALID_RESPONSE',
      'A consulta do TRF4 pediu uma verificação não reconhecida.',
    );
  }
  return trf4Outcome(session, page, digits, deps, def);
}

/**
 * Resultado da Consulta Processual Unificada: a capa do eproc, o link público do eproc da seção
 * (aberto numa sessão desse host) ou "não encontrado". O resto é página não reconhecida: a consulta
 * passa ao JUS.BR em vez de gravar dados incertos.
 */
async function trf4Outcome(
  session: CourtSession,
  page: PageResponse,
  digits: string,
  deps: ConnectorDeps,
  def: PublicCourtDef,
): Promise<PublicProcess> {
  const result = classifyEprocResult(page.text, digits);
  if (result.kind === 'DETAIL') return eprocProcess(session, page, digits, deps);
  if (result.kind === 'NOT_FOUND') throw new PublicCourtError('NOT_FOUND');
  if (result.kind === 'CAPTCHA_REJECTED')
    throw new PublicCourtError('CAPTCHA_FAILED', 'O tribunal recusou o token do CAPTCHA.');
  if (result.kind === 'REFUSED')
    throw new PublicCourtError('INVALID_RESPONSE', `O tribunal recusou a consulta: ${result.message}`);
  if (result.kind === 'LIST' && result.links.length) {
    const link = new URL(result.links[0], page.url);
    const eproc = def.accountBaseUrl ? new URL(def.accountBaseUrl).origin : null;
    if (link.origin !== new URL(def.baseUrl).origin && link.origin !== eproc)
      throw new PublicCourtError('INVALID_RESPONSE', 'A consulta do TRF4 levou a outro endereço.');
    const detailSession = new CourtSession(link.origin, { signal: deps.signal, fetch: deps.fetch });
    const detail = await detailSession.get(link, { Referer: page.url });
    if (classifyEprocResult(detail.text, digits).kind !== 'DETAIL')
      throw new PublicCourtError('INVALID_RESPONSE');
    return eprocProcess(detailSession, detail, digits, deps);
  }
  if (eprocSaysNotFound(page.text)) throw new PublicCourtError('NOT_FOUND');
  throw new PublicCourtError('INVALID_RESPONSE', 'A consulta do TRF4 devolveu uma página não reconhecida.');
}

// ---------- e-SAJ ----------

function esajSearchUrl(baseUrl: string, digits: string): URL {
  const number = formatCnjNumber(digits);
  const url = new URL(`${baseUrl}/search.do`);
  url.searchParams.append('conversationId', '');
  if (/\/cposg/i.test(baseUrl)) {
    // 2º grau (`cposg`, `cposg5`, `cposgcr`): o formulário usa `dePesquisaNuUnificado`.
    url.searchParams.append('paginaConsulta', '0');
    url.searchParams.append('cbPesquisa', 'NUMPROC');
    url.searchParams.append('numeroDigitoAnoUnificado', number.slice(0, 15));
    url.searchParams.append('foroNumeroUnificado', number.slice(-4));
    url.searchParams.append('dePesquisaNuUnificado', number);
    url.searchParams.append('dePesquisaNuUnificado', 'UNIFICADO');
    url.searchParams.append('dePesquisa', '');
    url.searchParams.append('tipoNuProcesso', 'UNIFICADO');
    return url;
  }
  url.searchParams.append('cbPesquisa', 'NUMPROC');
  url.searchParams.append('numeroDigitoAnoUnificado', number.slice(0, 15));
  url.searchParams.append('foroNumeroUnificado', number.slice(-4));
  url.searchParams.append('dadosConsulta.valorConsultaNuUnificado', number);
  url.searchParams.append('dadosConsulta.valorConsultaNuUnificado', 'UNIFICADO');
  url.searchParams.append('dadosConsulta.valorConsulta', '');
  url.searchParams.append('dadosConsulta.tipoNuProcesso', 'UNIFICADO');
  return url;
}

/** `{"uuidCaptcha": "…"}` de `captchaControleAcesso.do` (algumas versões devolvem o JSON como texto). */
function esajCaptchaUuid(text: string): string | null {
  try {
    let value: unknown = JSON.parse(text);
    if (typeof value === 'string') value = JSON.parse(value);
    const uuid = (value as { uuidCaptcha?: unknown } | null)?.uuidCaptcha;
    return typeof uuid === 'string' && uuid ? uuid : null;
  } catch {
    return null;
  }
}

export async function runEsaj(digits: string, deps: ConnectorDeps): Promise<PublicProcess> {
  const def = deps.definition ?? PUBLIC_COURT_DEFS[deps.court];
  const session = new CourtSession(def.baseUrl, { signal: deps.signal, fetch: deps.fetch });
  let page = await session.get(esajSearchUrl(def.baseUrl, digits));
  let result = classifyEsajResult(page.text, digits);
  if (
    result.kind === 'CAPTCHA' &&
    result.challenge?.kind === 'RECAPTCHA_V3' &&
    /name\s*=\s*["']uuidCaptcha["']/i.test(page.text)
  ) {
    const challenge = result.challenge;
    const control = await session.post(`${def.baseUrl}/captchaControleAcesso.do`, [['uuidCaptcha', '']], {
      Referer: page.url,
      'X-Requested-With': 'XMLHttpRequest',
      Accept: 'application/json, text/javascript, */*; q=0.01',
    });
    const uuid = esajCaptchaUuid(control.text);
    if (!uuid)
      throw new PublicCourtError('INVALID_RESPONSE', 'O e-SAJ não devolveu o identificador do CAPTCHA.');
    const solution = await solveChallenge(deps, challenge, page.url);
    if (solution.userAgent) session.userAgent = solution.userAgent;
    const url = esajSearchUrl(def.baseUrl, digits);
    url.searchParams.append('uuidCaptcha', uuid);
    url.searchParams.append('recaptcha_response_token', solution.value);
    page = await session.get(url, { Referer: page.url });
    result = classifyEsajResult(page.text, digits);
    if (result.kind === 'CAPTCHA') {
      await deps.solver?.rejected(solution).catch(() => undefined);
      deps.trace.captcha = 'FAILED';
      throw new PublicCourtError('CAPTCHA_FAILED', 'O tribunal recusou o token do CAPTCHA.');
    }
    deps.trace.captcha = 'SOLVED';
    void deps.solver?.accepted(solution).catch(() => undefined);
  }
  if (result.kind === 'LIST') {
    page = await session.get(new URL(result.links[0], page.url), { Referer: page.url });
    result = classifyEsajResult(page.text, digits);
  }
  if (result.kind === 'NOT_FOUND') throw new PublicCourtError('NOT_FOUND');
  if (result.kind === 'CAPTCHA') {
    // CAPTCHA fora do fluxo do `uuidCaptcha` (acima): a consulta fica para o JUS.BR.
    deps.trace.captcha = 'SKIPPED';
    throw new PublicCourtError('CAPTCHA_REQUIRED', 'O e-SAJ passou a pedir CAPTCHA nesta consulta.');
  }
  if (result.kind !== 'DETAIL') throw new PublicCourtError('INVALID_RESPONSE');
  const detail = parseEsajDetail(page.text, digits, deps.court);
  // Versões do e-SAJ como TJAL já incluem o histórico inteiro no detalhe. Não repetir a coleta
  // pelo endpoint AJAX (que nessas instalações nem aceita a chamada sem seus parâmetros locais).
  const inline = elementById(page.text, 'tabelaTodasMovimentacoes');
  if (
    inline &&
    /containerMovimentacao/.test(inline) &&
    !/cursorMovimentacoesPaginado|trCursorMovimentacoes/.test(page.text)
  ) {
    const movements = parseEsajMovements(inline);
    const partialReason = unreadableReason(movements.movements.length, movements.unreadable);
    return {
      ...detail,
      movements: keyEsajMovements(movements.movements, deps.court),
      movementsComplete: movements.cursor === null && !partialReason,
      partialReason,
    };
  }
  if (!result.processCode) throw new PublicCourtError('INVALID_RESPONSE');
  const ajax = { Referer: page.url, 'X-Requested-With': 'XMLHttpRequest', Accept: 'text/html, */*; q=0.01' };
  let collected: EsajMovementPage['movements'] = [];
  let unreadable = 0;
  let cursor: string | null = null;
  let reachedKnown = false;
  let resume = deps.resume;
  /** Por que a leitura parou antes do fim. */
  let stopped: string | null = null;
  const seenCursors = new Set<string>();
  for (let index = 0; index < deps.config.maxMovementPages; index++) {
    const url = new URL(`${def.baseUrl}/carregarMovimentacoesAjax.do`);
    url.searchParams.set(result.codeParam ?? 'processo.codigo', result.processCode);
    if (cursor) url.searchParams.set('cursor', cursor);
    let movementPage: EsajMovementPage;
    try {
      movementPage = parseEsajMovements((await session.get(url, ajax)).text);
    } catch (error) {
      // Falha no meio: o que já foi lido vale, e a próxima coleta continua desta página.
      if (!index || !(error instanceof PublicCourtError) || WHOLE_QUERY_CODES.has(error.code)) throw error;
      stopped = `uma página dos andamentos não abriu, ${collected.length} andamentos lidos`;
      // Página fora do formato, ou o cursor guardado que o tribunal não aceita mais: a próxima coleta recomeça.
      if (error.code === 'INVALID_RESPONSE' || cursor === deps.resume?.cursor) cursor = null;
      break;
    }
    collected.push(...movementPage.movements);
    unreadable += movementPage.unreadable;
    cursor = movementPage.cursor;
    if (movementPage.brokenCursor) stopped = 'a página seguinte dos andamentos não foi reconhecida';
    if (cursor && seenCursors.has(cursor)) {
      stopped = 'o tribunal repetiu a página de andamentos';
      cursor = null;
    }
    if (cursor) seenCursors.add(cursor);
    if (cursor && movementPage.movements.length + movementPage.unreadable === 0) {
      stopped = 'o tribunal devolveu uma página de andamentos vazia';
      cursor = null;
    }
    if (!cursor) break;
    // Os andamentos novos terminam onde começam os da coleta anterior: dali, a leitura salta para onde ela parou.
    const fresh = resume ? esajFreshCount(collected, resume.movements) : null;
    if (resume && fresh !== null) {
      collected = [
        ...collected.slice(0, fresh),
        ...resume.movements.map(({ at, description, detail, sequence }) => ({ at, description, detail, sequence })),
      ];
      cursor = resume.cursor;
      seenCursors.add(cursor);
      resume = undefined;
      continue;
    }
    const known = deps.knownKeys?.size
      ? keyEsajMovements(collected, deps.court).find((movement) => deps.knownKeys?.has(movement.key))
      : null;
    if (known && collected.at(-1)!.at < known.at) {
      reachedKnown = true;
      break;
    }
  }
  if (cursor && !reachedKnown) stopped ??= `histórico longo, ${collected.length} andamentos lidos`;
  const partialReason = unreadableReason(collected.length, unreadable) ?? stopped;
  // Completo: todas as páginas lidas ou a leitura chegou a um andamento já gravado.
  return {
    ...detail,
    movements: keyEsajMovements(collected, deps.court),
    movementsComplete: !partialReason,
    partialReason,
    movementsCursor: stopped ? cursor : null,
    movementsRetry: stopped !== null && !cursor,
  };
}

/**
 * Quantos andamentos lidos agora são mais novos que os da coleta anterior (`null`: as duas ainda não se encontraram). O
 * trecho comum precisa chegar a um dia anterior ao do mais recente já lido: no mesmo dia, um andamento novo pode ser
 * igual a ele, e a emenda o perderia.
 */
function esajFreshCount(
  now: EsajMovementPage['movements'],
  before: Pick<PublicMovement, 'at' | 'description' | 'detail'>[],
): number | null {
  for (let fresh = 0; fresh < now.length; fresh++) {
    const overlap = now.slice(fresh);
    if (
      overlap.length <= before.length &&
      overlap.at(-1)!.at.slice(0, 10) < before[0].at.slice(0, 10) &&
      overlap.every(
        (item, index) =>
          item.at === before[index].at &&
          item.description === before[index].description &&
          item.detail === before[index].detail,
      )
    )
      return fresh;
  }
  return null;
}

// ---------- Projudi ----------

const PROJUDI_ATTEMPTS = 1;
/** Campos da busca pelo número único que o conector preenche (os demais seguem como na página). */
const PROJUDI_OWN_FIELDS = new Set([
  'numeroProcesso',
  'opcaoConsultaPublica',
  'flagNumeroUnico',
  'g-recaptcha-response',
]);

export async function runProjudi(digits: string, deps: ConnectorDeps): Promise<PublicProcess> {
  const def = deps.definition ?? PUBLIC_COURT_DEFS[deps.court];
  // TJPR com a conta da plataforma: a busca de processos do advogado, na sessão autenticada; o recurso
  // com número próprio (2º grau e turmas recursais) vem da "Buscar Recursos" (`projudiAppealSearch`).
  if (deps.court === 'TJPR_PROJUDI' && deps.config.useAccount)
    return withProjudiAccount((session) => projudiAccountSearch(session, digits), {
      signal: deps.signal,
      fetch: deps.fetch,
    });
  const session = new CourtSession(def.baseUrl, { signal: deps.signal, fetch: deps.fetch });
  return projudiSearch(
    session,
    `${def.baseUrl}/processo/consultaPublica.do?actionType=iniciar`,
    digits,
    deps,
    def.grade && def.grade !== 'G1' ? '2' : '1',
  );
}

/**
 * Busca pelo número na sessão autenticada da conta (`parseProjudiAccountForm`): a consulta pública
 * responde "Acesso negado" ao advogado. Página sem o cabeçalho da sessão é a sessão encerrada
 * (`LOGIN_REQUIRED`: a conta entra de novo uma vez). Número que o Projudi não tem e processo em
 * segredo de justiça sem acesso da conta são "não encontrado" (`classifyProjudiResult`), não falha
 * do tribunal. O processo abre na aba "Movimentações"; as
 * abas "Informações Gerais" e "Partes e Outros" vêm pelo `processoForm` (`setTab` do Projudi:
 * `visualizacaoProcesso.do?actionType=visualizar` com `selectedIcon`). O detalhe sem andamentos
 * reconhecidos não é aceito (`INVALID_RESPONSE`, a consulta passa ao JUS.BR em vez de gravar dados
 * incompletos); as demais páginas de andamentos vêm por `projudiMovementPages`.
 */
export async function projudiAccountSearch(session: CourtSession, digits: string): Promise<PublicProcess> {
  const { detail, view, tabFields, signedIn } = await projudiAccountDetail(session, digits);
  const tab = async (name: string): Promise<string | null> => {
    if (!tabFields) return null;
    try {
      const page = await session.post(
        new URL(view.action, detail.url),
        [...tabFields, ['selectedIcon', name]],
        { Referer: detail.url },
      );
      signedIn(page.text);
      return page.text;
    } catch (error) {
      // Sessão encerrada no meio: entra de novo; outra falha da aba deixa os campos dela vazios.
      if (error instanceof PublicCourtError && error.code === 'LOGIN_REQUIRED') throw error;
      return null;
    }
  };
  const info = await tab(view.infoTab);
  const parties = await tab('tabPartes');
  const process = parseProjudiAccountDetail(detail.text, { info, parties }, digits);
  if (tabFields && /arrowNextOn/.test(detail.text))
    await projudiMovementPages(session, detail, tabFields, digits, process, signedIn, view);
  return process;
}

/** Página do processo (ou do recurso) aberta na conta do Projudi, com o formulário das abas. */
export type ProjudiAccountDetail = {
  detail: PageResponse;
  view: ProjudiView;
  /** Campos do formulário das abas, sem `selectedIcon`; ausentes se a página não trouxe o formulário. */
  tabFields: [string, string][] | null;
  /** Confere a sessão e a falha do Projudi em cada página lida. */
  signedIn: (html: string) => void;
};

/**
 * Busca pelo número na conta do Projudi até a página do processo (1º grau) ou do recurso (2º grau e
 * turmas recursais, pela "Buscar Recursos"). Usada pela coleta e pela abertura dos documentos dos
 * andamentos (`courtDocuments.ts`).
 */
export async function projudiAccountDetail(
  session: CourtSession,
  digits: string,
  options: {
    /** Instância exigida (documentos de um andamento): `G1` só a busca de processos; `G2` só a de recursos. */
    grade?: 'G1' | 'G2';
  } = {},
): Promise<ProjudiAccountDetail> {
  const signedIn = (html: string) => {
    if (!projudiLoggedIn(html)) throw new PublicCourtError('LOGIN_REQUIRED');
    if (projudiPageFailed(html))
      throw new PublicCourtError('UNAVAILABLE', 'O Projudi falhou ao abrir a página do processo.');
  };
  const page = await session.get(PROJUDI_ACCOUNT_SEARCH_URL);
  signedIn(page.text);
  const form = parseProjudiAccountForm(page.text);
  if (form.captcha)
    throw new PublicCourtError('INVALID_RESPONSE', 'O Projudi passou a pedir CAPTCHA na busca da conta.');
  const own = new Set(['filtroAdvogado', 'flagNumeroProcessoUnico', 'numeroProcesso']);
  const fields = form.fields.filter(([name]) => !own.has(name));
  fields.push(
    ['filtroAdvogado', 'qualquerAdvogado'],
    ['flagNumeroProcessoUnico', 'true'],
    ['numeroProcesso', formatCnjNumber(digits)],
  );
  let result: PageResponse | null = null;
  let outcome: ProjudiResult = { kind: 'NOT_FOUND' };
  if (options.grade !== 'G2') {
    result = await session.post(new URL(form.action || PROJUDI_ACCOUNT_SEARCH_URL, page.url), fields, {
      Referer: page.url,
    });
    signedIn(result.text);
    outcome = classifyProjudiResult(result.text, digits);
  }
  // Recurso com número próprio (agravo, originária do 2º grau, turma recursal): a busca de processos só
  // vê o 1º grau; o recurso está na "Buscar Recursos" da mesma página.
  let appeal = false;
  if ((outcome.kind === 'NOT_FOUND' || outcome.kind === 'UNKNOWN') && options.grade !== 'G1') {
    const found = await projudiAppealSearch(session, page.url, digits, signedIn);
    const other: ProjudiResult = found ? classifyProjudiResult(found.text, digits) : { kind: 'UNKNOWN' };
    // Recurso inexistente não prova nada sobre a página desconhecida da primeira busca.
    if (other.kind !== 'NOT_FOUND') {
      result = found;
      outcome = other;
      appeal = true;
    }
  }
  if (outcome.kind === 'REFUSED')
    throw new PublicCourtError('INVALID_RESPONSE', `O tribunal recusou a consulta: ${outcome.message}`);
  if (outcome.kind === 'SEALED') throw new PublicCourtError('NOT_FOUND', PUBLIC_SEALED_MESSAGE);
  if (outcome.kind === 'NOT_FOUND') throw new PublicCourtError('NOT_FOUND');
  if (!result || (outcome.kind !== 'LIST' && outcome.kind !== 'DETAIL'))
    throw new PublicCourtError('INVALID_RESPONSE', 'O Projudi devolveu uma página não reconhecida na busca pelo número.');
  let detail: PageResponse = result;
  if (outcome.kind === 'LIST') {
    const link =
      outcome.links.find((target) => (appeal ? /\/recurso\.do\?/ : /\/processo\.do\?/).test(target)) ??
      outcome.links[0];
    detail = await session.get(new URL(link, result.url), { Referer: result.url });
    signedIn(detail.text);
    if (classifyProjudiResult(detail.text, digits).kind !== 'DETAIL')
      throw new PublicCourtError('INVALID_RESPONSE');
  }
  // Recurso: `recursoForm` em `recurso.do`, com as abas e a paginação próprias do 2º grau.
  const view = appeal ? PROJUDI_APPEAL_VIEW : PROJUDI_PROCESS_VIEW;
  const processoForm = detail.text.match(
    new RegExp(`<form\\b[^>]*id\\s*=\\s*["']${view.form}["'][^>]*>([\\s\\S]*?)<\\/form>`, 'i'),
  );
  const tabFields = processoForm
    ? formFields(processoForm[1]).filter(([name]) => name !== 'selectedIcon')
    : null;
  return { detail, view, tabFields, signedIn };
}

/** Página do processo (1º grau) e do recurso no Projudi com conta: formulário, abas e paginação dos andamentos. */
export type ProjudiView = { form: string; action: string; infoTab: string; movementsTab: string; pages: string };
const PROJUDI_PROCESS_VIEW: ProjudiView = {
  form: 'processoForm',
  action: '/projudi/visualizacaoProcesso.do?actionType=visualizar',
  infoTab: 'tabDadosProcesso',
  movementsTab: 'tabMovimentacoesProcesso',
  pages: 'movimentacoes',
};
const PROJUDI_APPEAL_VIEW: ProjudiView = {
  form: 'recursoForm',
  action: '/projudi/processo/recursal/recurso.do?actionType=visualizar',
  infoTab: 'tabDadosRecurso',
  movementsTab: 'tabMovimentacoesRecurso',
  pages: 'movimentacoesRecurso',
};

/**
 * "Buscar Recursos" da conta (observado em 15/12/2026): o mesmo formulário com `instanciaSuperior=true`
 * troca para a busca do 2º grau e das turmas recursais, pelo `numeroRecurso`. Sem o formulário: `null`.
 */
async function projudiAppealSearch(
  session: CourtSession,
  referer: string,
  digits: string,
  signedIn: (html: string) => void,
): Promise<Awaited<ReturnType<CourtSession['post']>> | null> {
  const formOf = (html: string) =>
    html.match(/<form\b[^>]*id\s*=\s*["']buscaProcessosQualquerInstanciaForm["'][^>]*>([\s\S]*?)<\/form>/i)?.[1] ?? null;
  const action = new URL('/projudi/processo/buscaProcessosQualquerInstancia.do?actionType=pesquisar', referer);
  const start = await session.get(PROJUDI_ACCOUNT_SEARCH_URL);
  signedIn(start.text);
  const first = formOf(start.text);
  if (!first) return null;
  const switched = await session.post(
    action,
    [...formFields(first).filter(([name]) => name !== 'instanciaSuperior'), ['instanciaSuperior', 'true']],
    { Referer: start.url },
  );
  signedIn(switched.text);
  const appealForm = formOf(switched.text);
  if (!appealForm || !/name\s*=\s*["']numeroRecurso["']/i.test(appealForm)) return null;
  const fields = formFields(appealForm).filter(([name]) => name !== 'numeroRecurso' && name !== 'filtroAdvogado');
  fields.push(['filtroAdvogado', 'qualquerAdvogado'], ['numeroRecurso', formatCnjNumber(digits)]);
  const result = await session.post(action, fields, { Referer: switched.url });
  signedIn(result.text);
  return result;
}

/** Teto de páginas de andamentos do Projudi com conta (500 por página: até 10 mil andamentos). */
const PROJUDI_MOVEMENT_PAGES = 20;

/**
 * Demais páginas da aba "Movimentações" (observado em 15/12/2026): o `processoForm` com
 * `movimentacoesPageNumber` (500 por página, do mais recente ao mais antigo) e a seta "Próxima página"
 * (`arrowNextOn`) enquanto houver outra. Junta tudo em `process.movements`; completo só ao ler a última.
 */
async function projudiMovementPages(
  session: CourtSession,
  detail: { url: string; text: string },
  tabFields: [string, string][],
  digits: string,
  process: PublicProcess,
  signedIn: (html: string) => void,
  view: ProjudiView,
): Promise<void> {
  const base = tabFields.filter(([name]) => name !== `${view.pages}PageNumber`);
  const movements = new Map(process.movements.map((movement) => [movement.key, movement]));
  let html = detail.text;
  let failure: string | null = null;
  for (let number = 2; number <= PROJUDI_MOVEMENT_PAGES && /arrowNextOn/.test(html); number++) {
    try {
      const page = await session.post(
        new URL(view.action, detail.url),
        [...base, ['selectedIcon', view.movementsTab], [`${view.pages}PageNumber`, String(number)]],
        { Referer: detail.url },
      );
      signedIn(page.text);
      html = page.text;
      const next = parseProjudiDetail(html, digits);
      process.partialReason ??= next.partialReason;
      for (const movement of next.movements) movements.set(movement.key, movement);
    } catch (error) {
      if (!(error instanceof PublicCourtError) || WHOLE_QUERY_CODES.has(error.code)) throw error;
      failure = `a página ${number} dos andamentos não abriu`;
      process.movementsRetry = PASSING_CODES.has(error.code);
      break;
    }
  }
  if (!failure && /arrowNextOn/.test(html)) failure = `histórico longo, ${movements.size} andamentos lidos`;
  process.movements = [...movements.values()].sort((a, b) =>
    b.at > a.at ? 1 : b.at < a.at ? -1 : (b.sequence ?? 0) - (a.sequence ?? 0),
  );
  process.partialReason ??= failure;
  process.movementsComplete = !failure && !process.partialReason;
}

/** Busca pelo número na consulta pública do Projudi; o CAPTCHA só é resolvido se a página o pedir. */
/**
 * `instance`: `opcaoConsultaPublica` da consulta pública ("1" Primeira Instância; "2" Segunda
 * Instância, com o Tribunal de Justiça e as turmas recursais, observado em 17/10/2026).
 */
async function projudiSearch(
  session: CourtSession,
  formUrl: string,
  digits: string,
  deps: ConnectorDeps,
  instance: '1' | '2' = '1',
): Promise<PublicProcess> {
  for (let attempt = 1; ; attempt++) {
    const page = await session.get(formUrl);
    const form = parseProjudiForm(page.text);
    const solution = form.captcha ? await solveChallenge(deps, form.captcha, page.url) : null;
    const fields = form.fields.filter(([name]) => !PROJUDI_OWN_FIELDS.has(name));
    fields.push(
      ['opcaoConsultaPublica', instance],
      ['flagNumeroUnico', 'true'],
      ['numeroProcesso', formatCnjNumber(digits)],
      ['g-recaptcha-response', solution?.value ?? ''],
    );
    if (solution?.userAgent) session.userAgent = solution.userAgent;
    const result = await session.post(new URL(form.action || formUrl, page.url), fields, {
      Referer: page.url,
    });
    const outcome = classifyProjudiResult(result.text, digits);
    if (outcome.kind === 'CAPTCHA_REJECTED') {
      if (solution) await deps.solver?.rejected(solution).catch(() => undefined);
      deps.trace.captcha = 'FAILED';
      if (attempt < PROJUDI_ATTEMPTS) continue;
      throw new PublicCourtError('CAPTCHA_FAILED', 'O tribunal recusou o token do reCAPTCHA.');
    }
    if (solution) deps.trace.captcha = 'SOLVED';
    if (outcome.kind === 'REFUSED')
      throw new PublicCourtError('INVALID_RESPONSE', `O tribunal recusou a consulta: ${outcome.message}`);
    // Token do reCAPTCHA v3 aceito com nota baixa pode voltar um falso "não encontrado" (a página
    // não distingue): resultado inconclusivo, que passa ao JUS.BR (item 2.3), nunca "não encontrado".
    if (outcome.kind === 'NOT_FOUND')
      throw solution && form.captcha?.kind === 'RECAPTCHA_V3'
        ? new PublicCourtError(
            'CAPTCHA_FAILED',
            'Resultado inconclusivo: com o token do reCAPTCHA v3, o Projudi pode responder "nenhum registro" sem conferir o número.',
          )
        : new PublicCourtError('NOT_FOUND');
    if (outcome.kind === 'SEALED') throw new PublicCourtError('NOT_FOUND', PUBLIC_SEALED_MESSAGE);
    if (outcome.kind === 'UNKNOWN')
      throw new PublicCourtError('INVALID_RESPONSE', 'O Projudi devolveu uma página não reconhecida na busca pelo número.');
    if (outcome.kind === 'DETAIL') return parseProjudiDetail(result.text, digits);
    const detail = await session.get(new URL(outcome.links[0], result.url), { Referer: result.url });
    if (classifyProjudiResult(detail.text, digits).kind !== 'DETAIL')
      throw new PublicCourtError('INVALID_RESPONSE');
    return parseProjudiDetail(detail.text, digits);
  }
}

/** "Não suportado" do portal sem leitor no Orvya (`noReader`). */
export function noReaderError(def: PublicCourtDef): PublicCourtError {
  return new PublicCourtError(
    'NOT_SUPPORTED',
    `A consulta do ${def.acronym} (${def.systemLabel.toLowerCase()}) ainda não tem leitor no Orvya.`,
  );
}

/**
 * Leitor do perfil. Portal sem leitor (`noReader`): "não suportado", sem requisição ao portal. O TJPA,
 * com `system` "PJE", tem leitor próprio (`tjpa.ts`): antes dele, o do PJe rodava sobre uma página
 * que não é do PJe.
 */
export function connectorFor(
  court: PublicCourt,
): (digits: string, deps: ConnectorDeps) => Promise<PublicProcess> {
  return (digits, deps) => {
    const def = deps.definition ?? PUBLIC_COURT_DEFS[court];
    if (def.noReader) return Promise.reject(noReaderError(def));
    // O PJe-JT (TRTs) tem `system` "PJE": o leitor próprio vem antes do PJe dos TJs.
    const run =
      court === 'TJMT'
        ? runTjmt
        : def.system === 'STJ'
          ? runStj
          : def.adapter === 'TJDFT_API'
            ? runTjdft
            : def.adapter === 'PJE_JT'
              ? // TRTs com o login do PDPJ (aba "TRTs (PJe-JT)"); a 2ª tentativa (`publicOnly`) e o TST, a consulta pública.
                deps.config.useAccount && isLaborCourt(court)
                ? runPjeJtAccount
                : runPjeJt
              : def.adapter === 'PJE_SEAM'
                ? runPjeSeam
                : def.adapter === 'TJPA_UNIFICADA'
                  ? runTjpa
                  : def.system === 'PJE'
                    ? runPje
                    : def.system === 'TJSE' || def.adapter
                      ? runRegionalPortal
                      : def.system === 'ESAJ'
                        ? runEsaj
                        : def.system === 'PROJUDI'
                          ? runProjudi
                          : runEproc;
    return run(digits, deps);
  };
}
