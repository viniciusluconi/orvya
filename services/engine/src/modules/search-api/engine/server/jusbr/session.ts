import { JUSBR_TIMING } from './timing';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { decryptJson, encryptJson } from '../crypto';
import { db, type Tx } from '../db';
import { readLimitedJson, readLimitedText } from '../outbound';
import { logServerFailure } from '../securityLog';
import { signChallenge } from './certificate';
import { getJusbrConfig, requireJusbrAccount, type JusbrAccount } from './config';
import { JusbrError, type JusbrErrorCode } from './errors';
import { reportService } from '../heartbeat';
import { msUntilNextStep, TOTP_STEP_SECONDS, totpCode, totpStep } from './totp';

/**
 * Sessão da conta da plataforma no SSO do PJe (Keycloak `sso.cloud.pje.jus.br`, realm `pje`),
 * usada pela API do portal do JUS.BR (`client.ts`). O portal usa o cliente público
 * `portalexterno-frontend` (https://portaldeservicos.pdpj.jus.br/assets/config/env.js).
 *
 * Login sem navegador, pelo formulário padrão do Keycloak: GET `/auth` (PKCE S256,
 * `response_mode=fragment`) → entrada da conta → POST do código TOTP no formulário do segundo fator
 * (campo `otp`/`totp`), quando o SSO pede → `code` no fragmento do `Location` → POST `/token`
 * (`authorization_code` com `code_verifier`). A entrada da conta é uma de duas (`config.ts`):
 * - CPF e senha: POST `username`/`password` no formulário de login;
 * - certificado digital: o mesmo que a tela faz com o PJeOffice (`pjeOffice.js` do tema do SSO,
 *   tarefa `sso.autenticador`). A página traz o desafio em `autenticar(codigoSeguranca, mensagem)`;
 *   a `mensagem` assinada com a chave do certificado (`certificate.ts`) vai em POST JSON
 *   `{ certChain, uuid, mensagem, assinatura }` para `/auth/realms/pje/pjeoffice-rest`, com os
 *   cookies desta tentativa, e o formulário de login segue com `pjeoffice-code` = `uuid`.
 * Depois, só renovação por `refresh_token`; o login volta a acontecer apenas quando a renovação é
 * recusada (o SSO avisa o titular a cada login de dispositivo novo e limita as sessões por
 * usuário). Nas pausas entre consultas, `keepJusbrSessionAlive` (rotina do worker, a cada 1 min)
 * renova o token antes de o refresh token vencer: a sessão do SSO não expira por inatividade e a
 * próxima consulta não precisa de login. Ela só renova, nunca faz login.
 *
 * Sessões simultâneas (`sessionLanes` do painel, 1 a 4): cada sessão tem os próprios tokens (a
 * primeira nos campos de sempre, as demais em `lanes`) e consulta em paralelo (`http.ts`). Os logins
 * passam pela mesma trava, com passos TOTP distintos e `laneLoginGapMs` entre sessões diferentes.
 * Se o SSO limitar as sessões e o login de uma derrubar outra (401 de uma sessão iniciada antes do
 * login de outra), a conta volta a uma sessão (`singleLaneSince`) sem suspender a integração, até
 * salvar a conta de novo.
 *
 * Proteções da conta (Portaria CNJ 316/2024, art. 9º; o bloqueio atinge o titular e todos os
 * escritórios):
 * - um login por vez entre app e worker (`pg_advisory_xact_lock`), com o estado cifrado
 *   (`encryptJson`) em `PlatformSetting["jusbrSession"]`; dentro de cada processo, quem precisa
 *   de token ao mesmo tempo espera a mesma renovação (uma conexão do banco por processo na trava);
 * - o mesmo passo TOTP nunca é enviado duas vezes (o Keycloak recusa código repetido);
 * - recusa de CPF/senha, certificado ou TOTP, pedido do segundo fator sem chave cadastrada ou
 *   pedido de ação na conta depois do envio dos dados suspende o login automático até salvar a
 *   conta de novo ou clicar em "Testar" (tentativas erradas seguidas bloqueiam a conta no SSO);
 *   página do SSO fora do esperado antes de qualquer envio (manutenção) não suspende;
 * - certificado vencido não tenta login;
 * - no máximo um login automático a cada 15 min por sessão; SSO sem resposta na renovação: 2 min sem nova
 *   tentativa neste processo, com o token guardado enquanto ele ainda vale;
 * - 401 da API: o token é descartado e a consulta repete uma vez com outro; o 401 dessa repetição
 *   (o token novo também recusado) suspende a integração (conta provavelmente bloqueada). O SSO pode
 *   seguir renovando uma sessão que a API já não aceita: se o token recusado veio de renovação, o
 *   refresh token também sai (`mustForceLogin`) e a tentativa seguinte faz login, no máximo uma vez
 *   a cada `forcedLoginMs` por sessão.
 *
 * Tokens, cookies, senha, chave do certificado e código nunca vão para o log nem para as respostas.
 */

const SSO_ORIGIN = 'https://sso.cloud.pje.jus.br';
const SSO_REALM = `${SSO_ORIGIN}/auth/realms/pje`;
const SSO_OIDC = `${SSO_REALM}/protocol/openid-connect`;
/** Onde o PJeOffice entrega a assinatura do desafio (`servidor` + `enviarPara` do `pjeOffice.js`). */
const SSO_CERTIFICATE_ENDPOINT = `${SSO_REALM}/pjeoffice-rest`;
export const PORTAL_ORIGIN = 'https://portaldeservicos.pdpj.jus.br';
const REDIRECT_URI = `${PORTAL_ORIGIN}/consulta`;
const CLIENT_ID = 'portalexterno-frontend';
/** O portal é uma aplicação de navegador; o SSO e a API recebem o mesmo cabeçalho que ele envia. */
export const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36';

const SETTING_KEY = 'jusbrSession';
const LOCK_KEY = 'jusbr:session';
/**
 * Vagas de cada conexão (conta) no número global da vaga: a conexão 1 usa 0 a 3, a 2 usa 10 a 13.
 * As chaves `jusbr-session-<n>` e a sessão guardada da conexão 1 continuam as de antes.
 */
export const LANE_STRIDE = 10;

/** Conexão (conta) da vaga global `lane`: 0 = a conexão 1. */
export function connectionOfLane(lane: number): number {
  return Math.floor(lane / LANE_STRIDE);
}

function localLane(lane: number): number {
  return lane % LANE_STRIDE;
}

/** Sessão guardada de cada conexão: a 1 em `jusbrSession`, a 2 em `jusbrSession2`. */
function storageKey(index: number): string {
  return index === 0 ? SETTING_KEY : `${SETTING_KEY}${index + 1}`;
}

/** Conexão em uso: a conta, o índice (0 = a 1) e as sessões simultâneas do painel. */
type Conn = { index: number; fingerprint: string; account: JusbrAccount; sessionLanes: number };
/** O que identifica a sessão guardada de uma conexão. */
type ConnRef = { index: number; fingerprint: string };

/**
 * Conexão `index` pronta para consultar: a integração precisa da conexão 1 completa (e ligada, salvo
 * `allowDisabled`); a 2 só vale com a conta dela completa.
 */
async function requireConnection(index: number, options: { allowDisabled?: boolean } = {}): Promise<Conn> {
  const config = await requireJusbrAccount(options);
  const account = config.accounts[index];
  if (!account) throw new JusbrError('NOT_CONFIGURED');
  return { index, fingerprint: account.fingerprint, account, sessionLanes: config.sessionLanes };
}
/** Renova o token quando faltam menos que isto (as consultas esperam até 60 s na fila). */
const REFRESH_MARGIN_MS = 2 * 60_000;
/** Intervalo mínimo entre dois logins automáticos. */
const LOGIN_COOLDOWN_MS = JUSBR_TIMING.loginCooldownMs;
/** Renovação recusada por falta de resposta do SSO: tempo sem nova tentativa neste processo. */
const SSO_RETRY_MS = JUSBR_TIMING.ssoRetryMs;
/**
 * Com o SSO sem resposta, o token guardado ainda serve enquanto valer por mais que isto (a espera
 * na fila das telas e a própria consulta).
 */
const FALLBACK_MIN_MS = 60_000;
const SSO_TIMEOUT_MS = 20_000;
const MAX_HTML_BYTES = 512 * 1024;
const MAX_JSON_BYTES = 64 * 1024;
/**
 * Keep-alive: renova quando faltam menos que isto para o refresh token vencer (ou um terço da
 * validade dele, se for menor), com a rotina conferindo a cada 1 min. Com a validade usual do SSO
 * (30 min), uma renovação a cada ~25 min de pausa.
 */
const KEEP_ALIVE_AHEAD_MS = 5 * 60_000;
/** Faltando menos que isto para virar a janela TOTP, espera a próxima (o código chegaria vencido). */
const TOTP_EDGE_MS = 3_000;

/** Recusas que suspendem o login automático (até salvar a conta ou "Testar"). */
export type RefusalCode =
  'LOGIN_REFUSED' | 'CERTIFICATE_REFUSED' | 'TOTP_REQUIRED' | 'ACTION_REQUIRED' | 'FORBIDDEN';

type Refusal = { code: RefusalCode; at: number };

/**
 * Recusa que ainda bloqueia as consultas. A suspensão por 401 repetido da API (`FORBIDDEN`) volta a
 * ser tentada sozinha depois de `forbiddenRetryMs`: a consulta segue e, com uma resposta 2xx, a recusa
 * sai (`noteJusbrSuccess`); com novo 401 repetido, ela é gravada de novo e espera outro prazo. As
 * recusas do login (senha, certificado, segundo fator, ação na conta) continuam até salvar ou testar
 * no painel: repetir o login com dados recusados pode bloquear a conta no SSO.
 */
export function blockingRefusal(refused: Refusal | null, now = Date.now()): Refusal | null {
  if (refused?.code === 'FORBIDDEN' && now - refused.at >= JUSBR_TIMING.forbiddenRetryMs) return null;
  // O certificado recusado é tentado de novo depois de `certificateRetryMs` (até 4 logins por dia):
  // a recusa pode ser um erro passageiro do SSO. Senha, segundo fator e ação na conta continuam
  // esperando o painel, porque repetir senha errada pode bloquear a conta.
  if (refused?.code === 'CERTIFICATE_REFUSED' && now - refused.at >= JUSBR_TIMING.certificateRetryMs) return null;
  return refused;
}

/**
 * Situação da conta no card de serviços (`ServiceHeartbeat`): a suspensão por recusa aparece como
 * falha, e a volta como normal. O Laravel avisa os Super Admins quando a falha persiste. Antes, a
 * suspensão não mudava o card e passou despercebida por 8 dias.
 */
function reportAccount(conn: ConnRef, ok: boolean, code?: JusbrErrorCode): void {
  // A conexão 2 não muda o card do serviço (as consultas seguem pela 1); a recusa dela fica no log
  // e no painel do JUS.BR.
  if (conn.index > 0) {
    if (!ok && code) logServerFailure('jusbr/session:connection-refused', undefined, { connection: conn.index + 1, code });
    return;
  }
  void reportService('JUSBR', ok, ok || !code ? null : new JusbrError(code).message).catch(() => undefined);
}

/**
 * O token recusado veio de renovação e nenhum login foi forçado há `forcedLoginMs`: só um login cria
 * outra sessão. Token saído do próprio login, com recusa também dele, não justifica repetir o login.
 */
export function mustForceLogin(
  tokens: Pick<LaneTokens, 'issuedAt' | 'loggedAt' | 'forcedLoginAt'>,
  now = Date.now(),
): boolean {
  if ((tokens.issuedAt ?? 0) <= (tokens.loggedAt ?? 0)) return false;
  return now - (tokens.forcedLoginAt ?? 0) >= JUSBR_TIMING.forcedLoginMs;
}

/** Conexões em que uma consulta passou por uma suspensão `FORBIDDEN` vencida: a primeira 2xx a retira. */
const forbiddenRetrying = new Set<number>();

/** Tokens de uma sessão da conta no SSO. */
type LaneTokens = {
  accessToken: string | null;
  refreshToken: string | null;
  /** Instantes em ms (relógio deste servidor). */
  expiresAt: number;
  refreshExpiresAt: number;
  issuedAt: number | null;
  lastLoginAttemptAt: number | null;
  /** Último login concluído: o início da sessão no SSO (a renovação não o muda). */
  loggedAt?: number | null;
  /** Último descarte do refresh token por recusa da API (`mustForceLogin`). */
  forcedLoginAt?: number | null;
};

type StoredSession = LaneTokens & {
  v: 1;
  fingerprint: string;
  /** Passo TOTP do último código enviado, por qualquer sessão (nunca se repete). */
  lastTotpStep: number | null;
  refused: Refusal | null;
  /** Sessões adicionais (`sessionLanes`, chaves "1", "2" e "3"); a primeira usa os campos de cima. */
  lanes?: Record<string, LaneTokens>;
  /** O login de uma sessão derrubou outra: a conta volta a uma sessão até salvar de novo. */
  singleLaneSince?: number | null;
  /**
   * Cookies do SSO (`sso.cloud.pje.jus.br`) do último login concluído, de qualquer sessão: os TRTs
   * (`pjeJtAccount.ts`) entram no PJe-JT com eles, na mesma sessão do SSO, sem novo login nem TOTP.
   * Só vão ao próprio SSO.
   */
  sso?: SsoSession | null;
  /** Último login pedido pelo PJe-JT (`renewSsoSession`). */
  ssoForcedAt?: number | null;
};

/** Sessão do navegador no SSO do PDPJ: cookies do host do SSO e o instante do login. */
export type SsoSession = { cookies: Record<string, string>; at: number };

const EMPTY_LANE: LaneTokens = {
  accessToken: null,
  refreshToken: null,
  expiresAt: 0,
  refreshExpiresAt: 0,
  issuedAt: null,
  lastLoginAttemptAt: null,
  loggedAt: null,
};

function emptySession(fingerprint: string): StoredSession {
  return { v: 1, fingerprint, ...EMPTY_LANE, lastTotpStep: null, refused: null };
}

/** Tokens da sessão `lane` (0 = a primeira, nos campos de cima, como antes das sessões). */
function laneOf(state: StoredSession, lane: number): LaneTokens {
  if (lane !== 0) return { ...EMPTY_LANE, ...state.lanes?.[lane] };
  return {
    accessToken: state.accessToken,
    refreshToken: state.refreshToken,
    expiresAt: state.expiresAt,
    refreshExpiresAt: state.refreshExpiresAt,
    issuedAt: state.issuedAt,
    lastLoginAttemptAt: state.lastLoginAttemptAt,
    loggedAt: state.loggedAt ?? null,
    forcedLoginAt: state.forcedLoginAt ?? null,
  };
}

function withLane(state: StoredSession, lane: number, change: Partial<LaneTokens>): StoredSession {
  if (lane === 0) return { ...state, ...change };
  return { ...state, lanes: { ...state.lanes, [lane]: { ...laneOf(state, lane), ...change } } };
}

function laneIndexes(count: number): number[] {
  return Array.from(
    { length: Math.max(1, Math.min(JUSBR_TIMING.maxSessionLanes, count)) },
    (_, lane) => lane,
  );
}

/** Sessões em uso: as do painel, ou só a primeira depois que o login de uma derrubou outra. */
function activeLanes(configured: number, state: StoredSession): number {
  return state.singleLaneSince ? 1 : Math.max(1, Math.min(JUSBR_TIMING.maxSessionLanes, configured));
}

/** Token válido em memória, por vaga global (evita ler o banco a cada consulta). */
const memory = new Map<number, { fingerprint: string; token: string; expiresAt: number }>();

/** Esquece os tokens em memória da conexão `index`. */
function forgetConnection(index: number): void {
  for (const lane of [...memory.keys()]) if (connectionOfLane(lane) === index) memory.delete(lane);
  laneCache.delete(index);
}
/**
 * Renovação (ou login) em andamento neste processo, por sessão: quem precisa de token ao mesmo
 * tempo espera a mesma, em vez de abrir outra transação parada na trava (cada uma prendia uma
 * conexão do banco durante as chamadas ao SSO, e o pool do app esgotava).
 */
const renewals = new Map<number, { fingerprint: string; promise: Promise<AccessToken> }>();
/** SSO sem resposta na última renovação deste processo: nenhuma nova tentativa até este instante. */
let ssoDownUntil = 0;
/**
 * Sessões em uso por conexão lidas há pouco (`jusbrLaneIds`), para não abrir a sessão guardada a
 * cada consulta; `refused` = a conta está suspensa por recusa (a conexão sai do revezamento).
 */
const laneCache = new Map<number, { fingerprint: string; lanes: number; refused: boolean; until: number }>();
const LANE_CACHE_MS = 15_000;

async function readStored(client: Tx, conn: ConnRef): Promise<StoredSession> {
  const { fingerprint } = conn;
  const row = await client.globalSetting.findUnique({
    where: { key: storageKey(conn.index) },
  });
  const sealed =
    row && typeof row.value === 'object' && row.value !== null
      ? (row.value as { sealed?: unknown }).sealed
      : null;
  if (typeof sealed !== 'string') return emptySession(fingerprint);
  try {
    const stored = decryptJson<StoredSession>(sealed);
    // Outra conta (CPF, senha ou chave trocados no painel): a sessão antiga não vale.
    if (stored?.v !== 1 || stored.fingerprint !== fingerprint)
      return {
        ...emptySession(fingerprint),
        lastTotpStep: stored?.lastTotpStep ?? null,
      };
    return stored;
  } catch (error) {
    logServerFailure('jusbr/session:decrypt', error);
    return emptySession(fingerprint);
  }
}

async function writeStored(client: Tx, conn: ConnRef, state: StoredSession): Promise<void> {
  const value = { sealed: encryptJson(state) };
  const key = storageKey(conn.index);
  await client.globalSetting.upsert({
    where: { key },
    create: { key, value },
    update: { value },
  });
}

/**
 * Um login ou renovação por vez entre todas as instâncias e sessões. A tarefa devolve o erro em vez
 * de lançá-lo: o que ela gravou (tentativa, recusa) precisa sobreviver ao commit.
 */
async function withSessionLock<T>(task: (tx: Tx) => Promise<T | JusbrError>): Promise<T> {
  const result = await db.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${LOCK_KEY}))`;
      return task(tx);
    },
    // A espera inclui a vez de outra instância e, no login, até uma janela TOTP inteira.
    { maxWait: 10_000, timeout: 150_000 },
  );
  if (result instanceof JusbrError) throw result;
  return result;
}

function usable(tokens: LaneTokens, now = Date.now()): boolean {
  return Boolean(tokens.accessToken && tokens.expiresAt - now > REFRESH_MARGIN_MS);
}

function remember(fingerprint: string, lane: number, tokens: LaneTokens): AccessToken {
  if (!tokens.accessToken) throw new JusbrError('SSO_UNAVAILABLE');
  memory.set(lane, { fingerprint, token: tokens.accessToken, expiresAt: tokens.expiresAt });
  return { token: tokens.accessToken, lane };
}

/** Token e a vaga global a que ele pertence (`connectionOfLane` dá a conexão). */
export type AccessToken = { token: string; lane: number };

/** Token guardado que ainda vale pelo menos `FALLBACK_MIN_MS` (uso com o SSO sem resposta). */
function stillValid(tokens: LaneTokens, now = Date.now()): string | null {
  return tokens.accessToken && tokens.expiresAt - now > FALLBACK_MIN_MS ? tokens.accessToken : null;
}

/** Tentativa de login mais recente entre todas as sessões. */
function latestLoginAttempt(state: StoredSession): number {
  return Math.max(
    0,
    ...laneIndexes(JUSBR_TIMING.maxSessionLanes).map((lane) => laneOf(state, lane).lastLoginAttemptAt ?? 0),
  );
}

/**
 * Token de acesso da sessão `lane` (padrão: a primeira) válido por pelo menos 2 min: o guardado, o
 * renovado ou, sem alternativa, um login novo; com o SSO sem resposta, o guardado enquanto ainda
 * vale. `diagnostic` ("Testar" do painel): vale com a integração desligada, ignora a suspensão por
 * recusa, o intervalo entre logins e a espera depois de uma falha do SSO (é a sondagem explícita do
 * administrador).
 */
export async function getAccessToken(
  options: { diagnostic?: boolean; lane?: number } = {},
): Promise<AccessToken> {
  const lane = options.lane ?? 0;
  const conn = await requireConnection(connectionOfLane(lane), {
    allowDisabled: options.diagnostic,
  });
  const now = Date.now();
  const cached = memory.get(lane);
  if (
    !options.diagnostic &&
    cached?.fingerprint === conn.fingerprint &&
    cached.expiresAt - now > REFRESH_MARGIN_MS
  )
    return { token: cached.token, lane };
  const current = await readStored(db, conn);
  const blocked = blockingRefusal(current.refused);
  if (blocked && !options.diagnostic) throw new JusbrError(blocked.code);
  if (current.refused && !blocked) forbiddenRetrying.add(conn.index);
  const tokens = laneOf(current, localLane(lane));
  if (usable(tokens, now)) return remember(conn.fingerprint, lane, tokens);
  if (options.diagnostic) return renew(conn, true, lane);
  if (ssoDownUntil > now) {
    const fallback = stillValid(tokens, now);
    if (fallback) return { token: fallback, lane };
    throw new JusbrError('SSO_UNAVAILABLE');
  }
  const pending = renewals.get(lane);
  if (pending?.fingerprint === conn.fingerprint) return pending.promise;
  const promise = renew(conn, false, lane).finally(() => {
    if (renewals.get(lane)?.promise === promise) renewals.delete(lane);
  });
  renewals.set(lane, { fingerprint: conn.fingerprint, promise });
  return promise;
}

/**
 * Renovação ou login da sessão `lane`, um por vez entre as instâncias (trava do banco). A segunda e
 * a terceira sessão só entram `laneLoginGapMs` depois do último login de qualquer sessão (cada login
 * avisa o titular) e nunca com a conta de volta a uma sessão (`singleLaneSince`).
 */
function renew(conn: Conn, diagnostic: boolean, lane: number): Promise<AccessToken> {
  const local = localLane(lane);
  return withSessionLock<AccessToken>(async (tx) => {
    const state = await readStored(tx, conn);
    const blocked = blockingRefusal(state.refused);
    if (blocked && !diagnostic) return new JusbrError(blocked.code);
    const tokens = laneOf(state, local);
    // Outra instância renovou enquanto esta esperava a vez.
    if (usable(tokens)) return remember(conn.fingerprint, lane, tokens);
    if (tokens.refreshToken && tokens.refreshExpiresAt > Date.now() + 5_000) {
      let renewed: TokenFields | null;
      try {
        renewed = await refresh(tokens.refreshToken);
      } catch (error) {
        if (!(error instanceof JusbrError) || error.code !== 'SSO_UNAVAILABLE') throw error;
        // SSO sem resposta: por 2 min ninguém deste processo repete a renovação (cada uma esperava
        // até 20 s segurando a trava); o token guardado ainda serve enquanto vale.
        ssoDownUntil = Date.now() + SSO_RETRY_MS;
        const fallback = stillValid(tokens);
        return fallback ? { token: fallback, lane } : error;
      }
      if (renewed) {
        const next = { ...withLane(state, local, renewed), refused: null };
        await writeStored(tx, conn, next);
        ssoDownUntil = 0;
        if (state.refused) reportAccount(conn, true);
        return remember(conn.fingerprint, lane, laneOf(next, local));
      }
    }
    return loginLane(tx, conn, state, lane, diagnostic);
  });
}

/**
 * Login da sessão `lane` dentro da trava (`withSessionLock`): o intervalo entre logins, a tentativa
 * e o passo TOTP gravados antes, os tokens e os cookies do SSO (`sso`) depois. Usado na renovação
 * e quando o PJe-JT encontra a sessão do SSO vencida (`renewSsoSession`).
 */
async function loginLane(
  tx: Tx,
  conn: Conn,
  state: StoredSession,
  lane: number,
  diagnostic: boolean,
): Promise<AccessToken | JusbrError> {
  const { account } = conn;
  const local = localLane(lane);
  const tokens = laneOf(state, local);
  // Certificado vencido: o SSO recusaria (e a recusa conta como tentativa errada).
  if (account.method === 'CERTIFICATE' && Date.parse(account.certificate.validTo) <= Date.now())
    return new JusbrError('CERTIFICATE_EXPIRED');
  if (!diagnostic && local > 0 && state.singleLaneSince)
    return new JusbrError('LOGIN_COOLDOWN', undefined, LANE_CACHE_MS);
  const own = tokens.lastLoginAttemptAt ?? 0;
  const shared = local > 0 ? latestLoginAttempt(state) + JUSBR_TIMING.laneLoginGapMs : 0;
  const allowedAt = Math.max(own ? own + LOGIN_COOLDOWN_MS : 0, shared);
  if (!diagnostic && allowedAt > Date.now())
    return new JusbrError('LOGIN_COOLDOWN', undefined, allowedAt - Date.now());
  // A tentativa conta antes do login: uma falha no meio também respeita o intervalo. Ela e o
  // passo TOTP usado são gravados fora da transação (`db`): um erro inesperado ou o tempo
  // esgotado da transação a desfariam, e o login seguinte sairia na hora, talvez com o mesmo
  // código (o Keycloak o recusa, e a recusa suspende a conta).
  let attempt: StoredSession = withLane(state, local, { lastLoginAttemptAt: Date.now() });
  await writeStored(db, conn, attempt);
  try {
    const result = await login(account, state.lastTotpStep, async (step) => {
      attempt = { ...attempt, lastTotpStep: step };
      await writeStored(db, conn, attempt);
    });
    const next: StoredSession = {
      ...withLane(attempt, local, { ...result.tokens, loggedAt: Date.now() }),
      lastTotpStep: result.step ?? attempt.lastTotpStep,
      refused: null,
      sso: result.sso,
    };
    await writeStored(tx, conn, next);
    ssoDownUntil = 0;
    if (state.refused) reportAccount(conn, true);
    return remember(conn.fingerprint, lane, laneOf(next, local));
  } catch (error) {
    if (error instanceof LoginStepError) {
      await writeStored(tx, conn, {
        ...withLane(attempt, local, {
          accessToken: null,
          refreshToken: null,
          expiresAt: 0,
          refreshExpiresAt: 0,
        }),
        lastTotpStep: error.step ?? attempt.lastTotpStep,
        refused: error.code === 'SSO_UNAVAILABLE' ? null : { code: error.code, at: Date.now() },
      });
      if (error.code !== 'SSO_UNAVAILABLE') reportAccount(conn, false, error.code);
      return new JusbrError(error.code);
    }
    if (error instanceof JusbrError) return error;
    throw error;
  }
}

/** Intervalo mínimo entre dois logins pedidos pelo PJe-JT (`renewSsoSession`): cada login avisa o titular. */
const SSO_FORCED_LOGIN_GAP_MS = 60 * 60_000;

/**
 * Sessão do SSO do último login (cookies cifrados na sessão guardada), ou `null` sem login desde a
 * versão que passou a guardá-los. Não faz login.
 */
export async function getSsoSession(): Promise<SsoSession | null> {
  const conn = await requireConnection(0);
  const state = await readStored(db, conn);
  if (blockingRefusal(state.refused)) return null;
  return state.sso ?? null;
}

/**
 * O PJe-JT encontrou a sessão do SSO `staleAt` vencida (o SSO mostrou o formulário de login), ou não
 * há sessão guardada: outra instância já fez login depois dela (devolve a nova) ou, respeitando a
 * recusa da conta, o intervalo entre logins e no máximo um login destes por hora, faz o login da
 * primeira sessão do JUS.BR, que também renova os tokens dela.
 */
export async function renewSsoSession(staleAt: number | null): Promise<SsoSession> {
  const conn = await requireConnection(0);
  return withSessionLock<SsoSession>(async (tx) => {
    const state = await readStored(tx, conn);
    if (state.sso && state.sso.at > (staleAt ?? 0)) return state.sso;
    const blocked = blockingRefusal(state.refused);
    if (blocked) return new JusbrError(blocked.code);
    const gapUntil = (state.ssoForcedAt ?? 0) + SSO_FORCED_LOGIN_GAP_MS;
    if (gapUntil > Date.now()) return new JusbrError('LOGIN_COOLDOWN', undefined, gapUntil - Date.now());
    const marked = { ...state, ssoForcedAt: Date.now() };
    await writeStored(db, conn, marked);
    const result = await loginLane(tx, conn, marked, 0, false);
    if (result instanceof JusbrError) return result;
    const next = await readStored(tx, conn);
    return next.sso ?? new JusbrError('SSO_UNAVAILABLE');
  });
}

/**
 * A sessão `lane` caiu porque outra entrou depois dela: a conta já voltou a uma sessão (as demais
 * não valem mais), ou o login mais recente de outra sessão é posterior ao início desta.
 */
function knockedOut(state: StoredSession, lane: number): boolean {
  if (state.singleLaneSince) return lane !== 0;
  const own = laneOf(state, lane);
  const startedAt = own.loggedAt ?? own.issuedAt ?? 0;
  return laneIndexes(JUSBR_TIMING.maxSessionLanes).some(
    (other) => other !== lane && (laneOf(state, other).loggedAt ?? 0) > startedAt,
  );
}

/**
 * 401 da API com `access`. Com mais de uma sessão no painel, a sessão derrubada pelo login de outra
 * (`knockedOut`) não é recusa da conta: a conta volta a uma sessão (`singleLaneSince`, registrado no
 * log), as demais saem e a consulta repete na primeira (`collapsed`). Fora disso, primeira recusa
 * (`final` falso): descarta o token, e a consulta repete uma vez (a próxima chamada renova ou faz
 * login). Recusa do token novo, na repetição (`final`): a integração fica suspensa por
 * `forbiddenRetryMs` ou até o "Testar" do painel, e a função lança `FORBIDDEN`; se o token veio de
 * renovação, o refresh token sai junto para a tentativa seguinte fazer login (`mustForceLogin`). A
 * idade do token não decide: a renovação de rotina também emite tokens novos.
 */
export async function onUnauthorized(access: AccessToken, final: boolean): Promise<{ collapsed: boolean }> {
  const conn = await requireConnection(connectionOfLane(access.lane), { allowDisabled: true });
  const local = localLane(access.lane);
  memory.delete(access.lane);
  return withSessionLock<{ collapsed: boolean }>(async (tx) => {
    const state = await readStored(tx, conn);
    const own = laneOf(state, local);
    const drop: Partial<LaneTokens> =
      own.accessToken === access.token ? { accessToken: null, expiresAt: 0 } : {};
    if (conn.sessionLanes > 1 && knockedOut(state, local)) {
      const first = state.singleLaneSince == null;
      await writeStored(tx, conn, {
        ...withLane(state, local, drop),
        lanes: {},
        singleLaneSince: state.singleLaneSince ?? Date.now(),
      });
      forgetConnection(conn.index);
      if (first)
        logServerFailure('jusbr/session:single-lane', undefined, { lane: local, connection: conn.index + 1 });
      return { collapsed: true };
    }
    if (!final) {
      // Trocado por outra instância enquanto este pedido esperava: a repetição já usa o novo.
      if (drop.accessToken === null) await writeStored(tx, conn, withLane(state, local, drop));
      return { collapsed: false };
    }
    const now = Date.now();
    const forced = own.accessToken === access.token && mustForceLogin(own, now);
    await writeStored(tx, conn, {
      ...withLane(state, local, {
        accessToken: null,
        expiresAt: 0,
        ...(forced ? { refreshToken: null, refreshExpiresAt: 0, forcedLoginAt: now } : {}),
      }),
      refused: { code: 'FORBIDDEN', at: now },
    });
    if (forced) logServerFailure('jusbr/session:forced-login', undefined, { connection: conn.index + 1 });
    reportAccount(conn, false, 'FORBIDDEN');
    return new JusbrError('FORBIDDEN');
  });
}

/** Revezamento entre as conexões neste processo: cada consulta começa por uma conexão diferente. */
let rotation = 0;

/**
 * Vagas (números globais) que as consultas podem usar agora, na ordem de preferência. Cada conexão
 * entra com as sessões em uso dela (as do painel, ou uma depois que o login de uma derrubou outra);
 * a conexão suspensa por recusa sai do revezamento. Com duas conexões, a ordem alterna a cada
 * chamada (`[0, 10, 1, 11…]`, depois `[10, 0, 11, 1…]`): as consultas se dividem entre as contas, e
 * as sessões extras de cada uma só entram com consultas simultâneas. Sem conexão disponível, a
 * primeira vaga (a consulta mostra a recusa). Lido da sessão guardada no máximo a cada 15 s.
 */
export async function jusbrLaneIds(): Promise<number[]> {
  const config = await getJusbrConfig();
  if (!config.account) return [0];
  const now = Date.now();
  const open: { index: number; lanes: number }[] = [];
  for (const [index, account] of config.accounts.entries()) {
    if (!account) continue;
    let cached = laneCache.get(index);
    if (!(cached?.fingerprint === account.fingerprint && cached.until > now)) {
      const state = await readStored(db, { index, fingerprint: account.fingerprint });
      cached = {
        fingerprint: account.fingerprint,
        lanes: activeLanes(config.sessionLanes, state),
        refused: Boolean(blockingRefusal(state.refused, now)),
        until: now + LANE_CACHE_MS,
      };
      laneCache.set(index, cached);
    }
    if (!cached.refused) open.push({ index, lanes: Math.min(cached.lanes, config.sessionLanes) });
  }
  if (!open.length) return [0];
  const start = rotation++ % open.length;
  const order = [...open.slice(start), ...open.slice(0, start)];
  const ids: number[] = [];
  for (let local = 0; local < JUSBR_TIMING.maxSessionLanes; local++)
    for (const conn of order) if (local < conn.lanes) ids.push(conn.index * LANE_STRIDE + local);
  return ids;
}

/** Quantas vagas as consultas podem usar agora (todas as conexões). */
export async function jusbrLaneCount(): Promise<number> {
  return (await jusbrLaneIds()).length;
}

/**
 * Conta salva de novo sem mudanças: retira a suspensão por recusa (as mensagens do painel pedem
 * para salvar) e a volta a uma sessão, mantendo os tokens e o intervalo entre logins.
 * `fingerprint` é o da conta salva.
 */
export async function clearJusbrRefusal(fingerprint: string, index = 0): Promise<void> {
  laneCache.delete(index);
  const conn = { index, fingerprint };
  await withSessionLock<void>(async (tx) => {
    const state = await readStored(tx, conn);
    if (state.refused || state.singleLaneSince)
      await writeStored(tx, conn, { ...state, refused: null, singleLaneSince: null });
  });
}

/**
 * Resposta 2xx da API depois de uma suspensão `FORBIDDEN` vencida (`blockingRefusal`): a conta voltou
 * a responder, e a recusa sai sem precisar do "Testar" do painel. Sem nova tentativa em curso, nada
 * é lido nem gravado.
 */
export async function noteJusbrSuccess(lane = 0): Promise<void> {
  const index = connectionOfLane(lane);
  if (!forbiddenRetrying.has(index)) return;
  forbiddenRetrying.delete(index);
  const conn = await requireConnection(index, { allowDisabled: true });
  await withSessionLock<void>(async (tx) => {
    const state = await readStored(tx, conn);
    if (state.refused?.code === 'FORBIDDEN') {
      await writeStored(tx, conn, { ...state, refused: null });
      logServerFailure('jusbr/session:forbidden-recovered', undefined, { connection: index + 1 });
      reportAccount(conn, true);
    }
  });
}

/**
 * Esquece a sessão da conexão `index` (outra conta salva nela ou a conexão removida), ou de todas
 * sem `index` (credenciais removidas).
 */
export async function clearJusbrSession(index?: number): Promise<void> {
  if (index === undefined) forgetJusbrToken();
  else forgetConnection(index);
  const keys =
    index === undefined
      ? Array.from({ length: JUSBR_TIMING.maxConnections }, (_, i) => storageKey(i))
      : [storageKey(index)];
  await db.globalSetting.deleteMany({ where: { key: { in: keys } } });
}

/** Só o descarte em memória (reinício do serviço sem perder o login). */
export function forgetJusbrToken(): void {
  memory.clear();
  ssoDownUntil = 0;
  laneCache.clear();
}

/** O refresh token da sessão `lane` vence logo (`KEEP_ALIVE_AHEAD_MS`) e ainda pode ser usado. */
function keepAliveDue(state: StoredSession, lane: number, now: number): boolean {
  const tokens = laneOf(state, lane);
  if (blockingRefusal(state.refused, now) || !tokens.refreshToken || tokens.refreshExpiresAt <= now + 5_000)
    return false;
  const lifetime = tokens.refreshExpiresAt - (tokens.issuedAt ?? now);
  return tokens.refreshExpiresAt - now < Math.min(KEEP_ALIVE_AHEAD_MS, Math.max(60_000, lifetime / 3));
}

/**
 * Mantém vivas as sessões do SSO em uso nas pausas entre consultas: com a integração ligada e o
 * refresh token perto de vencer, renova pela trava de sempre (outra instância que já renovou
 * dispensa o pedido). Nunca faz login: sem refresh token, com ele recusado ou com a conta suspensa,
 * a próxima consulta decide (`getAccessToken`, com o intervalo entre logins). SSO sem resposta:
 * tenta no próximo ciclo, enquanto o refresh token valer.
 */
export async function keepJusbrSessionAlive(): Promise<void> {
  let config: Awaited<ReturnType<typeof requireJusbrAccount>>;
  try {
    config = await requireJusbrAccount();
  } catch (error) {
    if (error instanceof JusbrError) return;
    throw error;
  }
  for (const [index, account] of config.accounts.entries()) {
    if (account) await keepConnectionAlive({ index, fingerprint: account.fingerprint, account, sessionLanes: config.sessionLanes });
  }
}

async function keepConnectionAlive(conn: Conn): Promise<void> {
  const initial = await readStored(db, conn);
  const due = laneIndexes(activeLanes(conn.sessionLanes, initial)).filter((lane) =>
    keepAliveDue(initial, lane, Date.now()),
  );
  if (!due.length) return;
  await withSessionLock<void>(async (tx) => {
    let state = await readStored(tx, conn);
    for (const lane of due) {
      const tokens = laneOf(state, lane);
      if (!keepAliveDue(state, lane, Date.now()) || !tokens.refreshToken) continue;
      let renewed: TokenFields | null;
      try {
        renewed = await refresh(tokens.refreshToken);
      } catch (error) {
        if (error instanceof JusbrError && error.code === 'SSO_UNAVAILABLE') return;
        throw error;
      }
      if (!renewed) {
        // Sessão do SSO encerrada: o access token guardado ainda serve enquanto vale.
        state = withLane(state, lane, { refreshToken: null, refreshExpiresAt: 0 });
        await writeStored(tx, conn, state);
        continue;
      }
      state = { ...withLane(state, lane, renewed), refused: null };
      await writeStored(tx, conn, state);
      remember(conn.fingerprint, conn.index * LANE_STRIDE + lane, laneOf(state, lane));
    }
  });
}

/** Situação de uma conexão no painel, sem tokens. */
export type JusbrConnectionStatus = {
  /** 1 ou 2. */
  connection: number;
  configured: boolean;
  loggedIn: boolean;
  expiresAt: string | null;
  refused: Refusal['code'] | null;
  /** Sessões com login válido entre as em uso, e as escolhidas no painel. */
  sessions: number;
  sessionLanes: number;
  /** A conta voltou a uma sessão porque o login de uma derrubou outra. */
  singleLaneSince: string | null;
  /** Último login concluído em qualquer sessão da conexão. */
  loggedAt: string | null;
};

function connectionStatus(index: number, state: StoredSession | null, sessionLanes: number): JusbrConnectionStatus {
  if (!state)
    return {
      connection: index + 1,
      configured: false,
      loggedIn: false,
      expiresAt: null,
      refused: null,
      sessions: 0,
      sessionLanes,
      singleLaneSince: null,
      loggedAt: null,
    };
  const now = Date.now();
  const first = laneOf(state, 0);
  const valid = first.refreshExpiresAt > now;
  const lanes = laneIndexes(activeLanes(sessionLanes, state));
  const loggedAt = Math.max(0, ...lanes.map((lane) => laneOf(state, lane).loggedAt ?? 0));
  return {
    connection: index + 1,
    configured: true,
    loggedIn: valid,
    expiresAt: valid ? new Date(first.refreshExpiresAt).toISOString() : null,
    refused: state.refused?.code ?? null,
    sessions: lanes.filter((lane) => laneOf(state, lane).refreshExpiresAt > now).length,
    sessionLanes,
    singleLaneSince: state.singleLaneSince ? new Date(state.singleLaneSince).toISOString() : null,
    loggedAt: loggedAt ? new Date(loggedAt).toISOString() : null,
  };
}

/**
 * Situação para o card do painel, sem tokens: os campos de cima são da conexão 1 (a que decide a
 * suspensão do serviço e abre a sessão do SSO dos TRTs); `connections` traz as duas.
 */
export async function jusbrSessionStatus(): Promise<
  Omit<JusbrConnectionStatus, 'connection' | 'configured' | 'loggedAt'> & {
    /** Login que abriu a sessão do SSO usada pelos TRTs (`sso`), se guardada. */
    ssoSince: string | null;
    connections: JusbrConnectionStatus[];
  }
> {
  const config = await requireJusbrAccount({ allowDisabled: true }).catch(() => null);
  const states = await Promise.all(
    Array.from({ length: JUSBR_TIMING.maxConnections }, (_, index) => {
      const account = config?.accounts[index];
      return account ? readStored(db, { index, fingerprint: account.fingerprint }) : Promise.resolve(null);
    }),
  );
  const sessionLanes = config?.sessionLanes ?? 1;
  const connections = states.map((state, index) => connectionStatus(index, state, sessionLanes));
  const { connection: _c, configured: _k, loggedAt: _l, ...first } = connections[0];
  return {
    ...first,
    sessions: config ? first.sessions : 0,
    ssoSince: states[0]?.sso ? new Date(states[0].sso.at).toISOString() : null,
    connections,
  };
}

// ---------- Tokens ----------

type TokenFields = Pick<
  StoredSession,
  'accessToken' | 'refreshToken' | 'expiresAt' | 'refreshExpiresAt' | 'issuedAt'
>;

function readTokens(value: unknown, previousRefresh: string | null): TokenFields {
  const data = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  const access = data.access_token;
  if (typeof access !== 'string' || !access) throw new JusbrError('SSO_UNAVAILABLE');
  const now = Date.now();
  const expiresIn = Number(data.expires_in);
  const refreshIn = Number(data.refresh_expires_in);
  const refreshToken =
    typeof data.refresh_token === 'string' && data.refresh_token ? data.refresh_token : previousRefresh;
  return {
    accessToken: access,
    // O Keycloak pode rotacionar o refresh token; sem um novo, o anterior segue valendo.
    refreshToken,
    expiresAt: now + (Number.isFinite(expiresIn) ? expiresIn : 300) * 1000,
    // 0 = "sem prazo próprio" (sessão offline): vale como o access token mais uma margem.
    refreshExpiresAt: refreshToken
      ? now +
        (Number.isFinite(refreshIn) && refreshIn > 0
          ? refreshIn
          : Number.isFinite(expiresIn)
            ? expiresIn
            : 300) *
          1000
      : 0,
    issuedAt: now,
  };
}

async function postToken(body: URLSearchParams): Promise<Response> {
  try {
    return await fetch(`${SSO_OIDC}/token`, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
        Origin: PORTAL_ORIGIN,
        'User-Agent': BROWSER_USER_AGENT,
      },
      body,
      signal: AbortSignal.timeout(SSO_TIMEOUT_MS),
    });
  } catch {
    throw new JusbrError('SSO_UNAVAILABLE');
  }
}

/** Renovação: `null` quando o SSO recusa o refresh token (sessão encerrada; precisa de login). */
async function refresh(refreshToken: string): Promise<TokenFields | null> {
  const response = await postToken(
    new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: CLIENT_ID,
      refresh_token: refreshToken,
    }),
  );
  if (response.status === 400 || response.status === 401) {
    await response.body?.cancel().catch(() => undefined);
    return null;
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw new JusbrError('SSO_UNAVAILABLE');
  }
  return readTokens(await readLimitedJson<unknown>(response, MAX_JSON_BYTES).catch(() => null), refreshToken);
}

// ---------- Login pelo formulário ----------

/** Falha de um passo do login (sem a mensagem do SSO, que pode ecoar dados da conta). */
class LoginStepError extends Error {
  constructor(
    readonly code: Exclude<RefusalCode, 'FORBIDDEN'> | 'SSO_UNAVAILABLE',
    readonly step: number | null = null,
  ) {
    super(code);
    this.name = 'LoginStepError';
  }
}

type FormInput = { name: string; type: string; value: string };
type Form = { action: URL; inputs: FormInput[] };

function decodeEntities(value: string): string {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

function attribute(tag: string, name: string): string | null {
  const match = tag.match(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i'));
  return match ? decodeEntities(match[1] ?? match[2] ?? '') : null;
}

/** Formulários da página do SSO (só os que enviam para o próprio SSO, em HTTPS). */
function parseForms(html: string, base: URL): Form[] {
  const forms: Form[] = [];
  for (const match of html.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi)) {
    const action = attribute(`<form ${match[1]}>`, 'action');
    if (!action) continue;
    let url: URL;
    try {
      url = new URL(action, base);
    } catch {
      continue;
    }
    if (url.origin !== SSO_ORIGIN) continue;
    const inputs: FormInput[] = [];
    for (const input of match[2].matchAll(/<input\b[^>]*>/gi)) {
      const name = attribute(input[0], 'name');
      if (!name) continue;
      inputs.push({
        name,
        type: (attribute(input[0], 'type') ?? 'text').toLowerCase(),
        value: attribute(input[0], 'value') ?? '',
      });
    }
    forms.push({ action: url, inputs });
  }
  return forms;
}

const OTP_FIELD = /^(otp|totp|txtAcessoCodigo|codigo)$/i;
/** Campo do formulário de login preenchido depois da assinatura do PJeOffice. */
const CERTIFICATE_FIELD = 'pjeoffice-code';

/**
 * Cookies do SSO desta tentativa de login, só enviados ao próprio SSO. Os do login concluído ficam
 * cifrados na sessão guardada (`sso`), para o PJe-JT dos TRTs entrar na mesma sessão do SSO.
 */
class CookieJar {
  private readonly cookies = new Map<string, string>();
  store(response: Response): void {
    for (const line of response.headers.getSetCookie()) {
      const pair = line.split(';')[0];
      const at = pair.indexOf('=');
      if (at <= 0) continue;
      const name = pair.slice(0, at).trim();
      const value = pair.slice(at + 1).trim();
      if (value) this.cookies.set(name, value);
      else this.cookies.delete(name);
    }
  }
  header(): string {
    return [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
  }
  export(): Record<string, string> {
    return Object.fromEntries(this.cookies);
  }
}

async function ssoFetch(
  jar: CookieJar,
  url: URL,
  init: { method?: 'GET' | 'POST'; body?: URLSearchParams; referer?: string },
): Promise<Response> {
  if (url.origin !== SSO_ORIGIN) throw new LoginStepError('SSO_UNAVAILABLE');
  let response: Response;
  try {
    response = await fetch(url, {
      method: init.method ?? 'GET',
      redirect: 'manual',
      headers: {
        'User-Agent': BROWSER_USER_AGENT,
        Accept: 'text/html,application/xhtml+xml',
        'Accept-Language': 'pt-BR,pt;q=0.9',
        ...(init.body ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
        ...(init.referer ? { Referer: init.referer } : {}),
        ...(jar.header() ? { Cookie: jar.header() } : {}),
      },
      body: init.body,
      signal: AbortSignal.timeout(SSO_TIMEOUT_MS),
    });
  } catch {
    throw new LoginStepError('SSO_UNAVAILABLE');
  }
  jar.store(response);
  return response;
}

async function readPage(response: Response): Promise<string> {
  try {
    return await readLimitedText(response, MAX_HTML_BYTES);
  } catch {
    throw new LoginStepError('SSO_UNAVAILABLE');
  }
}

/** Diferença do relógio do SSO (cabeçalho `Date`) para o deste servidor, em ms. */
function clockSkew(response: Response): number {
  const date = Date.parse(response.headers.get('date') ?? '');
  if (!Number.isFinite(date)) return 0;
  const skew = date - Date.now();
  // Com precisão de segundos e latência de rede, só diferenças grandes valem a correção.
  return Math.abs(skew) > 5_000 ? skew : 0;
}

/** Espera a janela TOTP seguinte quando a atual já foi usada ou está acabando. */
async function nextTotpStep(lastStep: number | null, skew: number): Promise<number> {
  const serverNow = () => Date.now() + skew;
  if (totpStep(serverNow()) === lastStep || msUntilNextStep(serverNow()) < TOTP_EDGE_MS)
    await new Promise((resolve) => setTimeout(resolve, msUntilNextStep(serverNow()) + 500));
  const step = totpStep(serverNow());
  if (step === lastStep) await new Promise((resolve) => setTimeout(resolve, TOTP_STEP_SECONDS * 1000));
  return totpStep(serverNow());
}

function hiddenFields(form: Form): URLSearchParams {
  const body = new URLSearchParams();
  for (const input of form.inputs) if (input.type === 'hidden') body.set(input.name, input.value);
  return body;
}

function codeFrom(location: string | null, state: string): string | null {
  if (!location) return null;
  let url: URL;
  try {
    url = new URL(location);
  } catch {
    return null;
  }
  if (url.origin !== PORTAL_ORIGIN) return null;
  const params = new URLSearchParams(url.hash.replace(/^#/, ''));
  if (params.get('state') !== state) return null;
  return params.get('code');
}

/**
 * Página do SSO depois de um pedido: segue o redirecionamento dentro do SSO (até 3) e devolve o
 * `code` (fim do login) ou o HTML do próximo passo. Redirecionamento para fora do SSO depois do
 * envio dos dados (`submitted`) é pedido de ação na conta; antes dele (página de manutenção), só
 * indisponibilidade, sem suspender o login.
 */
async function settle(
  jar: CookieJar,
  response: Response,
  state: string,
  submitted: boolean,
): Promise<{ code: string } | { html: string; url: URL }> {
  let current = response;
  let url = new URL(current.url || SSO_ORIGIN);
  for (let hop = 0; hop < 4; hop++) {
    if (current.status >= 300 && current.status < 400) {
      const location = current.headers.get('location');
      await current.body?.cancel().catch(() => undefined);
      const code = codeFrom(location, state);
      if (code) return { code };
      if (!location) throw new LoginStepError('SSO_UNAVAILABLE');
      const next = new URL(location, url);
      if (next.origin !== SSO_ORIGIN)
        throw new LoginStepError(submitted ? 'ACTION_REQUIRED' : 'SSO_UNAVAILABLE');
      url = next;
      current = await ssoFetch(jar, next, {});
      continue;
    }
    if (current.status !== 200) {
      await current.body?.cancel().catch(() => undefined);
      throw new LoginStepError('SSO_UNAVAILABLE');
    }
    return { html: await readPage(current), url };
  }
  throw new LoginStepError('SSO_UNAVAILABLE');
}

/** Desafio do botão "Seu certificado digital": `autenticar('<codigoSeguranca>', '<mensagem>')`. */
function certificateChallenge(html: string, form: Form): string | null {
  const match = html.match(/autenticar\(\s*(['"])([^'"]*)\1\s*,\s*(['"])([^'"]*)\3\s*\)/);
  const message = match ? decodeEntities(match[4]) : '';
  if (message) return message;
  // Reserva: versões do tema que preenchem o campo `phrase` com o desafio.
  return form.inputs.find((input) => input.name === 'phrase')?.value || null;
}

/**
 * Entrega a assinatura do desafio ao SSO, como o PJeOffice: o SSO guarda o certificado validado
 * sob o `uuid`, que o formulário de login envia em seguida.
 */
async function sendCertificate(
  jar: CookieJar,
  account: Extract<JusbrAccount, { method: 'CERTIFICATE' }>,
  message: string,
  uuid: string,
): Promise<void> {
  let response: Response;
  try {
    response = await fetch(SSO_CERTIFICATE_ENDPOINT, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/plain, */*',
        'User-Agent': BROWSER_USER_AGENT,
        // Os cookies da tentativa mantêm a mesma instância do SSO atrás do balanceador.
        ...(jar.header() ? { Cookie: jar.header() } : {}),
      },
      body: JSON.stringify({
        certChain: account.certChain,
        uuid,
        mensagem: message,
        assinatura: signChallenge(account.privateKey, message),
      }),
      signal: AbortSignal.timeout(SSO_TIMEOUT_MS),
    });
  } catch {
    throw new LoginStepError('SSO_UNAVAILABLE');
  }
  jar.store(response);
  await response.body?.cancel().catch(() => undefined);
  if (response.ok) return;
  if (response.status === 429 || response.status >= 502) throw new LoginStepError('SSO_UNAVAILABLE');
  // 4xx ou 500 do recurso: cadeia, assinatura ou titular recusados.
  throw new LoginStepError('CERTIFICATE_REFUSED');
}

/**
 * Login completo: devolve os tokens e o passo TOTP usado. `onStep` grava o passo antes de o código
 * sair, para ele nunca ser reenviado.
 */
async function login(
  account: JusbrAccount,
  lastStep: number | null,
  onStep: (step: number) => Promise<void>,
): Promise<{ tokens: TokenFields; step: number | null; sso: SsoSession }> {
  const jar = new CookieJar();
  const verifier = randomBytes(48).toString('base64url');
  const state = randomBytes(16).toString('hex');
  const auth = new URL(`${SSO_OIDC}/auth`);
  auth.search = new URLSearchParams({
    client_id: CLIENT_ID,
    redirect_uri: REDIRECT_URI,
    state,
    nonce: randomBytes(16).toString('hex'),
    response_mode: 'fragment',
    response_type: 'code',
    scope: 'openid',
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
  }).toString();

  const first = await ssoFetch(jar, auth, {});
  const skew = clockSkew(first);
  let page = await settle(jar, first, state, false);
  let step: number | null = null;
  let sentAccount = false;
  for (let round = 0; round < 4 && !('code' in page); round++) {
    const form = parseForms(page.html, page.url).find((candidate) =>
      candidate.inputs.some(
        (input) =>
          input.name === 'password' ||
          input.name === CERTIFICATE_FIELD ||
          (input.type !== 'hidden' && OTP_FIELD.test(input.name)),
      ),
    );
    // Sem formulário conhecido depois do envio dos dados: o SSO pede uma ação na conta. Antes de
    // qualquer envio (página de manutenção ou bloqueio na frente do SSO), só indisponibilidade:
    // nada foi tentado com a conta, e o intervalo entre logins já basta.
    if (!form)
      throw new LoginStepError(sentAccount || step !== null ? 'ACTION_REQUIRED' : 'SSO_UNAVAILABLE', step);
    const body = hiddenFields(form);
    const otp = form.inputs.find((input) => input.type !== 'hidden' && OTP_FIELD.test(input.name));
    const loginForm = form.inputs.some(
      (input) => input.name === 'password' || input.name === CERTIFICATE_FIELD,
    );
    if (loginForm && !otp) {
      // O formulário de login de novo: o SSO recusou o CPF e a senha, ou o certificado.
      if (sentAccount)
        throw new LoginStepError(
          account.method === 'CERTIFICATE' ? 'CERTIFICATE_REFUSED' : 'LOGIN_REFUSED',
          step,
        );
      sentAccount = true;
      if (account.method === 'CERTIFICATE') {
        const message = certificateChallenge(page.html, form);
        // Sem o desafio a página mudou: não é recusa da conta (vale o intervalo entre logins).
        if (!message) throw new LoginStepError('SSO_UNAVAILABLE', step);
        const uuid = randomUUID();
        await sendCertificate(jar, account, message, uuid);
        // Como o `form.submit()` da página: campos visíveis vazios, sem o botão "Entrar".
        for (const input of form.inputs)
          if (input.type === 'text' || input.type === 'password') body.set(input.name, '');
        body.set(CERTIFICATE_FIELD, uuid);
      } else {
        body.set('username', account.cpf);
        body.set('password', account.password);
        if (form.inputs.some((input) => input.name === 'credentialId')) body.set('credentialId', '');
      }
    } else if (otp) {
      // O formulário do código de novo: o SSO recusou o código TOTP.
      if (step !== null) throw new LoginStepError('LOGIN_REFUSED', step);
      // Certificado sem chave TOTP cadastrada: o SSO exige o segundo fator desta conta.
      if (!account.totpSecret) throw new LoginStepError('TOTP_REQUIRED');
      step = await nextTotpStep(lastStep, skew);
      await onStep(step);
      body.set(otp.name, totpCode(account.totpSecret, step));
      const submit = form.inputs.find((input) => input.type === 'submit' && input.name === 'login');
      if (submit) body.set(submit.name, submit.value);
    }
    const response = await ssoFetch(jar, form.action, {
      method: 'POST',
      body,
      referer: page.url.toString(),
    });
    page = await settle(jar, response, state, true);
  }
  if (!('code' in page)) throw new LoginStepError('ACTION_REQUIRED', step);

  const token = await postToken(
    new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: CLIENT_ID,
      code: page.code,
      redirect_uri: REDIRECT_URI,
      code_verifier: verifier,
    }),
  );
  if (!token.ok) {
    await token.body?.cancel().catch(() => undefined);
    throw new LoginStepError('SSO_UNAVAILABLE', step);
  }
  return {
    tokens: readTokens(await readLimitedJson<unknown>(token, MAX_JSON_BYTES).catch(() => null), null),
    step,
    sso: { cookies: jar.export(), at: Date.now() },
  };
}
