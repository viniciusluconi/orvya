/**
 * Servidor de mentira dos testes de tela: responde no lugar da rede, com dados fictícios. Os testes passam pelo cliente
 * da API de verdade (sessão, proteção, erros e textos); só a ida à internet é trocada.
 */
export interface ServerRequest {
  method: string;
  path: string;
  query: URLSearchParams;
  /** Corpo já lido: objeto do JSON ou o `FormData` enviado. */
  body: unknown;
  headers: Record<string, string>;
}

/** Resposta: um valor (200), `undefined` (204), uma recusa, um `Stream` ou uma função que decide a cada pedido. */
export type ServerAnswer =
  unknown | Refusal | Stream | ((request: ServerRequest, params: string[]) => unknown);

export class Refusal {
  constructor(
    public status: number,
    public code = 'ERRO',
    public message = 'Mensagem do servidor.',
    public details?: { fieldErrors?: { path: string; message: string }[]; [key: string]: unknown },
  ) {}
}

/** Resposta que chega aos poucos, em bytes, como as do Assistente. Quem combina decide quando cada pedaço sai. */
export class Stream {
  constructor(public chunks: AsyncIterable<Uint8Array>) {}
}

let routes: { method: string; pattern: RegExp; answer: ServerAnswer }[] = [];

export const server = {
  /** Pedidos recebidos, na ordem, sem os de abertura da sessão. */
  requests: [] as ServerRequest[],
  /** Pedidos sem resposta combinada: respondem 404 e quase sempre indicam um endereço errado na tela. */
  missing: [] as string[],
  /** Sem internet: todo pedido falha. */
  offline: false,

  /** Combina respostas por "MÉTODO /caminho". `:nome` vale por qualquer parte. A última combinação vence. */
  on(answers: Record<string, ServerAnswer>) {
    for (const [route, answer] of Object.entries(answers)) {
      const [method, path] = route.split(' ');
      const pattern = new RegExp(
        `^${path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/:\w+/g, '([^/]+)')}$`,
      );
      routes.unshift({ method, pattern, answer });
    }
  },

  /** Pedidos de um endereço ("POST /matters"). */
  sent(route: string) {
    const [method, path] = route.split(' ');
    return server.requests.filter((request) => request.method === method && request.path === path);
  },

  reset() {
    routes = [];
    server.requests = [];
    server.missing = [];
    server.offline = false;
  },
};

const reply = (status: number, body?: unknown) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: { get: () => null },
  text: async () => (body === undefined ? '' : JSON.stringify(body)),
  body: null,
});

/** O corpo lido por pedaços. Cancelar o pedido derruba a leitura, como no aparelho. */
const streamed = ({ chunks }: Stream, signal?: AbortSignal) => {
  const iterator = chunks[Symbol.asyncIterator]();
  const aborted = new Promise<never>((_, reject) => {
    signal?.addEventListener('abort', () => reject(new Error('Cancelado')));
  });
  aborted.catch(() => undefined);
  return {
    ...reply(200),
    body: { getReader: () => ({ read: () => Promise.race([iterator.next(), aborted]) }) },
  };
};

export async function send(request: {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: BodyInit;
  signal?: AbortSignal;
}) {
  if (server.offline) throw new TypeError('Network request failed');
  const url = new URL(request.url);
  const path = decodeURIComponent(url.pathname).replace(/^\/api\/v1/, '');
  if (path === '/auth/csrf') return reply(200, { csrfToken: 'protecao-de-teste' });
  const received: ServerRequest = {
    method: request.method,
    path,
    query: url.searchParams,
    body: typeof request.body === 'string' ? JSON.parse(request.body) : request.body,
    headers: request.headers,
  };
  if (path !== '/auth/me') server.requests.push(received);
  for (const { method, pattern, answer } of routes) {
    const match = method === request.method && pattern.exec(path);
    if (!match) continue;
    const value = typeof answer === 'function' ? await answer(received, match.slice(1)) : answer;
    if (value instanceof Refusal) {
      const { status, code, message, details } = value;
      return reply(status, { error: { code, message, details, requestId: 'req_teste' } });
    }
    if (value instanceof Stream) return streamed(value, request.signal);
    return value === undefined ? reply(204) : reply(200, value);
  }
  server.missing.push(`${request.method} ${path}`);
  return reply(404, { error: { code: 'NOT_FOUND', message: 'Recurso não encontrado.' } });
}

export const sessionCookie = () => null;
export const cookieHeader = () => ({});
