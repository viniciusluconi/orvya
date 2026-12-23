import { formatCnjNumber } from '../../lib/cnj';
import { JusbrError } from '../jusbr/errors';
import { getSsoSession, renewSsoSession, type SsoSession } from '../jusbr/session';
import { readLimitedText } from '../outbound';
import type { ConnectorDeps } from './connectors';
import { courtFetch } from './egress';
import { PUBLIC_COURT_DEFS } from './courts';
import { parsePjeJtDetail, pjeJtInstance } from './pjeJt';
import { BROWSER_USER_AGENT, CourtSession, looksBlocked, networkFailure, serverFailure, type FetchLike, type PageResponse } from './session';
import { PUBLIC_SEALED_MESSAGE, PublicCourtError, type PublicProcess } from './types';

/**
 * PJe-JT dos TRTs com login pelo PDPJ (aba "TRTs (PJe-JT)" do painel, `useAccount` da integração
 * `PJE_JT`), sem CAPTCHA: o mesmo SSO (`sso.cloud.pje.jus.br`, realm `pje`) da conta do JUS.BR.
 *
 * Entrada: o botão "PDPJ" de cada regional (`/primeirograu/authenticateSSO.seam`, no 2º grau
 * `/segundograu/...`) leva ao SSO, que, com os cookies da sessão aberta pelo login do JUS.BR
 * (`jusbr/session.ts`, `sso`), devolve o código ao PJe sem formulário, sem certificado e sem TOTP.
 * O PJe abre o painel (`/pjekz/`) com os cookies `access_token` e `Xsrf-Token`. Um login novo só
 * acontece quando o SSO mostra o formulário (sessão vencida): `renewSsoSession`, com a trava, o
 * intervalo entre logins e o passo TOTP da conta do JUS.BR, no máximo um por hora.
 *
 * Consulta (03/12/2026, validada no TRT4): `pje-consulta-api/.../dadosbasicos/<CNJ>` dá o id (204:
 * não encontrado), e a `pje-comum-api` dá a capa (`/processos/id/<id>`), as partes (`/partes`) e os
 * andamentos (`/timeline`), autenticadas pelos cookies e pelo cabeçalho `X-XSRF-TOKEN` (o Bearer é
 * recusado). A `pje-consulta-api` do detalhe pede CAPTCHA mesmo logado, por isso não é usada.
 * Tudo é montado no formato do detalhe público e lido por `parsePjeJtDetail`: as chaves dos
 * andamentos são as mesmas da consulta pública (trocar de via não duplica andamentos), peças
 * (itens com documento) ficam fora e o processo sigiloso termina como na consulta pública.
 */

const SSO_HOST = 'sso.cloud.pje.jus.br';
/** Sessão do PJe de um regional reaproveitada por até isto; um 401 da API entra de novo antes. */
const SESSION_MAX_MS = 30 * 60_000;
const HOP_TIMEOUT_MS = 30_000;
const MAX_HOPS = 12;
const MAX_HTML_BYTES = 512 * 1024;

type Json = Record<string, unknown>;
const record = (value: unknown): value is Json =>
  !!value && typeof value === 'object' && !Array.isArray(value);

type TrtSession = { cookies: Record<string, string>; ssoAt: number; at: number };

/** Sessão do PJe por regional e instância (`<origem>|<1|2>`), só em memória. */
const sessions = new Map<string, TrtSession>();
const entering = new Map<string, Promise<TrtSession>>();

/** Esquece as sessões dos regionais (conta do JUS.BR trocada ou removida). */
export function forgetPjeJtSessions(): void {
  sessions.clear();
}

/** Login do PDPJ indisponível (conta recusada, intervalo, JUS.BR desligado) → erro do conector. */
function loginFailure(error: unknown): PublicCourtError {
  if (error instanceof PublicCourtError) return error;
  if (error instanceof JusbrError) {
    if (error.code === 'LOGIN_COOLDOWN')
      return new PublicCourtError('LOGIN_COOLDOWN', 'Login do PDPJ tentado há pouco; a consulta segue sem login.');
    if (error.code === 'SSO_UNAVAILABLE')
      return new PublicCourtError('UNAVAILABLE', 'O SSO do PDPJ não respondeu.');
    return new PublicCourtError('ACCOUNT_REFUSED', `Login do PDPJ indisponível: ${error.message}`);
  }
  return new PublicCourtError('ACCOUNT_REFUSED', 'Login do PDPJ indisponível: configure e teste a conta do JUS.BR.');
}

function storeCookies(jar: Map<string, string>, response: Response): void {
  for (const line of response.headers.getSetCookie()) {
    const pair = line.split(';')[0];
    const at = pair.indexOf('=');
    if (at <= 0) continue;
    const name = pair.slice(0, at).trim();
    const value = pair.slice(at + 1).trim();
    if (value && !/^(deleted|null)$/i.test(value)) jar.set(name, value);
    else jar.delete(name);
  }
}

/**
 * Passa pelo SSO com a sessão `sso` e devolve os cookies do PJe do regional, ou "LOGIN" quando o SSO
 * mostra uma página (o formulário de login: sessão vencida). Os cookies do SSO só vão ao SSO, e os
 * do regional, ao regional; outro endereço no caminho é recusado.
 */
async function enter(
  origin: string,
  instance: '1' | '2',
  sso: SsoSession,
  deps: Pick<ConnectorDeps, 'fetch' | 'signal'>,
): Promise<Record<string, string> | 'LOGIN'> {
  const trtHost = new URL(origin).hostname;
  const jars: Record<string, Map<string, string>> = {
    [SSO_HOST]: new Map(Object.entries(sso.cookies)),
    [trtHost]: new Map(),
  };
  const timeout = AbortSignal.timeout(HOP_TIMEOUT_MS);
  const signal = deps.signal ? AbortSignal.any([deps.signal, timeout]) : timeout;
  const doFetch: FetchLike = deps.fetch ?? courtFetch;
  let url = new URL(`${origin}/${instance === '2' ? 'segundograu' : 'primeirograu'}/authenticateSSO.seam`);
  for (let hop = 0; hop < MAX_HOPS; hop++) {
    const jar = jars[url.hostname];
    if (url.protocol !== 'https:' || !jar)
      throw new PublicCourtError('INVALID_RESPONSE', 'O login do PDPJ redirecionou para outro endereço.');
    const cookie = [...jar].map(([name, value]) => `${name}=${value}`).join('; ');
    let response: Response;
    try {
      response = await doFetch(url, {
        method: 'GET',
        redirect: 'manual',
        signal,
        headers: {
          'User-Agent': BROWSER_USER_AGENT,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'pt-BR,pt;q=0.9',
          ...(cookie ? { Cookie: cookie } : {}),
        },
      });
    } catch (error) {
      if (deps.signal?.aborted) throw error;
      throw timeout.aborted ? new PublicCourtError('TIMEOUT') : networkFailure(error);
    }
    storeCookies(jar, response);
    const location = response.headers.get('location');
    if (response.status >= 300 && response.status < 400 && location) {
      await response.body?.cancel().catch(() => undefined);
      url = new URL(location, url);
      // O PJe manda `/pjekz` para `http://…/pjekz/`, que volta ao HTTPS: o passo em texto puro é
      // pulado (os cookies do regional nunca saem sem cifra).
      if (url.protocol === 'http:' && url.hostname === trtHost) url.protocol = 'https:';
      continue;
    }
    const text = await readLimitedText(response, MAX_HTML_BYTES).catch(() => '');
    if (looksBlocked(response.status, text, response.headers)) throw new PublicCourtError('BLOCKED');
    if (response.status >= 500) throw serverFailure(response.status);
    // Página do próprio SSO: o formulário de login (ou outro passo da conta).
    if (url.hostname === SSO_HOST) return 'LOGIN';
    const cookies = Object.fromEntries(jars[trtHost]);
    if (cookies['Xsrf-Token'] && cookies.access_token) return cookies;
    throw new PublicCourtError('AUTH_REQUIRED', 'O PJe do regional não abriu a sessão pelo PDPJ.');
  }
  throw new PublicCourtError('INVALID_RESPONSE', 'O login do PDPJ redirecionou demais.');
}

/**
 * Sessão do PJe do regional: a guardada (menos de 30 min e não recusada) ou uma nova pela sessão do
 * SSO; com o SSO vencido, um login novo da conta do JUS.BR e outra tentativa. Uma entrada por vez
 * por regional e instância.
 */
async function trtSession(
  origin: string,
  instance: '1' | '2',
  deps: Pick<ConnectorDeps, 'fetch' | 'signal'>,
  refused?: TrtSession,
): Promise<TrtSession> {
  const key = `${origin}|${instance}`;
  const current = sessions.get(key);
  if (current && current !== refused && Date.now() - current.at < SESSION_MAX_MS) return current;
  const pending = entering.get(key);
  if (pending) return pending;
  const promise = (async () => {
    let sso: SsoSession;
    try {
      sso = (await getSsoSession()) ?? (await renewSsoSession(null));
    } catch (error) {
      throw loginFailure(error);
    }
    let cookies = await enter(origin, instance, sso, deps);
    if (cookies === 'LOGIN') {
      try {
        sso = await renewSsoSession(sso.at);
      } catch (error) {
        throw loginFailure(error);
      }
      cookies = await enter(origin, instance, sso, deps);
      if (cookies === 'LOGIN')
        throw new PublicCourtError('ACCOUNT_REFUSED', 'O SSO do PDPJ não aceitou a sessão da conta do JUS.BR.');
    }
    const session = { cookies, ssoAt: sso.at, at: Date.now() };
    sessions.set(key, session);
    return session;
  })().finally(() => {
    if (entering.get(key) === promise) entering.delete(key);
  });
  entering.set(key, promise);
  return promise;
}

/** Testar conexão do painel: entra no PJe do regional pela sessão do SSO (sem consulta). */
export async function testPjeJtLogin(
  court: ConnectorDeps['court'],
  grade: 'G1' | 'G2',
  deps: Pick<ConnectorDeps, 'fetch' | 'signal'> = {},
): Promise<void> {
  const def = PUBLIC_COURT_DEFS[court];
  const origin = new URL(def.baseUrl).origin;
  const instance = grade === 'G2' ? '2' : '1';
  sessions.delete(`${origin}|${instance}`);
  await trtSession(origin, instance, deps);
}

function json(page: PageResponse): unknown {
  if (!page.text.trim()) return null;
  if (page.contentType && !/json/i.test(page.contentType)) throw new PublicCourtError('INVALID_RESPONSE');
  try {
    return JSON.parse(page.text) as unknown;
  } catch {
    throw new PublicCourtError('INVALID_RESPONSE');
  }
}

/** Consulta pelo número no PJe-JT do regional com a sessão do PDPJ. */
export async function runPjeJtAccount(digits: string, deps: ConnectorDeps): Promise<PublicProcess> {
  const def = deps.definition ?? PUBLIC_COURT_DEFS[deps.court];
  const origin = new URL(def.baseUrl).origin;
  const instance = pjeJtInstance(def.grade) === '2' ? '2' : '1';
  const number = formatCnjNumber(digits);
  let session = await trtSession(origin, instance, deps);

  /** GET autenticado; 401 da sessão guardada: entra de novo uma vez. */
  const get = async (path: string, options: { notFoundOn404?: boolean } = {}): Promise<PageResponse> => {
    for (let attempt = 0; ; attempt++) {
      const http = new CourtSession(origin, { fetch: deps.fetch, signal: deps.signal });
      http.importCookies(session.cookies);
      const page = await http.get(
        `${origin}${path}`,
        {
          Accept: 'application/json, text/plain, */*',
          'X-XSRF-TOKEN': decodeURIComponent(session.cookies['Xsrf-Token'] ?? ''),
          'X-Grau-Instancia': instance,
          Referer: `${origin}/pjekz/`,
        },
        { clientErrors: true, ...options },
      );
      if (page.status === 401 && attempt === 0) {
        session = await trtSession(origin, instance, deps, session);
        continue;
      }
      // Cookies renovados pelo PJe (o `Xsrf-Token` muda) seguem na sessão guardada.
      Object.assign(session.cookies, http.exportCookies());
      if (page.status === 401)
        throw new PublicCourtError('LOGIN_REQUIRED', 'O PJe do regional recusou a sessão do PDPJ.');
      return page;
    }
  };

  // 1. Dados básicos: o id interno; inexistente e sigiloso terminam aqui.
  const basic = await get(`/pje-consulta-api/api/processos/dadosbasicos/${number}`, { notFoundOn404: true });
  if (basic.status === 204) throw new PublicCourtError('NOT_FOUND');
  if (basic.status >= 400) throw new PublicCourtError('INVALID_RESPONSE', 'O tribunal recusou o pedido da consulta.');
  const list = json(basic);
  if (list === null) throw new PublicCourtError('INVALID_RESPONSE');
  const items = Array.isArray(list) ? list : [list];
  const item = items.find(
    (entry): entry is Json => record(entry) && String(entry.numero ?? '').replace(/\D/g, '') === digits,
  );
  if (!item) {
    if (items.length === 0) throw new PublicCourtError('NOT_FOUND');
    throw new PublicCourtError('INVALID_RESPONSE');
  }
  if (item.segredoJustica === true) throw new PublicCourtError('NOT_FOUND', PUBLIC_SEALED_MESSAGE);
  const id =
    typeof item.id === 'number' || (typeof item.id === 'string' && /^\d+$/.test(item.id)) ? String(item.id) : null;
  if (!id) throw new PublicCourtError('INVALID_RESPONSE');

  // 2. Capa, partes e andamentos na API do painel.
  const read = async (path: string): Promise<unknown> => {
    const page = await get(path);
    if (page.status === 404) throw new PublicCourtError('NOT_FOUND');
    if (page.status >= 400)
      throw new PublicCourtError('INVALID_RESPONSE', 'O tribunal recusou o pedido da consulta.');
    return json(page);
  };
  const cover = await read(`/pje-comum-api/api/processos/id/${id}`);
  if (!record(cover)) throw new PublicCourtError('INVALID_RESPONSE');
  if (cover.segredoDeJustica === true || cover.segredoJustica === true)
    throw new PublicCourtError('NOT_FOUND', PUBLIC_SEALED_MESSAGE);
  const parties = await read(`/pje-comum-api/api/processos/id/${id}/partes`);
  const timeline = await read(
    `/pje-comum-api/api/processos/id/${id}/timeline?buscarMovimentos=true&buscarDocumentos=false&somenteDocumentosAssinados=false`,
  );
  if ((parties !== null && !record(parties)) || !Array.isArray(timeline))
    throw new PublicCourtError('INVALID_RESPONSE');
  const poles = parties ?? {};

  // 3. No formato do detalhe público, lido pelo mesmo leitor.
  return parsePjeJtDetail(
    {
      numero: cover.numero ?? item.numero,
      classe: cover.classeJudicial ?? item.classeJudicial ?? item.classe,
      distribuidoEm: cover.distribuidoEm,
      autuadoEm: cover.autuadoEm,
      situacao: cover.labelStatusProcesso ?? cover.situacao,
      orgaoJulgador: cover.orgaoJulgador ?? item.orgaoJulgador,
      magistrado: cover.magistrado ?? cover.pessoaRelator,
      valorDaCausa: cover.valorDaCausa,
      assuntos: cover.assuntos ?? item.assuntos,
      poloAtivo: poles.ATIVO,
      poloPassivo: poles.PASSIVO,
      outrosParticipantes: poles.TERCEIROS ?? poles.OUTROS,
      itensProcesso: timeline.filter((entry) => !(record(entry) && entry.ativo === false)),
    },
    digits,
    deps,
  );
}
