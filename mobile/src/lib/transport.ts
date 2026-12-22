import { fetch } from 'expo/fetch';

export interface TransportRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: BodyInit;
  signal?: AbortSignal;
  /** Cookies do Orvya, montados pelo app. */
  cookies: Record<string, string | null>;
}

export type TransportResponse = Awaited<ReturnType<typeof fetch>>;

/**
 * Pedido com os cookies controlados pelo app: `credentials: 'omit'` impede o iOS de guardar o cookie da sessão no
 * arquivo comum de cookies. A sessão existe só no Keychain e na memória.
 */
export function send({
  url,
  method,
  headers,
  body,
  signal,
  cookies,
}: TransportRequest): Promise<TransportResponse> {
  const cookie = Object.entries(cookies)
    .filter(([, value]) => value)
    .map(([name, value]) => `${name}=${value}`)
    .join('; ');
  return fetch(url, {
    method,
    headers: cookie ? { ...headers, Cookie: cookie } : headers,
    body,
    signal,
    credentials: 'omit',
  });
}

/** Valor do cookie da sessão numa resposta de entrada. O iOS junta vários Set-Cookie num texto só. */
export function sessionCookie(response: TransportResponse): string | null {
  const match = /(?:^|[,;\s])orvya_sid=([^;,\s]*)/.exec(response.headers.get('set-cookie') ?? '');
  return match?.[1] || null;
}

/** Cabeçalhos de um arquivo aberto fora do cliente da API (imagem, download). */
export function cookieHeader(cookies: Record<string, string | null>): Record<string, string> {
  const cookie = Object.entries(cookies)
    .filter(([, value]) => value)
    .map(([name, value]) => `${name}=${value}`)
    .join('; ');
  return cookie ? { Cookie: cookie } : {};
}
