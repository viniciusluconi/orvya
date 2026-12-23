import { sessionContext } from './sessionContext';
import type { ApiErrorBody, FieldError } from '@orvya/shared';
import { GENERIC_ERROR_MESSAGE, UPLOAD_MAX_TOTAL_BYTES, UPLOAD_TOO_LARGE_MESSAGE } from '@orvya/shared';

// Cliente HTTP da API /api/v1: cookie de sessão + header X-CSRF-Token (double-submit), envelope de erro único.
export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: { fieldErrors?: FieldError[]; [k: string]: unknown },
    public requestId?: string,
  ) {
    super(message);
  }
  get fieldErrors(): Record<string, string> {
    return Object.fromEntries((this.details?.fieldErrors ?? []).map((f) => [f.path, f.message]));
  }
}

const readCookie = (name: string) =>
  document.cookie
    .split('; ')
    .find((c) => c.startsWith(`${name}=`))
    ?.split('=')[1];

let onUnauthenticated: (() => void) | null = null;
let onInstallRequired: (() => void) | null = null;
export const setApiHandlers = (h: { unauthenticated?: () => void; installRequired?: () => void }) => {
  onUnauthenticated = h.unauthenticated ?? onUnauthenticated;
  onInstallRequired = h.installRequired ?? onInstallRequired;
};

let csrfRequest: Promise<void> | null = null;
async function ensureCsrf() {
  if (!readCookie('orvya_csrf')) {
    // Mutações concorrentes compartilham a inicialização: respostas concorrentes
    // poderiam trocar o cookie depois de outro pedido já ter montado o header.
    if (!csrfRequest)
      csrfRequest = (async () => {
        const res = await fetch('/api/v1/auth/csrf', { credentials: 'include' });
        if (!res.ok) throw await toError(res);
      })().finally(() => {
        csrfRequest = null;
      });
    await csrfRequest;
  }
  const token = readCookie('orvya_csrf');
  if (!token)
    throw new ApiError(403, 'CSRF_INVALID', 'Não foi possível iniciar sua sessão. Recarregue a página.');
  return token;
}

type DownloadResponse = { response: Response; assertCurrent: () => void };

type Query = Record<string, string | number | boolean | null | undefined | (string | number)[]>;

export function qs(q?: Query) {
  if (!q) return '';
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) {
    if (v === undefined || v === null || v === '') continue;
    if (Array.isArray(v)) v.forEach((x) => p.append(k, String(x)));
    else p.set(k, String(v));
  }
  const s = p.toString();
  return s ? `?${s}` : '';
}

async function request<T>(
  method: string,
  path: string,
  body?: unknown,
  opts: {
    query?: Query;
    headers?: Record<string, string>;
    raw?: boolean;
    signal?: AbortSignal;
    switchesSession?: boolean;
  } = {},
): Promise<T> {
  // Só o bootstrap da sessão e os fluxos públicos de autenticação dispensam a identidade da aba.
  const publicAuth =
    /^\/auth\/(?:me|csrf|login|signup|forgot-password|reset-password|invite|accept-invite|google\/(?:identity|callback|start|signup))(?:\/|$)/.test(
      path,
    );
  const contextual =
    !publicAuth &&
    !path.startsWith('/public/') &&
    !path.startsWith('/install') &&
    path !== '/plans' &&
    path !== '/version';
  const identity = sessionContext.identity();
  const generation = sessionContext.generation();
  if (contextual && sessionContext.snapshot())
    throw new ApiError(
      409,
      'SESSION_CONTEXT_CHANGED',
      'Atualize sua sessão antes de continuar. Seu rascunho permanece nesta aba.',
    );
  // Headers trata os nomes sem diferenciar maiúsculas: quem chama também pode enviar content-type.
  const headers = new Headers({ Accept: 'application/json' });
  new Headers(opts.headers).forEach((value, name) => headers.set(name, value));
  if (contextual && identity) headers.set('X-Orvya-Context', identity);
  const isForm = typeof FormData !== 'undefined' && body instanceof FormData;
  if (body !== undefined && !isForm) headers.set('Content-Type', 'application/json');
  if (method !== 'GET') headers.set('X-CSRF-Token', await ensureCsrf());
  if (contextual && generation !== sessionContext.generation())
    throw new DOMException('Contexto alterado', 'AbortError');
  const transitions = sessionContext.transitions();
  const res = await fetch(`/api/v1${path}${qs(opts.query)}`, {
    method,
    credentials: 'include',
    signal: opts.signal,
    headers,
    body: body === undefined ? undefined : isForm ? (body as FormData) : JSON.stringify(body),
  });
  // Sucessos e erros antigos não podem repor dados, bloquear ou encerrar a sessão nova.
  const assertCurrent = () => {
    if (contextual && (identity !== sessionContext.identity() || generation !== sessionContext.generation()))
      throw new DOMException('Contexto alterado', 'AbortError');
  };
  // O 401 de uma requisição que saiu com o cookie da sessão anterior não diz nada sobre a atual. Ele pode chegar antes
  // da resposta que confirma a troca: por isso espera por ela, menos na própria troca.
  const assertSameSession = async () => {
    const switching = opts.switchesSession ? null : sessionContext.switching();
    if (switching) await switching;
    if (transitions !== sessionContext.transitions())
      throw new DOMException('Contexto alterado', 'AbortError');
    assertCurrent();
  };
  assertCurrent();
  if (opts.raw) {
    if (!res.ok) throw await toError(res, assertCurrent, assertSameSession);
    return { response: res, assertCurrent } as T;
  }
  if (res.status === 204) return undefined as T;
  if (!res.ok) throw await toError(res, assertCurrent, assertSameSession);
  const text = await res.text();
  assertCurrent();
  return (text ? JSON.parse(text) : undefined) as T;
}

async function toError(
  res: Response,
  assertCurrent?: () => void,
  assertSameSession?: () => Promise<void>,
): Promise<ApiError> {
  let body: ApiErrorBody | null = null;
  try {
    body = await res.json();
  } catch {
    /* sem corpo */
  }
  assertCurrent?.();
  // O 413 do nginx chega em HTML, sem o envelope de erro da API.
  const tooLarge = res.status === 413;
  const e = new ApiError(
    res.status,
    body?.error?.code ?? (tooLarge ? 'PAYLOAD_TOO_LARGE' : 'HTTP_ERROR'),
    body?.error?.message ?? (tooLarge ? UPLOAD_TOO_LARGE_MESSAGE : GENERIC_ERROR_MESSAGE),
    body?.error?.details,
    body?.error?.requestId ?? res.headers.get('X-Request-Id') ?? undefined,
  );
  if (e.code === 'SESSION_CONTEXT_CHANGED') sessionContext.block('changed');
  if (res.status === 401 || e.code === 'UNAUTHENTICATED') {
    await assertSameSession?.();
    onUnauthenticated?.();
  }
  if (e.code === 'INSTALL_REQUIRED') onInstallRequired?.();
  return e;
}

/** Tamanho aproximado do multipart, sem os delimitadores cobertos pela folga de `UPLOAD_MAX_TOTAL_BYTES`. */
const formBytes = (form: FormData) => {
  let bytes = 0;
  form.forEach((value) => {
    bytes += typeof value === 'string' ? new Blob([value]).size : value.size;
  });
  return bytes;
};

/**
 * O backend PHP mantém só o último valor de um campo repetido no multipart.
 * Campos repetidos seguem como `nome[]`, que o PHP lê como lista; os demais não mudam.
 */
const multipartForm = (form: FormData) => {
  const counts = new Map<string, number>();
  form.forEach((_value, name) => counts.set(name, (counts.get(name) ?? 0) + 1));
  if (![...counts.values()].some((count) => count > 1)) return form;
  const out = new FormData();
  form.forEach((value, name) => {
    const field = (counts.get(name) ?? 0) > 1 && !name.endsWith(']') ? `${name}[]` : name;
    if (typeof value === 'string') out.append(field, value);
    else out.append(field, value, value.name);
  });
  return out;
};

const pdfIntents = new Map<string, Promise<{ readonly status: 'opened' | 'downloaded' }>>();

export const api = {
  /** Resposta crua da API (corpo sem ler): mantém sessão, CSRF e proteção na troca de escritório. */
  response: async (
    method: string,
    path: string,
    body?: unknown,
    options: { headers?: Record<string, string>; signal?: AbortSignal } = {},
  ) => (await request<DownloadResponse>(method, path, body, { ...options, raw: true })).response,
  get: <T>(path: string, query?: Query, options: { signal?: AbortSignal } = {}) =>
    request<T>('GET', path, undefined, { query, ...options }),
  post: <T>(
    path: string,
    body?: unknown,
    query?: Query,
    options: { signal?: AbortSignal; headers?: Record<string, string> } = {},
  ) => request<T>('POST', path, body ?? {}, { query, ...options }),
  /**
   * POST que revoga a sessão atual e troca o cookie por outra sessão. O 401 das requisições que saíram com o cookie
   * antigo é descartado, chegue antes ou depois desta resposta. Quem chama recarrega `/auth/me` em seguida.
   */
  async switchSession<T>(path: string, body?: unknown) {
    const finish = sessionContext.beginSwitch();
    try {
      const result = await request<T>('POST', path, body ?? {}, { switchesSession: true });
      sessionContext.approveTransition();
      return result;
    } finally {
      finish();
    }
  },
  put: <T>(path: string, body?: unknown, headers?: Record<string, string>) =>
    request<T>('PUT', path, body ?? {}, { headers }),
  patch: <T>(path: string, body?: unknown, headers?: Record<string, string>) =>
    request<T>('PATCH', path, body ?? {}, { headers }),
  del: <T = void>(path: string, body?: unknown) => request<T>('DELETE', path, body),
  upload: <T>(path: string, form: FormData, options: { headers?: Record<string, string> } = {}) =>
    formBytes(form) > UPLOAD_MAX_TOTAL_BYTES
      ? Promise.reject<T>(new ApiError(413, 'PAYLOAD_TOO_LARGE', UPLOAD_TOO_LARGE_MESSAGE))
      : request<T>('POST', path, multipartForm(form), options),
  /**
   * Baixa um arquivo gerado pela API (PDF/XLSX/DOCX) e dispara o download no navegador. `onHeaders` recebe os cabeçalhos
   * da resposta, onde alguns arquivos dizem o que ficou de fora.
   */
  async download(
    path: string,
    query?: Query,
    fallbackName = 'arquivo',
    onHeaders?: (headers: Headers) => void,
  ) {
    const { response: res, assertCurrent } = await request<DownloadResponse>('GET', path, undefined, {
      query,
      raw: true,
    });
    const cd = res.headers.get('Content-Disposition') ?? '';
    const m = /filename\*=UTF-8''([^;]+)/.exec(cd);
    const name = m ? decodeURIComponent(m[1]) : fallbackName;
    const blob = await res.blob();
    assertCurrent();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    onHeaders?.(res.headers);
  },
  /**
   * Lê um arquivo da API sem baixá-lo, para o visualizador de documentos: o conteúdo, o nome (do Content-Disposition,
   * senão `fallbackName`) e o tipo informado pelo servidor.
   */
  async file(
    path: string,
    query?: Query,
    fallbackName = 'arquivo',
    signal?: AbortSignal,
    onHeaders?: (headers: Headers) => void,
  ) {
    const { response: res, assertCurrent } = await request<DownloadResponse>('GET', path, undefined, {
      query,
      raw: true,
      signal,
    });
    const cd = res.headers.get('Content-Disposition') ?? '';
    const m = /filename\*=UTF-8''([^;]+)/i.exec(cd) ?? /filename="?([^";]+)"?/i.exec(cd);
    let name = fallbackName;
    if (m)
      try {
        name = decodeURIComponent(m[1]);
      } catch {
        name = m[1];
      }
    const blob = await res.blob();
    assertCurrent();
    onHeaders?.(res.headers);
    return { blob, name, type: res.headers.get('Content-Type') };
  },
  async downloadPost(path: string, body: unknown, fileName = 'calculo.pdf') {
    const { response, assertCurrent } = await request<DownloadResponse>('POST', path, body, { raw: true });
    const blob = await response.blob();
    assertCurrent();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  },
  /** Abre um PDF em nova aba (relatórios/impressão). */
  openPdf(path: string, query?: Query, onHeaders?: (headers: Headers) => void) {
    const key = `${sessionContext.generation()}:${path}${qs(query)}`;
    const current = pdfIntents.get(key);
    if (current) return current;
    const result = (async () => {
      const tab = window.open('about:blank', '_blank');
      if (tab) tab.opener = null;
      try {
        const { response: res, assertCurrent } = await request<DownloadResponse>('GET', path, undefined, {
          query,
          raw: true,
        });
        const bytes = await res.arrayBuffer();
        assertCurrent();
        // O blob abre na origem do app: só PDF de verdade, e com o tipo fixado aqui, nunca o da resposta.
        if (!new TextDecoder('latin1').decode(bytes.slice(0, 1024)).includes('%PDF-'))
          throw new ApiError(
            422,
            'NOT_A_PDF',
            'Este arquivo não é um PDF válido. Baixe o arquivo para conferir.',
          );
        const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
        if (tab && !tab.closed) tab.location.replace(url);
        else {
          const link = document.createElement('a');
          link.href = url;
          link.download = 'relatorio.pdf';
          document.body.appendChild(link);
          link.click();
          link.remove();
        }
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
        onHeaders?.(res.headers);
        return { status: tab && !tab.closed ? 'opened' : 'downloaded' } as const;
      } catch (error) {
        tab?.close();
        throw error;
      }
    })();
    pdfIntents.set(key, result);
    void result.finally(() => pdfIntents.delete(key)).catch(() => undefined);
    return result;
  },
};

const NETWORK_ERROR_MESSAGE = 'Sem conexão com o servidor. Verifique sua internet e tente novamente.';
const UNAVAILABLE_MESSAGE = 'O servidor está indisponível no momento. Tente novamente em instantes.';

/** Mensagem amigável a partir de qualquer erro (falha de rede e indisponibilidade da API sem detalhes técnicos). */
export const errorMessage = (e: unknown) => {
  if (e instanceof ApiError)
    return e.code === 'HTTP_ERROR' && e.status >= 502 && e.status <= 504 ? UNAVAILABLE_MESSAGE : e.message;
  if (e instanceof TypeError && /fetch|network|load failed/i.test(e.message)) return NETWORK_ERROR_MESSAGE;
  return GENERIC_ERROR_MESSAGE;
};

/** Erro de envio de arquivo em tela sem campo para mostrá-lo: o motivo da recusa vem no campo do arquivo. */
export const fileErrorMessage = (e: unknown) =>
  (e instanceof ApiError ? (e.fieldErrors.file ?? e.fieldErrors.files) : undefined) ?? errorMessage(e);
