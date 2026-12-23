import { TextDecoder } from 'node:util';
import { PublicCourtError, type PublicCourtErrorCode } from './types';
import { OutboundError, readLimitedBytes } from '../outbound';
import { courtFetch } from './egress';
import { htmlText } from './html';

/**
 * Sessão HTTP de uma consulta pública: cookies próprios (a consulta do eproc liga o CAPTCHA, o
 * resultado e o detalhe à mesma sessão PHP), redirecionamento só para o mesmo host em HTTPS,
 * tempo-limite por pedido e corpo com teto de bytes. Cada consulta usa uma sessão nova, que some
 * ao terminar: nada é guardado entre consultas.
 *
 * Respostas que não são do portal viram `PublicCourtError`: 403 (o Cloudflare do TJRS e as
 * páginas de desafio), o desafio do AWS WAF (cabeçalho `x-amzn-waf-action`, em 202 ou 405, nos TRTs)
 * e a página do Anubis (TRT23, com status 200) → `BLOCKED`; 429 → `RATE_LIMITED`; 5xx e rede →
 * `UNAVAILABLE`; tempo esgotado → `TIMEOUT`. Desafio de infraestrutura nunca é resolvido: a única
 * exceção são os hosts atrás de Akamai e F5, onde o pedido sai por um navegador de verdade
 * (`browserFetch.ts`), que roda o JavaScript da página como qualquer visitante; se ele não vencer
 * o desafio, a página de bloqueio chega aqui e vira `BLOCKED` como as outras.
 */

export const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36';

const MAX_REDIRECTS = 5;
const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_BODY_BYTES = 8 * 1024 * 1024;

export type PageResponse = {
  status: number;
  /** Endereço final, depois dos redirecionamentos. */
  url: string;
  text: string;
  /** `Content-Type` da resposta (as APIs JSON conferem antes de ler). */
  contentType?: string | null;
  /** Cabeçalhos da resposta (o PJe-JT devolve o `captchaToken` reaproveitável). */
  headers?: Headers;
  /** Corpo binário de `file()` (documento do processo): presente quando o tribunal não devolveu HTML. */
  bytes?: Buffer;
};

/** Teto de um documento do processo aberto por `file()` (passa só pela memória até o navegador). */
export const MAX_FILE_BYTES = 40 * 1024 * 1024;

export type FetchLike = ((input: URL, init: RequestInit) => Promise<Response>) & {
  /** Tempo-limite de cada pedido que este `fetch` pede à sessão (o navegador do tribunal é lento). */
  timeoutMs?: number;
};

/**
 * Script passivo do Cloudflare (`/cdn-cgi/challenge-platform/scripts/jsd/main.js`) injetado numa
 * página normal do portal, como na Consulta processual do STJ (21/10/2026): não é desafio. A página
 * de desafio traz `cf-chl`, `_cf_chl_opt` ou os scripts de `/cdn-cgi/challenge-platform/h/`.
 */
const CLOUDFLARE_PASSIVE_SCRIPT = /\/cdn-cgi\/challenge-platform\/scripts\/jsd\/main\.js/g;

/** Página de desafio ou bloqueio do Cloudflare, do AWS WAF ou do Anubis (não é o portal). */
export function looksBlocked(status: number, page: string, headers?: Headers): boolean {
  if (status === 403) return true;
  if (headers?.get('x-amzn-waf-action')) return true;
  const text = page.replace(CLOUDFLARE_PASSIVE_SCRIPT, '');
  if (/<title>\s*(?:Request Rejected|Access Denied)|cf[-_]chl|challenge-platform/i.test(text)) return true;
  // F5 BIG-IP: a página de desafio (`window["bobcmn"]`, sem formulário) é bloqueio; o script de
  // monitoramento (`/TSPD/?type=…`) injetado numa página normal, como no PJe do TRF5 (16/10/2026), não.
  if (/\/TSPD\//.test(text) && (/bobcmn/.test(text) || !/<form\b/i.test(text))) return true;
  if (/Making sure you(?:'|&#39;|’)re not a bot|anubis_challenge|within\.website\/x\/cmd\/anubis/i.test(text))
    return true;
  return status === 503 && /cf[-_]chl|challenge-platform|Just a moment|Attention Required/i.test(text);
}

/** Falha de rede com a causa: endereço, certificado, recusa ou conexão interrompida. */
export function networkFailure(error: unknown): PublicCourtError {
  const cause = (error as { cause?: { code?: unknown } } | null)?.cause;
  const code = String(cause?.code ?? (error as { code?: unknown } | null)?.code ?? '');
  const message = /^(?:ENOTFOUND|EAI_AGAIN|EAI_NODATA)$/.test(code)
    ? 'O endereço do site do tribunal não foi encontrado.'
    : /CERT|SELF_SIGNED|UNABLE_TO_(?:VERIFY|GET)|ALTNAME/.test(code)
      ? 'O certificado de segurança do site do tribunal está vencido ou não é confiável.'
      : /^(?:ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|UND_ERR_CONNECT_TIMEOUT|ETIMEDOUT)$/.test(code)
        ? 'O site do tribunal não aceitou a conexão.'
        : /^(?:ECONNRESET|EPIPE|UND_ERR_SOCKET|UND_ERR_RES_CONTENT_LENGTH_MISMATCH)$/.test(code)
          ? 'O tribunal interrompeu a conexão.'
          : undefined;
  return new PublicCourtError('UNAVAILABLE', message);
}

/** Erro do servidor do tribunal (5xx). */
export function serverFailure(status: number): PublicCourtError {
  return new PublicCourtError(
    'UNAVAILABLE',
    status >= 502 && status <= 504
      ? 'O site do tribunal está fora do ar ou em manutenção.'
      : 'O site do tribunal respondeu com erro.',
  );
}

/**
 * Página de instabilidade ou manutenção que o portal devolve com status 200, ou página em branco: falha passageira do
 * tribunal, não mudança de formato. Só páginas curtas, sem tabela nem formulário: um andamento pode falar em "sistema
 * indisponível", e o portal funcionando pode trazer um aviso.
 */
export function looksUnavailable(page: string): boolean {
  if (/<(?:tr|form)\b/i.test(page)) return false;
  const text = htmlText(page);
  // Sem texto, mas com script ou quadro, é o frontend do portal (TJRR, TJDFT), não uma página em branco.
  if (!text) return !/<(?:script|i?frame|meta\b[^>]*refresh)/i.test(page);
  return (
    text.length < 1_500 &&
    /(?:sistema|site|servi[cç]o|portal|p[aá]gina|consulta)\b[^.!?]{0,60}(?:indispon[ií]ve(?:l|is)|fora do ar|em manuten[cç][aã]o)|temporariamente (?:indispon|fora)|manuten[cç][aã]o programada/i.test(
      text,
    )
  );
}

function charsetOf(response: Response): string {
  const type = response.headers.get('content-type') ?? '';
  const match = type.match(/charset=([^;]+)/i);
  const charset = match?.[1]?.trim().toLowerCase() ?? 'utf-8';
  return charset === 'iso-8859-1' || charset === 'latin1' ? 'windows-1252' : charset;
}

async function readBody(response: Response): Promise<string> {
  let bytes: Buffer;
  try {
    bytes = await readLimitedBytes(response, MAX_BODY_BYTES);
  } catch (error) {
    if (error instanceof OutboundError)
      throw new PublicCourtError('INVALID_RESPONSE', 'A resposta do tribunal é grande demais.');
    throw error;
  }
  let decoder: TextDecoder;
  try {
    decoder = new TextDecoder(charsetOf(response));
  } catch {
    decoder = new TextDecoder('utf-8');
  }
  return decoder.decode(bytes);
}

export class CourtSession {
  private readonly cookies = new Map<string, string>();
  private readonly origin: string;
  userAgent = BROWSER_USER_AGENT;

  constructor(
    baseUrl: string,
    private readonly options: {
      timeoutMs?: number;
      signal?: AbortSignal;
      fetch?: FetchLike;
      /**
       * Erro do redirecionamento para fora do portal. Na sessão autenticada do Projudi, a página
       * interna sem sessão manda ao SSO: `LOGIN_REQUIRED` (a conta entra de novo).
       */
      foreignRedirect?: PublicCourtErrorCode;
    } = {},
  ) {
    this.origin = new URL(baseUrl).origin;
  }

  /** Cookies de uma sessão autenticada guardada (Projudi com conta): entram antes do primeiro pedido. */
  importCookies(cookies: Record<string, string>): void {
    for (const [name, value] of Object.entries(cookies)) if (name && value) this.cookies.set(name, value);
  }

  /** Cookies atuais (a sessão autenticada é guardada cifrada depois da consulta). */
  exportCookies(): Record<string, string> {
    return Object.fromEntries(this.cookies);
  }

  /**
   * `notFoundOn404`: APIs que respondem 404 ao número inexistente (TJRR) → `NOT_FOUND`.
   * `clientErrors`: devolve as respostas 4xx (exceto 403 e 429, tratadas antes) para o conector ler
   * o corpo; a API do PJe-JT pode recusar a resposta do CAPTCHA assim.
   */
  get(
    url: string | URL,
    headers: Record<string, string> = {},
    options: { notFoundOn404?: boolean; clientErrors?: boolean } = {},
  ): Promise<PageResponse> {
    return this.request(new URL(url, this.origin), { method: 'GET', headers, ...options });
  }

  /**
   * Imagem do CAPTCHA servida pela sessão (o PJe 1.x do Seam liga a imagem ao `JSESSIONID`): o corpo
   * vem em base64 em `text`, até 512 KB.
   */
  image(url: string | URL, headers: Record<string, string> = {}): Promise<PageResponse> {
    return this.request(new URL(url, this.origin), {
      method: 'GET',
      headers: { Accept: 'image/avif,image/webp,image/png,image/jpeg,*/*;q=0.8', ...headers },
      binary: true,
    });
  }

  /**
   * Documento do processo (PDF, imagem, áudio…): o corpo vem em `bytes`, até `MAX_FILE_BYTES`. Resposta em
   * HTML (página de erro, login, documento em HTML do eproc) volta em `text`, como em `get`.
   */
  file(url: string | URL, headers: Record<string, string> = {}): Promise<PageResponse> {
    return this.request(new URL(url, this.origin), {
      method: 'GET',
      headers: { Accept: '*/*', ...headers },
      binary: 'file',
    });
  }

  /** POST de formulário (`application/x-www-form-urlencoded`); o 302/303 seguinte vira GET. */
  post(
    url: string | URL,
    fields: [string, string][],
    headers: Record<string, string> = {},
  ): Promise<PageResponse> {
    const body = new URLSearchParams();
    for (const [name, value] of fields) body.append(name, value);
    return this.request(new URL(url, this.origin), {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...headers },
      body: body.toString(),
    });
  }

  /**
   * POST de um corpo XML (SOAP 1.1 do Web Service da consulta unificada do TJPA, que não aceita
   * GET); a falha SOAP vem com 500 e vira `UNAVAILABLE` como as outras.
   */
  postXml(url: string | URL, body: string, headers: Record<string, string> = {}): Promise<PageResponse> {
    return this.request(new URL(url, this.origin), {
      method: 'POST',
      headers: { 'Content-Type': 'text/xml; charset=utf-8', Accept: 'text/xml, application/xml', ...headers },
      body,
    });
  }

  private cookieHeader(): string {
    return [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; ');
  }

  private storeCookies(response: Response): void {
    const list =
      typeof response.headers.getSetCookie === 'function'
        ? response.headers.getSetCookie()
        : (response.headers.get('set-cookie') ?? '').split(/,(?=\s*[^;,=\s]+=)/);
    for (const raw of list) {
      const [pair] = raw.split(';');
      const index = pair.indexOf('=');
      if (index <= 0) continue;
      const name = pair.slice(0, index).trim();
      const value = pair.slice(index + 1).trim();
      if (!name) continue;
      if (/max-age\s*=\s*0(?:;|$)|expires=Thu, 01 Jan 1970/i.test(raw) || value === 'deleted')
        this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
  }

  private async request(
    url: URL,
    init: {
      method: 'GET' | 'POST';
      headers: Record<string, string>;
      body?: string;
      notFoundOn404?: boolean;
      clientErrors?: boolean;
      binary?: boolean | 'file';
    },
  ): Promise<PageResponse> {
    let current = url;
    let method = init.method;
    let body = init.body;
    let referer: string | undefined = init.headers.Referer;
    const timeout = AbortSignal.timeout(
      this.options.timeoutMs ?? this.options.fetch?.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    );
    const signal = this.options.signal ? AbortSignal.any([this.options.signal, timeout]) : timeout;
    const doFetch: FetchLike = this.options.fetch ?? courtFetch;
    for (let hop = 0; ; hop++) {
      if (current.protocol !== 'https:' || current.origin !== this.origin)
        throw this.options.foreignRedirect && hop > 0
          ? new PublicCourtError(this.options.foreignRedirect)
          : new PublicCourtError('INVALID_RESPONSE', 'O tribunal redirecionou para outro endereço.');
      const headers: Record<string, string> = {
        'User-Agent': this.userAgent,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'pt-BR,pt;q=0.9',
        ...init.headers,
      };
      if (method === 'GET') delete headers['Content-Type'];
      if (referer) headers.Referer = referer;
      const cookie = this.cookieHeader();
      if (cookie) headers.Cookie = cookie;
      let response: Response;
      try {
        response = await doFetch(current, { method, headers, body, redirect: 'manual', signal });
      } catch (error) {
        if (timeout.aborted) throw new PublicCourtError('TIMEOUT');
        if (this.options.signal?.aborted) throw error;
        if (error instanceof PublicCourtError) throw error;
        throw networkFailure(error);
      }
      this.storeCookies(response);
      // Pedido feito pelo navegador (`browserFetch.ts`): ele já seguiu os redirecionamentos e o
      // endereço final vem na resposta. Vale a mesma regra do redirecionamento manual.
      if (response.redirected && response.url) {
        const landed = new URL(response.url);
        if (landed.protocol !== 'https:' || landed.origin !== this.origin) {
          await response.body?.cancel().catch(() => undefined);
          if (
            landed.protocol === 'https:' &&
            landed.hostname === 'portaldeservicos.pdpj.jus.br' &&
            landed.pathname === '/consulta'
          )
            throw new PublicCourtError(
              'AUTH_REQUIRED',
              'O portal do tribunal direciona a consulta para o JUS.BR.',
            );
          throw this.options.foreignRedirect
            ? new PublicCourtError(this.options.foreignRedirect)
            : new PublicCourtError('INVALID_RESPONSE', 'O tribunal redirecionou para outro endereço.');
        }
        current = landed;
      }
      if (response.status >= 300 && response.status < 400 && response.status !== 304) {
        const location = response.headers.get('location');
        if (!location && response.status === 300) {
          const body = await readBody(response);
          if (/portaldeservicos\.pdpj\.jus\.br\/consulta/i.test(body))
            throw new PublicCourtError(
              'AUTH_REQUIRED',
              'O portal do tribunal direciona a consulta para o JUS.BR.',
            );
        }
        await response.body?.cancel().catch(() => undefined);
        if (!location || hop >= MAX_REDIRECTS)
          throw new PublicCourtError('INVALID_RESPONSE', 'O tribunal redirecionou demais.');
        referer = current.toString();
        current = new URL(location, current);
        // Delegação oficial ao JUS.BR é uma exigência de autenticação, não resposta do tribunal.
        // Não encaminhar cookies nem acessar a fonte secundária dentro desta sessão.
        if (
          current.protocol === 'https:' &&
          current.hostname === 'portaldeservicos.pdpj.jus.br' &&
          current.pathname === '/consulta'
        )
          throw new PublicCourtError(
            'AUTH_REQUIRED',
            'O portal do tribunal direciona a consulta para o JUS.BR.',
          );
        // 301/302/303 depois de um POST: o navegador segue com GET.
        if (response.status !== 307 && response.status !== 308) {
          method = 'GET';
          body = undefined;
        }
        continue;
      }
      // A pausa vale mesmo que o corpo esteja ausente, lento ou fora do formato.
      if (response.status === 429) {
        const retry = response.headers.get('retry-after');
        const seconds =
          retry && /^\d+$/.test(retry) ? Number(retry) * 1000 : retry ? Date.parse(retry) - Date.now() : NaN;
        await response.body?.cancel().catch(() => undefined);
        throw new PublicCourtError(
          'RATE_LIMITED',
          undefined,
          Number.isFinite(seconds) ? Math.max(1_000, seconds) : 15 * 60_000,
        );
      }
      if (
        init.binary === 'file' &&
        response.status === 200 &&
        !/^text\/html|^application\/xhtml/i.test(response.headers.get('content-type') ?? '')
      ) {
        let bytes: Buffer;
        try {
          bytes = await readLimitedBytes(response, MAX_FILE_BYTES);
        } catch (error) {
          if (error instanceof OutboundError)
            throw new PublicCourtError('INVALID_RESPONSE', 'O documento do tribunal é grande demais para abrir pelo Orvya.');
          throw timeout.aborted ? new PublicCourtError('TIMEOUT') : networkFailure(error);
        }
        return {
          status: 200,
          url: current.toString(),
          text: '',
          contentType: response.headers.get('content-type'),
          headers: response.headers,
          bytes,
        };
      }
      if (
        init.binary === true &&
        response.status === 200 &&
        /^image\//i.test(response.headers.get('content-type') ?? '')
      ) {
        let bytes: Buffer;
        try {
          bytes = await readLimitedBytes(response, 512 * 1024);
        } catch (error) {
          if (error instanceof OutboundError)
            throw new PublicCourtError('INVALID_RESPONSE', 'A imagem do CAPTCHA veio fora do formato.');
          throw timeout.aborted ? new PublicCourtError('TIMEOUT') : networkFailure(error);
        }
        if (bytes.length === 0 || bytes.length > 512 * 1024)
          throw new PublicCourtError('INVALID_RESPONSE', 'A imagem do CAPTCHA veio fora do formato.');
        return {
          status: 200,
          url: current.toString(),
          text: bytes.toString('base64'),
          contentType: response.headers.get('content-type'),
          headers: response.headers,
        };
      }
      let text: string;
      try {
        text = await readBody(response);
      } catch (error) {
        if (error instanceof PublicCourtError) throw error;
        if (timeout.aborted) throw new PublicCourtError('TIMEOUT');
        throw networkFailure(error);
      }
      if (looksBlocked(response.status, text, response.headers)) throw new PublicCourtError('BLOCKED');
      if (response.status >= 500) throw serverFailure(response.status);
      if (response.status === 404 && init.notFoundOn404) throw new PublicCourtError('NOT_FOUND');
      if (response.status >= 400 && !init.clientErrors)
        throw new PublicCourtError('INVALID_RESPONSE', 'O tribunal recusou o pedido da consulta.');
      if (
        response.status === 200 &&
        /^text\/html|^application\/xhtml/i.test(response.headers.get('content-type') ?? '') &&
        looksUnavailable(text)
      )
        throw new PublicCourtError('UNAVAILABLE', 'O site do tribunal está instável ou em manutenção.');
      return {
        status: response.status,
        url: current.toString(),
        text,
        contentType: response.headers.get('content-type'),
        headers: response.headers,
      };
    }
  }
}
