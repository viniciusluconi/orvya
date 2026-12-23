import { ProxyAgent } from 'undici';
import type { FetchLike } from './session';

/**
 * Saídas alternativas dos tribunais (03/12/2026): VMs pequenas da AWS em São Paulo (Lightsail
 * `orvya-trt-proxy` e `orvya-trt-proxy-2`, tinyproxy só com o IP da produção, senha e hosts
 * `*.jus.br`). O HTTPS vai num túnel CONNECT, cifrado de ponta a ponta: a VM não vê cookies, tokens
 * nem dados. Sem as variáveis, tudo sai direto, como antes.
 *
 * - `COURT_PROXY_URLS` (ou o antigo `COURT_PROXY_URL`): as VMs, separadas por vírgula.
 * - `COURT_PROXY_HOSTS`: hosts que sempre saem por uma VM (o AWS WAF de seis TRTs recusa o IP da
 *   produção). Cada host fica numa VM fixa (afinidade pelo nome do host), porque parte dos portais
 *   amarra a sessão ao IP; se essa VM cair, o host passa à seguinte.
 * - Reserva automática (`COURT_PROXY_FALLBACK`, ligada por padrão): um host `*.jus.br` que recusa a
 *   saída direta (403 ou falha ao conectar) é tentado uma vez por uma VM. Se a VM passar, o host
 *   segue por ela por `STICKY_MS` e depois volta a tentar direto; se a VM também for recusada, não há
 *   nova tentativa por ela por `NO_HELP_MS`. 429 nunca é desviado: o limite do tribunal vale para o
 *   Orvya inteiro, qualquer que seja o IP, e o ritmo de cada tribunal (`limiter.ts`) já conta todas
 *   as saídas juntas.
 * - Recusa do IP de uma VM (403 do tribunal por ela): o pedido vai à VM seguinte e o host deixa a
 *   VM recusada para o fim da fila por `EXIT_REFUSED_MS`. 429 não troca de VM (é o limite do
 *   tribunal, não do IP).
 * - Saúde: três falhas seguidas tiram a VM de uso por `EXIT_DOWN_MS`; o painel (`egressStatus`)
 *   mostra cada VM com uma sondagem leve, guardada por um minuto.
 *
 * O `undici` é o mesmo 6.29.1 que o Node 22 do engine traz no `fetch` nativo (o `dispatcher` de
 * outra versão não é aceito com segurança pelo `fetch` global).
 */

const STICKY_MS = 30 * 60_000;
const NO_HELP_MS = 30 * 60_000;
const EXIT_DOWN_MS = 2 * 60_000;
const EXIT_REFUSED_MS = 30 * 60_000;
const EXIT_FAILURES = 3;
const PROBE_TTL_MS = 60_000;
const PROBE_URL = 'https://www.cnj.jus.br/';
/** Hosts que o filtro das VMs aceita (`/etc/tinyproxy/filter`). */
const EXIT_HOST = /(^|\.)jus\.br$/i;
/** Conexão cortada no meio: o pedido pode ter chegado ao tribunal. */
const CUT_ERRORS = new Set(['UND_ERR_SOCKET', 'ECONNRESET']);
/** Erros de conexão que valem outra saída (`mayResend`). */
const CONNECT_ERRORS = new Set([
  'ECONNREFUSED',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'EAI_AGAIN',
  'UND_ERR_CONNECT_TIMEOUT',
  ...CUT_ERRORS,
]);

type Exit = {
  name: string;
  host: string;
  agent: ProxyAgent;
  failures: number;
  downUntil: number;
  lastOkAt: number | null;
  lastError: string | null;
  requests: number;
  fallbacks: number;
  /** 403 do tribunal por esta VM que levaram o pedido à VM seguinte. */
  refusals: number;
  probe: { at: number; ok: boolean; ms: number | null; message: string } | null;
};

function splitList(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

const EXITS: Exit[] = splitList(process.env.COURT_PROXY_URLS || process.env.COURT_PROXY_URL).flatMap(
  (uri, index) => {
    try {
      return [
        {
          name: `VM ${index + 1}`,
          host: new URL(uri).hostname,
          agent: new ProxyAgent({ uri, connect: { timeout: 15_000 } }),
          failures: 0,
          downUntil: 0,
          lastOkAt: null,
          lastError: null,
          requests: 0,
          fallbacks: 0,
          refusals: 0,
          probe: null,
        },
      ];
    } catch {
      return [];
    }
  },
);
const FORCED_HOSTS = new Set(splitList(process.env.COURT_PROXY_HOSTS).map((host) => host.toLowerCase()));
const FALLBACK = EXITS.length > 0 && process.env.COURT_PROXY_FALLBACK?.trim().toLowerCase() !== 'off';

/** Hosts que passaram pela VM depois de recusar a saída direta → até quando seguem por ela. */
const sticky = new Map<string, number>();
/** Hosts em que a VM também foi recusada → até quando não se tenta de novo por ela. */
const noHelp = new Map<string, number>();
/** `host|VM` em que o tribunal recusou o IP da VM → até quando a VM fica no fim da fila do host. */
const refusedExit = new Map<string, number>();
const refusalKey = (host: string, exit: Exit) => `${host}|${exit.name}`;

function hostHash(host: string): number {
  let hash = 0;
  for (const char of host) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return hash;
}

/**
 * VMs na ordem de preferência do host: a da afinidade primeiro; as que o tribunal recusou há pouco
 * depois; as fora de uso por último.
 */
function exitsFor(host: string): Exit[] {
  if (!EXITS.length) return [];
  const start = hostHash(host) % EXITS.length;
  const ordered = EXITS.map((_, index) => EXITS[(start + index) % EXITS.length]);
  const now = Date.now();
  const rank = (exit: Exit) =>
    exit.downUntil > now ? 2 : (refusedExit.get(refusalKey(host, exit)) ?? 0) > now ? 1 : 0;
  return ordered
    .map((exit, index) => ({ exit, index, rank: rank(exit) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map(({ exit }) => exit);
}

function errorCode(error: unknown): string {
  const cause = (error as { cause?: { code?: string; message?: string } })?.cause;
  return cause?.code ?? (error as { code?: string })?.code ?? (error as Error)?.name ?? 'ERROR';
}

function isConnectFailure(error: unknown): boolean {
  if ((error as Error)?.name === 'AbortError' || (error as Error)?.name === 'TimeoutError') return false;
  const code = errorCode(error);
  if (CONNECT_ERRORS.has(code)) return true;
  // Recusa do túnel pelo proxy (filtro, senha ou VM fora do ar): "Proxy response (403) !== 200".
  const message = String((error as { cause?: { message?: string } })?.cause?.message ?? (error as Error)?.message);
  return /Proxy response|tunnel/i.test(message);
}

const isRead = (init: RequestInit) => (init.method ?? 'GET').toUpperCase() === 'GET';

/**
 * O pedido pode ir por outra saída: não chegou ao tribunal ou, com a conexão cortada no meio, é só leitura. Um POST que
 * pode ter chegado (senha, código do segundo fator, formulário com CAPTCHA pago) nunca se repete.
 */
function mayResend(error: unknown, init: RequestInit): boolean {
  if (!isConnectFailure(error)) return false;
  if (!CUT_ERRORS.has(errorCode(error)) || isRead(init)) return true;
  const message = String((error as { cause?: { message?: string } }).cause?.message ?? '');
  return /before secure TLS connection/i.test(message);
}

function markOk(exit: Exit) {
  exit.failures = 0;
  exit.downUntil = 0;
  exit.lastOkAt = Date.now();
}

function markFailure(exit: Exit, error: unknown) {
  exit.lastError = errorCode(error);
  exit.failures += 1;
  if (exit.failures >= EXIT_FAILURES) {
    exit.downUntil = Date.now() + EXIT_DOWN_MS;
    exit.failures = 0;
  }
}

/** O corpo pode ser enviado de novo (texto, formulário, bytes); stream não. */
function replayable(init: RequestInit): boolean {
  const body = init.body;
  return body == null || typeof body === 'string' || body instanceof URLSearchParams || body instanceof FormData ||
    body instanceof ArrayBuffer || ArrayBuffer.isView(body) || body instanceof Blob;
}

async function viaExit(exit: Exit, input: URL, init: RequestInit): Promise<Response> {
  exit.requests += 1;
  try {
    const response = await fetch(input, { ...init, dispatcher: exit.agent } as RequestInit);
    markOk(exit);
    return response;
  } catch (error) {
    if (isConnectFailure(error)) markFailure(exit, error);
    throw error;
  }
}

/**
 * Pelas VMs na ordem do host: falha de conexão numa (`mayResend`) ou 403 do tribunal pelo IP
 * dela passa à seguinte; a última resposta volta como veio.
 */
async function throughExits(input: URL, init: RequestInit): Promise<Response> {
  const host = input.hostname.toLowerCase();
  const exits = exitsFor(host);
  let last: unknown = null;
  for (const [index, exit] of exits.entries()) {
    try {
      const response = await viaExit(exit, input, init);
      const next = index < exits.length - 1 && !init.signal?.aborted && replayable(init);
      if (response.status === 403 && next) {
        refusedExit.set(refusalKey(host, exit), Date.now() + EXIT_REFUSED_MS);
        exit.refusals += 1;
        await response.body?.cancel().catch(() => undefined);
        continue;
      }
      if (response.status !== 403) refusedExit.delete(refusalKey(host, exit));
      return response;
    } catch (error) {
      last = error;
      if (init.signal?.aborted || !mayResend(error, init) || index === exits.length - 1 || !replayable(init))
        throw error;
    }
  }
  throw last;
}

/** O host sai sempre por uma VM. */
export function usesCourtProxy(hostname: string): boolean {
  return EXITS.length > 0 && FORCED_HOSTS.has(hostname.toLowerCase());
}

/**
 * `fetch` dos tribunais: pelas VMs nos hosts configurados; nos demais, direto, com a VM como reserva
 * quando o tribunal recusa a saída direta.
 */
export const courtFetch: FetchLike = async (input, init) => {
  const host = input.hostname.toLowerCase();
  if (usesCourtProxy(host)) return throughExits(input, init);
  const canFallBack = FALLBACK && EXIT_HOST.test(host) && replayable(init);
  if (!canFallBack) return fetch(input, init);
  const now = Date.now();
  if ((sticky.get(host) ?? 0) > now) {
    try {
      return await throughExits(input, init);
    } catch (error) {
      // As VMs falharam: o host volta a sair direto.
      sticky.delete(host);
      if (init.signal?.aborted || !mayResend(error, init)) throw error;
    }
  }
  const helpless = (noHelp.get(host) ?? 0) > now;
  let direct: Response;
  try {
    direct = await fetch(input, init);
  } catch (error) {
    if (helpless || init.signal?.aborted || !mayResend(error, init)) throw error;
    return fallBack(host, input, init, () => Promise.reject(error));
  }
  if (direct.status !== 403 || helpless) return direct;
  await direct.body?.cancel().catch(() => undefined);
  return fallBack(host, input, init, () => fetch(input, init));
};

async function fallBack(
  host: string,
  input: URL,
  init: RequestInit,
  otherwise: () => Promise<Response>,
): Promise<Response> {
  let response: Response;
  try {
    response = await throughExits(input, init);
  } catch (error) {
    noHelp.set(host, Date.now() + NO_HELP_MS);
    // A leitura volta à saída direta em qualquer falha: a recusa do tribunal diz mais que a demora da VM.
    if (!isRead(init) && !mayResend(error, init)) throw error;
    return otherwise();
  }
  const exit = exitsFor(host)[0];
  if (response.status === 403) {
    noHelp.set(host, Date.now() + NO_HELP_MS);
  } else {
    sticky.set(host, Date.now() + STICKY_MS);
    if (exit) exit.fallbacks += 1;
  }
  return response;
}

async function probe(exit: Exit) {
  if (exit.probe && Date.now() - exit.probe.at < PROBE_TTL_MS) return exit.probe;
  const started = Date.now();
  try {
    const response = await fetch(PROBE_URL, {
      method: 'HEAD',
      dispatcher: exit.agent,
      signal: AbortSignal.timeout(10_000),
    } as RequestInit);
    await response.body?.cancel().catch(() => undefined);
    exit.probe = { at: Date.now(), ok: true, ms: Date.now() - started, message: `Respondendo (HTTP ${response.status}).` };
    markOk(exit);
  } catch (error) {
    exit.probe = { at: Date.now(), ok: false, ms: null, message: `Sem resposta (${errorCode(error)}).` };
    markFailure(exit, error);
  }
  return exit.probe;
}

/** Situação das saídas alternativas para o painel (sem a senha nem o endereço completo). */
export async function egressStatus() {
  const now = Date.now();
  const exits = await Promise.all(
    EXITS.map(async (exit) => {
      const check = await probe(exit);
      return {
        name: exit.name,
        ip: exit.host,
        ok: check.ok && exit.downUntil <= now,
        latencyMs: check.ms,
        message: check.message,
        downUntil: exit.downUntil > now ? new Date(exit.downUntil).toISOString() : null,
        lastError: exit.lastError,
        requests: exit.requests,
        fallbacks: exit.fallbacks,
        refusals: exit.refusals,
        /** Hosts que recusaram o IP desta VM há pouco (estão saindo por outra). */
        refusedBy: [...refusedExit.entries()]
          .filter(([key, until]) => until > now && key.endsWith(`|${exit.name}`))
          .map(([key]) => key.slice(0, key.lastIndexOf('|')))
          .sort(),
      };
    }),
  );
  const active = (map: Map<string, number>) =>
    [...map.entries()].filter(([, until]) => until > now).map(([host]) => host).sort();
  return {
    configured: EXITS.length > 0,
    fallback: FALLBACK,
    forcedHosts: [...FORCED_HOSTS].sort(),
    stickyHosts: active(sticky),
    refusedHosts: active(noHelp),
    exits,
  };
}
