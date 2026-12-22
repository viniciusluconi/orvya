import type { TransportRequest, TransportResponse } from './transport';

// Prévia no navegador, só em desenvolvimento: o navegador guarda os cookies, na mesma origem do servidor da prévia.
export function send({ url, method, headers, body, signal }: TransportRequest): Promise<TransportResponse> {
  return window.fetch(url, {
    method,
    headers,
    body,
    signal,
    credentials: 'include',
  }) as unknown as Promise<TransportResponse>;
}

/** O cookie é invisível ao código da página; um marcador diz que existe sessão. */
export const sessionCookie = (response: TransportResponse): string | null =>
  response.ok ? 'navegador' : null;

export const cookieHeader = (): Record<string, string> => ({});
