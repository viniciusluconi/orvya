import { randomUUID } from 'node:crypto';
import type { PublicCourtDef } from './courts';
import type { FetchLike } from './session';
import { PublicCourtError } from './types';

/**
 * Cliente do container `court-browser` (`src/worker/courtBrowser.ts`): os pedidos dos hosts cujo
 * firewall recusa o cliente HTTP do Node (Akamai do PJe do TRF3, F5 do eproc do TRF6) saem pelo
 * Chromium dele, e o resto continua no `fetch` do Node. Uma sessão do navegador por consulta
 * (cookies próprios, descartados em `close`).
 *
 * O navegador segue os redirecionamentos e guarda os cookies; a resposta traz o endereço final
 * (`url`, `redirected`), que `CourtSession` confere contra a origem do portal. Nada aqui contorna
 * CAPTCHA: um desafio que o navegador não vence chega como recusa do tribunal (`BLOCKED`).
 */

const DEFAULT_ENDPOINT =
  process.env.NODE_ENV === 'production' ? 'http://court-browser:3200' : 'http://127.0.0.1:3200';
/** Teto de cada pedido ao navegador (a primeira página inclui o desafio do firewall). */
const REQUEST_TIMEOUT_MS = 90_000;
/**
 * Navegador sem vaga para outra sessão (503, `COURT_BROWSER_SESSIONS`): espera uma consulta terminar
 * por até `busyWaitMs`, conferindo a cada `busyPollMs`; depois, `BUSY` (vaga do Orvya, não falha do
 * tribunal: não conta no circuito). Ajustável nos testes.
 */
export const BROWSER_FETCH_TIMING = { busyWaitMs: 30_000, busyPollMs: 2_000 };

/**
 * Hosts de um perfil marcado: o da consulta (`baseUrl`) e o do portal, que na SPA do PJe (TJRN,
 * 2º grau do TRF3) é outro host, também atrás do firewall e aberto pelo "Testar conexão".
 */
function profileHosts(profile: { baseUrl: string; portalUrl: string }): string[] {
  return [new URL(profile.baseUrl).hostname, new URL(profile.portalUrl).hostname];
}

/** Hosts marcados nos perfis já resolvidos de uma instância (`gradeProfiles`). */
export function browserHostsOfProfiles(profiles: (PublicCourtDef & { browser?: boolean })[]): Set<string> {
  return new Set(profiles.filter((profile) => profile.browser).flatMap(profileHosts));
}

type BrowserReply = {
  status: number;
  url: string;
  redirected: boolean;
  headers: [string, string][];
  body: string;
};

export type BrowserFetch = {
  /** `fetch` que usa o navegador nos hosts indicados e o `fetch` recebido nos demais. */
  fetch: FetchLike;
  /** Fecha a sessão do navegador (idempotente; sem sessão aberta, não faz nada). */
  close(): Promise<void>;
};

export function createBrowserFetch(
  hosts: Set<string>,
  fallback: FetchLike,
  endpoint = process.env.COURT_BROWSER_URL || DEFAULT_ENDPOINT,
): BrowserFetch {
  const session = randomUUID();
  let used = false;
  const browserFetch: FetchLike = async (input, init) => {
    if (!hosts.has(input.hostname)) return fallback(input, init);
    used = true;
    const headers: Record<string, string> = {};
    for (const [name, value] of Object.entries((init.headers ?? {}) as Record<string, string>))
      headers[name] = value;
    const referer = headers.Referer ?? null;
    delete headers.Referer;
    const payload = JSON.stringify({
      session,
      url: input.toString(),
      method: init.method === 'POST' ? 'POST' : 'GET',
      headers,
      body: typeof init.body === 'string' ? init.body : undefined,
      referer,
      timeoutMs: REQUEST_TIMEOUT_MS - 5_000,
    });
    const busyUntil = Date.now() + BROWSER_FETCH_TIMING.busyWaitMs;
    let response: Response;
    for (;;) {
      const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
      try {
        response = await fetch(`${endpoint}/fetch`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: payload,
          signal: init.signal ? AbortSignal.any([init.signal, timeout]) : timeout,
        });
      } catch (error) {
        if (init.signal?.aborted || timeout.aborted) throw error;
        // Quem não respondeu foi o navegador do Orvya, não o tribunal.
        throw new PublicCourtError('UNAVAILABLE', 'O navegador que consulta este tribunal não respondeu.');
      }
      if (response.status !== 503) break;
      await response.body?.cancel().catch(() => undefined);
      if (Date.now() + BROWSER_FETCH_TIMING.busyPollMs > busyUntil) throw new PublicCourtError('BUSY');
      init.signal?.throwIfAborted();
      await new Promise((resolve) => setTimeout(resolve, BROWSER_FETCH_TIMING.busyPollMs));
    }
    if (!response.ok) {
      const detail = await response.json().then(
        (value: unknown) => (value as { error?: string }).error,
        () => undefined,
      );
      // 403: o navegador abriu a página, mas o desafio do firewall não terminou (ou pedia interação).
      if (response.status === 403) throw new PublicCourtError('BLOCKED');
      throw new Error(`Navegador do tribunal: ${response.status}${detail ? ` (${detail})` : ''}`);
    }
    const reply = (await response.json()) as BrowserReply;
    // O navegador já decodificou o corpo (gzip/br) e cuida dos cookies.
    const replyHeaders = new Headers();
    for (const [name, value] of reply.headers)
      if (!/^(?:content-encoding|content-length|set-cookie|transfer-encoding)$/i.test(name))
        replyHeaders.append(name, value);
    const body = Buffer.from(reply.body, 'base64');
    const result = new Response(
      body.length > 0 && ![101, 204, 205, 304].includes(reply.status) ? body : null,
      { status: reply.status, headers: replyHeaders },
    );
    Object.defineProperty(result, 'url', { value: reply.url });
    Object.defineProperty(result, 'redirected', { value: reply.redirected });
    return result;
  };
  // A primeira página do TRF3 leva de 25 a 50 s (Akamai): a sessão não pode cortar em 30 s. Os
  // tribunais sem host no navegador mantêm o tempo-limite padrão.
  if (hosts.size > 0) browserFetch.timeoutMs = REQUEST_TIMEOUT_MS;
  return {
    fetch: browserFetch,
    async close() {
      if (!used) return;
      used = false;
      await fetch(`${endpoint}/session/${session}`, {
        method: 'DELETE',
        signal: AbortSignal.timeout(5_000),
      }).catch(() => undefined);
    },
  };
}
