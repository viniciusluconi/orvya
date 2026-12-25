import { onlineManager } from '@tanstack/react-query';
import * as Application from 'expo-application';
import * as Device from 'expo-device';
import { UPLOAD_MAX_TOTAL_BYTES } from '@orvya/shared';
import { API_URL } from './config';
import { SYSTEM } from './device';
import { ApiError, apiErrorFrom, NetworkError, StaleSessionError } from './errors';
import { session } from './session';
import { cookieHeader, send, type TransportResponse } from './transport';

type Primitive = string | number | boolean | null | undefined;
export type Query = Record<string, Primitive | (string | number)[]>;

export interface RequestOptions {
  query?: Query;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  /** Limite em milissegundos até a resposta começar; `0` desliga (respostas longas do Assistente). */
  timeout?: number;
}

const TIMEOUT = 30_000;
/** Três minutos, ou o que um arquivo grande leva num sinal fraco (uns 300 kbps). */
const uploadTimeout = (bytes: number) => Math.max(180_000, bytes / 40);

const VERSION = Application.nativeApplicationVersion ?? '0';
const IDENTITY = {
  /** Nome do aparelho na lista de acessos do perfil. */
  'User-Agent': `Orvya/${VERSION} (${Device.modelName ?? (SYSTEM === 'iOS' ? 'iPhone' : SYSTEM)}; ${SYSTEM} ${Device.osVersion ?? ''})`,
  /** Diz ao servidor que o pedido é deste app: a sessão guardada no aparelho não termina de um dia para o outro. */
  'X-Orvya-App': `${SYSTEM.toLowerCase()}/${VERSION}`,
};

let onUnauthenticated: (() => void) | null = null;
let onContextChanged: (() => void) | null = null;
export function setApiHandlers(handlers: { unauthenticated: () => void; contextChanged: () => void }) {
  onUnauthenticated = handlers.unauthenticated;
  onContextChanged = handlers.contextChanged;
}

/** Parâmetros da consulta: vazios saem, listas viram parâmetros repetidos (`a=1&a=2`), como o servidor espera. */
export function queryString(query?: Query): string {
  if (!query) return '';
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue;
    if (Array.isArray(value)) value.forEach((item) => params.append(key, String(item)));
    else params.set(key, String(value));
  }
  const text = params.toString();
  return text ? `?${text}` : '';
}

/** Entrada, recuperação de senha e rotas públicas não levam a identidade da sessão (a mesma regra do web). */
const PUBLIC =
  /^\/(?:public\/|version$|plans$|auth\/(?:me|csrf|login|forgot-password|reset-password|google\/app|apple\/app)(?:\/|$))/;

const cookies = () => ({ orvya_sid: session.id(), orvya_csrf: session.csrf() });

let csrfRequest: Promise<string> | null = null;
/** Pedidos simultâneos dividem a mesma busca: cada resposta sem o cookie traria um token diferente. */
function ensureCsrf(): Promise<string> {
  const current = session.csrf();
  if (current) return Promise.resolve(current);
  csrfRequest ??= (async () => {
    const response = await dispatch('GET', '/auth/csrf', undefined, {}, {});
    const body = await readJson(response);
    if (!response.ok) throw apiErrorFrom(response.status, body, response.headers.get('X-Request-Id'));
    const token = (body as { csrfToken?: string } | null)?.csrfToken;
    if (!token) throw apiErrorFrom(503, null);
    session.setCsrf(token);
    return token;
  })().finally(() => {
    csrfRequest = null;
  });
  return csrfRequest;
}

async function readJson(response: TransportResponse): Promise<unknown> {
  try {
    const text = await response.text();
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

/** Uma ida ao servidor. Falha sem resposta vira `NetworkError`; o cancelamento de quem pediu segue como veio. */
async function dispatch(
  method: string,
  path: string,
  body: BodyInit | undefined,
  headers: Record<string, string>,
  options: RequestOptions,
): Promise<TransportResponse> {
  // Quem desistiu antes da vez do pedido (a proteção ainda era buscada) não chega a enviar nada.
  if (options.signal?.aborted) throw new Error('Cancelado');
  const controller = new AbortController();
  const cancel = () => controller.abort();
  options.signal?.addEventListener('abort', cancel);
  let timedOut = false;
  const online = onlineManager.isOnline();
  const limit = options.timeout ?? TIMEOUT;
  const timer = limit
    ? setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, limit)
    : undefined;
  try {
    return await send({
      url: `${API_URL}${path}${queryString(options.query)}`,
      method,
      headers: { Accept: 'application/json', ...IDENTITY, ...headers, ...options.headers },
      body,
      signal: controller.signal,
      cookies: cookies(),
    });
  } catch (error) {
    if (options.signal?.aborted) throw error;
    throw new NetworkError(timedOut, timedOut || online);
  } finally {
    // O limite vale até a resposta começar. O corpo pode levar mais, e o sinal de quem pediu continua cancelando-o.
    clearTimeout(timer);
  }
}

/** Pedido com sessão, proteção contra envio forjado e identidade do escritório. Devolve a resposta sem ler o corpo. */
async function request(
  method: string,
  path: string,
  body: unknown,
  options: RequestOptions = {},
  retried = false,
): Promise<TransportResponse> {
  const contextual = !PUBLIC.test(path);
  const generation = session.generation();
  const context = session.context();
  const isForm = body instanceof FormData;
  const headers: Record<string, string> = {};
  if (contextual && context) headers['X-Orvya-Context'] = context;
  if (body !== undefined && !isForm) headers['Content-Type'] = 'application/json';
  if (method !== 'GET') headers['X-CSRF-Token'] = await ensureCsrf();
  const assertCurrent = () => {
    if (contextual && generation !== session.generation()) throw new StaleSessionError();
  };
  assertCurrent();
  const payload = body === undefined ? undefined : isForm ? body : JSON.stringify(body);
  const response = await dispatch(method, path, payload, headers, options);
  assertCurrent();
  if (response.ok) return response;

  const error = apiErrorFrom(response.status, await readJson(response), response.headers.get('X-Request-Id'));
  assertCurrent();
  if (error.code === 'CSRF_INVALID' && !retried) {
    session.setCsrf(null);
    return request(method, path, body, options, true);
  }
  if (contextual && error.status === 401) onUnauthenticated?.();
  if (['SESSION_CONTEXT_CHANGED', 'TENANT_BLOCKED', 'NO_TENANT'].includes(error.code)) onContextChanged?.();
  throw error;
}

async function json<T>(method: string, path: string, body?: unknown, options?: RequestOptions): Promise<T> {
  const generation = session.generation();
  const response = await request(method, path, body, options);
  if (response.status === 204) return undefined as T;
  const text = await response.text().catch((error) => {
    // A conexão que cai no meio da resposta não é recusa: o servidor já pode ter gravado.
    throw options?.signal?.aborted ? error : new NetworkError(false, true);
  });
  if (!PUBLIC.test(path) && generation !== session.generation()) throw new StaleSessionError();
  return (text ? JSON.parse(text) : undefined) as T;
}

/** O servidor mantém só o último valor de um campo repetido; repetidos seguem como `nome[]`, que ele lê como lista. */
function repeatedAsList(form: FormData): FormData {
  const entries = [...(form as unknown as { entries(): Iterable<[string, string | Blob]> }).entries()];
  const counts = new Map<string, number>();
  for (const [name] of entries) counts.set(name, (counts.get(name) ?? 0) + 1);
  if (![...counts.values()].some((count) => count > 1)) return form;
  const out = new FormData();
  for (const [name, value] of entries)
    out.append((counts.get(name) ?? 0) > 1 && !name.endsWith(']') ? `${name}[]` : name, value as string);
  return out;
}

export const api = {
  get: <T>(path: string, query?: Query, options?: Omit<RequestOptions, 'query'>) =>
    json<T>('GET', path, undefined, { ...options, query }),
  post: <T = void>(path: string, body?: unknown, options?: RequestOptions) =>
    json<T>('POST', path, body ?? {}, options),
  put: <T = void>(path: string, body?: unknown, options?: RequestOptions) =>
    json<T>('PUT', path, body ?? {}, options),
  patch: <T = void>(path: string, body?: unknown, options?: RequestOptions) =>
    json<T>('PATCH', path, body ?? {}, options),
  del: <T = void>(path: string, body?: unknown, options?: RequestOptions) =>
    json<T>('DELETE', path, body, options),
  /** Envio de arquivos (multipart). `bytes` é o tamanho somado dos arquivos, para recusar antes de enviar. */
  upload: <T>(path: string, form: FormData, bytes: number, options?: RequestOptions) =>
    bytes > UPLOAD_MAX_TOTAL_BYTES
      ? Promise.reject<T>(apiErrorFrom(413, null))
      : json<T>('POST', path, repeatedAsList(form), { timeout: uploadTimeout(bytes), ...options }),
  /** Resposta crua, com o corpo ainda por ler (respostas do Assistente que chegam aos poucos, arquivos). */
  response: (method: string, path: string, body?: unknown, options?: RequestOptions) =>
    request(method, path, body, options),
};

/** Endereço e cabeçalhos de um arquivo da API aberto fora deste cliente (fotos e downloads). */
export function authenticatedSource(path: string, query?: Query) {
  const context = session.context();
  return {
    uri: `${API_URL}${path}${queryString(query)}`,
    headers: {
      ...IDENTITY,
      ...(context ? { 'X-Orvya-Context': context } : {}),
      ...cookieHeader(cookies()),
    } as Record<string, string>,
  };
}

export { ApiError };
