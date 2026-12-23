import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UPLOAD_MAX_TOTAL_BYTES, UPLOAD_TOO_LARGE_MESSAGE } from '@orvya/shared';
import { api, ApiError, errorMessage, setApiHandlers } from './api';
import { sessionContext } from './sessionContext';
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
it('descreve falha de rede e indisponibilidade da API sem detalhes técnicos', async () => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
  expect(errorMessage(await api.get('/contacts').catch((e) => e))).toBe(
    'Sem conexão com o servidor. Verifique sua internet e tente novamente.',
  );
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(new Response('<html>Bad Gateway</html>', { status: 502 })),
  );
  expect(errorMessage(await api.get('/contacts').catch((e) => e))).toBe(
    'O servidor está indisponível no momento. Tente novamente em instantes.',
  );
  expect(errorMessage(new TypeError("Cannot read properties of undefined (reading 'id')"))).toBe(
    'Não foi possível concluir a operação. Tente novamente.',
  );
});
it('explica o 413 em HTML do nginx em vez da mensagem genérica', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(new Response('<html>413 Request Entity Too Large</html>', { status: 413 })),
  );
  const error = (await api.upload('/documents', new FormData()).catch((e: ApiError) => e)) as ApiError;
  expect([error.status, error.code]).toEqual([413, 'PAYLOAD_TOO_LARGE']);
  expect(errorMessage(error)).toBe(UPLOAD_TOO_LARGE_MESSAGE);
});
it('mantém a mensagem do 413 que vem da API', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          error: { code: 'PAYLOAD_TOO_LARGE', message: 'O log excede 10 MB; reduza o período.' },
        }),
        { status: 413 },
      ),
    ),
  );
  expect(errorMessage(await api.get('/logs').catch((e) => e))).toBe('O log excede 10 MB; reduza o período.');
});
it('recusa o envio acima do limite total sem chamar o servidor', async () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  const form = new FormData();
  form.append('files', new File([new ArrayBuffer(UPLOAD_MAX_TOTAL_BYTES)], 'a.pdf'));
  form.append('description', 'x');
  const error = (await api.upload('/documents', form).catch((e: ApiError) => e)) as ApiError;
  expect(error.status).toBe(413);
  expect(errorMessage(error)).toBe(UPLOAD_TOO_LARGE_MESSAGE);
  expect(fetch).not.toHaveBeenCalled();
});
it('envia normalmente no limite exato', async () => {
  const fetch = vi.fn().mockResolvedValue(new Response('{"ok":true}', { status: 200 }));
  vi.stubGlobal('fetch', fetch);
  document.cookie = 'orvya_csrf=fixture';
  const form = new FormData();
  form.append('files', new File([new ArrayBuffer(UPLOAD_MAX_TOTAL_BYTES)], 'a.pdf'));
  await expect(api.upload('/documents', form)).resolves.toEqual({ ok: true });
  expect(fetch).toHaveBeenCalledOnce();
});
it('repassa AbortSignal sem alterar a query existente', async () => {
  const abort = new AbortController();
  const fetch = vi.fn().mockResolvedValue(new Response('{"ok":true}', { status: 200 }));
  vi.stubGlobal('fetch', fetch);
  await expect(api.get('/contacts', { q: 'Ana', limit: 10 }, { signal: abort.signal })).resolves.toEqual({
    ok: true,
  });
  expect(fetch).toHaveBeenCalledWith(
    '/api/v1/contacts?q=Ana&limit=10',
    expect.objectContaining({ signal: abort.signal }),
  );
});
it('protege as ações de conta com o contexto da aba sem bloquear a leitura de /auth/me', async () => {
  sessionContext.accept({
    user: { id: 'usuario' },
    tenant: { id: 'escritorio' },
    sessionKind: 'APP',
    impersonation: null,
  });
  document.cookie = 'orvya_csrf=fixture; path=/';
  const fetch = vi.fn().mockImplementation(() => Promise.resolve(new Response('{}')));
  vi.stubGlobal('fetch', fetch);
  try {
    await api.get('/auth/sessions');
    await api.put('/auth/phone', {});
    await api.post('/auth/logout');
    for (const [, options] of fetch.mock.calls)
      expect(options.headers.get('X-Orvya-Context')).toBe(sessionContext.identity());
    sessionContext.block('changed');
    await expect(api.put('/auth/password', {})).rejects.toMatchObject({ code: 'SESSION_CONTEXT_CHANGED' });
    await api.get('/auth/me');
    expect(fetch).toHaveBeenCalledTimes(4);
    expect(fetch.mock.calls[3]![1].headers.has('X-Orvya-Context')).toBe(false);
  } finally {
    sessionContext.accept(null);
    document.cookie = 'orvya_csrf=; Max-Age=0; path=/';
  }
});
it('preserva requestId do envelope de erro', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          error: { code: 'CONFLICT', message: 'Registro alterado.', requestId: 'request-fixture' },
        }),
        { status: 409 },
      ),
    ),
  );
  const error = await api.get('/contacts/fixture').catch((error: ApiError) => error);
  expect(error).toBeInstanceOf(ApiError);
  expect(error).toMatchObject({ requestId: 'request-fixture', status: 409, message: 'Registro alterado.' });
});
it('informa sessão expirada pelo HTTP 401 mesmo sem envelope de erro', async () => {
  const unauthenticated = vi.fn();
  setApiHandlers({ unauthenticated });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('', { status: 401 })));
  try {
    await expect(api.get('/contacts')).rejects.toMatchObject({ status: 401, code: 'HTTP_ERROR' });
    expect(unauthenticated).toHaveBeenCalledOnce();
  } finally {
    setApiHandlers({ unauthenticated: () => undefined });
  }
});
it('reserva a aba no gesto e a fecha se o PDF falhar', async () => {
  const reserved = { opener: {}, close: vi.fn(), closed: false, location: { replace: vi.fn() } };
  const open = vi.spyOn(window, 'open').mockReturnValue(reserved as unknown as Window);
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('', { status: 503 })));
  const request = api.openPdf('/reports/fixture');
  expect(open).toHaveBeenCalledWith('about:blank', '_blank');
  expect(reserved.opener).toBeNull();
  await expect(request).rejects.toBeInstanceOf(ApiError);
  expect(reserved.close).toHaveBeenCalledOnce();
});
it('baixa o PDF quando a reserva é bloqueada e libera o URL após o consumo', async () => {
  vi.useFakeTimers();
  vi.spyOn(window, 'open').mockReturnValue(null);
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  const revoke = vi.fn();
  vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:fixture'), revokeObjectURL: revoke });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('%PDF-1.7 fixture')));
  await expect(api.openPdf('/reports/fixture')).resolves.toEqual({ status: 'downloaded' });
  expect(click).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(revoke).toHaveBeenCalledWith('blob:fixture');
});

it('recusa conteúdo que não é PDF e abre o PDF com tipo fixo, sem herdar o da resposta', async () => {
  const reserved = { opener: {}, close: vi.fn(), closed: false, location: { replace: vi.fn() } };
  vi.spyOn(window, 'open').mockReturnValue(reserved as unknown as Window);
  const createObjectURL = vi.fn((_blob: Blob) => 'blob:fixture');
  vi.stubGlobal('URL', { createObjectURL, revokeObjectURL: vi.fn() });
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValue(
        new Response('<script>alert(1)</script>', { headers: { 'Content-Type': 'text/html' } }),
      ),
  );
  await expect(api.openPdf('/documents/html/download')).rejects.toMatchObject({ code: 'NOT_A_PDF' });
  expect(createObjectURL).not.toHaveBeenCalled();
  expect(reserved.close).toHaveBeenCalledOnce();
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(new Response('%PDF-1.7 <html>', { headers: { 'Content-Type': 'text/html' } })),
  );
  await expect(api.openPdf('/documents/poliglota/download')).resolves.toEqual({ status: 'opened' });
  expect(createObjectURL.mock.calls[0]![0].type).toBe('application/pdf');
});

it('reúne duas intenções simultâneas de abrir o mesmo PDF em uma requisição e aba', async () => {
  vi.useFakeTimers();
  const reserved = { opener: null, close: vi.fn(), closed: false, location: { replace: vi.fn() } };
  const open = vi.spyOn(window, 'open').mockReturnValue(reserved as unknown as Window);
  vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:shared-pdf'), revokeObjectURL: vi.fn() });
  let resolve!: (response: Response) => void;
  const fetch = vi.fn(
    () =>
      new Promise<Response>((done) => {
        resolve = done;
      }),
  );
  vi.stubGlobal('fetch', fetch);
  const first = api.openPdf('/reports/shared', { id: 'same' });
  const second = api.openPdf('/reports/shared', { id: 'same' });
  expect(open).toHaveBeenCalledOnce();
  expect(fetch).toHaveBeenCalledOnce();
  resolve(new Response('%PDF-1.7 fixture'));
  await Promise.all([first, second]);
  expect(reserved.location.replace).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(60_000);
});

it('compartilha a inicialização CSRF entre mutações simultâneas', async () => {
  document.cookie = 'orvya_csrf=; Max-Age=0; path=/';
  let ready!: (response: Response) => void;
  const fetch = vi.fn((path: string) =>
    path.endsWith('/auth/csrf')
      ? new Promise<Response>((resolve) => {
          ready = resolve;
        })
      : Promise.resolve(new Response('{}')),
  );
  vi.stubGlobal('fetch', fetch);
  const first = api.post('/contacts', { name: 'A' });
  const second = api.post('/contacts', { name: 'B' });
  expect(fetch).toHaveBeenCalledTimes(1);
  document.cookie = 'orvya_csrf=shared-token; path=/';
  ready(new Response('{}'));
  await Promise.all([first, second]);
  expect(fetch).toHaveBeenCalledTimes(3);
  for (const [, opts] of fetch.mock.calls.slice(1) as unknown as [string, RequestInit][]) {
    expect(new Headers(opts.headers).get('X-CSRF-Token')).toBe('shared-token');
  }
  document.cookie = 'orvya_csrf=; Max-Age=0; path=/';
});

it.each(['content-type', 'Content-Type', 'CONTENT-TYPE'])(
  'envia JSON e streaming sem duplicar %s no transporte de respostas em fluxo',
  async (contentType) => {
    document.cookie = 'orvya_csrf=stream-token; path=/';
    const response = new Response('event: done\ndata: {"type":"done"}\n\n', {
      headers: { 'Content-Type': 'text/event-stream' },
    });
    const fetch = vi.fn().mockResolvedValue(response);
    vi.stubGlobal('fetch', fetch);
    try {
      const result = await api.response(
        'POST',
        '/exemplos/stream',
        { text: 'Olá' },
        {
          headers: { [contentType]: 'application/json', accept: 'text/event-stream' },
        },
      );
      const [url, options] = fetch.mock.calls[0] as [string, RequestInit];
      const request = new Request(`https://app.example.test${url}`, options);
      expect(request.headers.get('Content-Type')).toBe('application/json');
      expect(request.headers.get('Accept')).toBe('text/event-stream');
      expect(request.headers.get('X-CSRF-Token')).toBe('stream-token');
      expect(await request.json()).toEqual({ text: 'Olá' });
      expect(result).toBe(response);
      expect(result.bodyUsed).toBe(false);
    } finally {
      document.cookie = 'orvya_csrf=; Max-Age=0; path=/';
    }
  },
);

it('não envia a mutação após falha no CSRF e permite nova tentativa', async () => {
  document.cookie = 'orvya_csrf=; Max-Age=0; path=/';
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(new Response('', { status: 503 }))
    .mockImplementation(async (path: string) => {
      if (path.endsWith('/auth/csrf')) document.cookie = 'orvya_csrf=recovered; path=/';
      return new Response('{}');
    });
  vi.stubGlobal('fetch', fetch);
  await expect(api.post('/contacts', {})).rejects.toMatchObject({ status: 503 });
  expect(fetch).toHaveBeenCalledTimes(1);
  await expect(api.post('/contacts', {})).resolves.toEqual({});
  expect(fetch).toHaveBeenCalledTimes(3);
  document.cookie = 'orvya_csrf=; Max-Age=0; path=/';
});

// Respostas controladas reproduzem a troca de escritório durante a rede e a leitura do corpo.
it.each([
  [401, 'UNAUTHENTICATED'],
  [409, 'SESSION_CONTEXT_CHANGED'],
])('ignora erro %s do escritório anterior, inclusive durante a leitura do corpo', async (status, code) => {
  const office = (id: string) => ({
    user: { id: 'synthetic-user' },
    tenant: { id },
    sessionKind: 'APP',
    impersonation: null,
  });
  const unauthenticated = vi.fn();
  setApiHandlers({ unauthenticated });
  try {
    for (const stage of ['headers', 'body']) {
      sessionContext.accept(office('a'));
      let deliver!: () => void;
      const response = new Response(JSON.stringify({ error: { code, message: 'Sessão antiga.' } }), {
        status,
      });
      if (stage === 'headers') {
        vi.stubGlobal(
          'fetch',
          vi.fn(
            () =>
              new Promise<Response>((resolve) => {
                deliver = () => resolve(response);
              }),
          ),
        );
      } else {
        vi.spyOn(response, 'json').mockImplementation(
          () =>
            new Promise((resolve) => {
              deliver = () => resolve({ error: { code, message: 'Sessão antiga.' } });
            }),
        );
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response));
      }
      const pending = api.get('/contacts');
      await Promise.resolve();
      sessionContext.accept(office('b'));
      deliver();
      await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
      expect(unauthenticated).not.toHaveBeenCalled();
      expect(sessionContext.snapshot()).toBeNull();
    }
  } finally {
    sessionContext.accept(null);
    setApiHandlers({ unauthenticated: () => undefined });
  }
});

it('descarta dados se o escritório mudar durante a leitura do corpo de sucesso', async () => {
  let deliver!: () => void;
  const response = new Response('{}');
  vi.spyOn(response, 'text').mockImplementation(
    () =>
      new Promise((resolve) => {
        deliver = () => resolve('{"office":"old"}');
      }),
  );
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response));
  const pending = api.get('/contacts');
  await Promise.resolve();
  sessionContext.accept({
    user: { id: 'synthetic-user' },
    tenant: { id: 'b' },
    sessionKind: 'APP',
    impersonation: null,
  });
  deliver();
  try {
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  } finally {
    sessionContext.accept(null);
  }
});

it.each(['download', 'downloadPost', 'openPdf'] as const)(
  'descarta %s se a sessão muda durante a leitura do arquivo',
  async (method) => {
    const office = (id: string) => ({
      user: { id: 'synthetic-user' },
      tenant: { id },
      sessionKind: 'APP',
      impersonation: null,
    });
    sessionContext.accept(office('a'));
    document.cookie = 'orvya_csrf=fixture';
    let deliver!: () => void;
    const response = new Response('%PDF-1.7 synthetic');
    const bytes = new TextEncoder().encode('%PDF-1.7 synthetic').buffer;
    const body = vi.fn(
      () =>
        new Promise<any>((resolve) => {
          deliver = () => resolve(method === 'openPdf' ? bytes : new Blob(['synthetic']));
        }),
    );
    if (method === 'openPdf') vi.spyOn(response, 'arrayBuffer').mockImplementation(body);
    else vi.spyOn(response, 'blob').mockImplementation(body);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response));
    const createUrl = vi.fn(() => 'blob:synthetic');
    if (!URL.createObjectURL) URL.createObjectURL = () => '';
    if (!URL.revokeObjectURL) URL.revokeObjectURL = () => undefined;
    vi.spyOn(URL, 'createObjectURL').mockImplementation(createUrl);
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    const tab = { opener: null, closed: false, close: vi.fn(), location: { replace: vi.fn() } };
    vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
    try {
      const request =
        method === 'downloadPost'
          ? api.downloadPost('/calculos/fixture/pdf', {})
          : api[method]('/documents/fixture/download');
      await vi.waitFor(() => expect(body).toHaveBeenCalledOnce());
      sessionContext.accept(office('b'));
      deliver();
      await expect(request).rejects.toMatchObject({ name: 'AbortError' });
      expect(createUrl).not.toHaveBeenCalled();
      expect(click).not.toHaveBeenCalled();
      expect(tab.location.replace).not.toHaveBeenCalled();
      if (method === 'openPdf') expect(tab.close).toHaveBeenCalledOnce();
    } finally {
      sessionContext.accept(null);
    }
  },
);

const panel = (impersonation: { mode: string } | null) => ({
  user: { id: 'synthetic-admin' },
  tenant: impersonation ? { id: 'a' } : null,
  sessionKind: 'APP',
  impersonation,
});
const unauthenticated = () =>
  new Response(JSON.stringify({ error: { code: 'UNAUTHENTICATED', message: 'Entre novamente.' } }), {
    status: 401,
  });
/** Servidor em que cada requisição fica parada até o teste entregar a resposta dela. */
const heldServer = () => {
  const held = new Map<string, (response: Response) => void>();
  vi.stubGlobal(
    'fetch',
    vi.fn(
      (url: string) =>
        new Promise<Response>((resolve) => held.set(String(url).replace('/api/v1', ''), resolve)),
    ),
  );
  return async (path: string, response: Response) => {
    await vi.waitFor(() => expect(held.has(path)).toBe(true));
    held.get(path)!(response);
  };
};

describe('401 na troca de sessão', () => {
  const END = '/superadmin/impersonation/end';
  const onUnauthenticated = vi.fn();
  beforeEach(() => {
    document.cookie = 'orvya_csrf=fixture';
    onUnauthenticated.mockReset();
    setApiHandlers({ unauthenticated: onUnauthenticated });
    sessionContext.accept(panel({ mode: 'READ_ONLY' }));
  });
  afterEach(() => {
    setApiHandlers({ unauthenticated: () => undefined });
    sessionContext.accept(null);
  });

  it.each(['/alerts/counts', '/auth/me'])(
    '401 atrasado de %s, iniciado antes da troca, não encerra a sessão do painel',
    async (path) => {
      const deliver = heldServer();
      const late = api.get(path).catch((e) => e);
      const end = api.post(END);
      await deliver(END, new Response('{"redirectTo":"/superadmin"}'));
      await end;
      sessionContext.approveTransition();
      await deliver(path, unauthenticated());
      expect(await late).toMatchObject({ name: 'AbortError' });
      expect(onUnauthenticated).not.toHaveBeenCalled();
    },
  );

  it('401 que chega antes da resposta do encerramento espera por ela e não encerra a sessão', async () => {
    const deliver = heldServer();
    const early = api.get('/alerts/counts').catch((e) => e);
    const end = api.switchSession(END);
    await deliver('/alerts/counts', unauthenticated());
    await new Promise((resolve) => setTimeout(resolve));
    expect(onUnauthenticated).not.toHaveBeenCalled();
    await deliver(END, new Response('{"redirectTo":"/superadmin"}'));
    await expect(end).resolves.toEqual({ redirectTo: '/superadmin' });
    expect(await early).toMatchObject({ name: 'AbortError' });
    expect(onUnauthenticated).not.toHaveBeenCalled();
  });

  it('se a troca falha, o 401 que esperava por ela encerra a sessão', async () => {
    const deliver = heldServer();
    const early = api.get('/alerts/counts').catch((e) => e);
    const end = api.switchSession(END).catch((e) => e);
    await deliver('/alerts/counts', unauthenticated());
    await deliver(END, new Response('{}', { status: 500 }));
    expect(await end).toMatchObject({ status: 500 });
    expect(await early).toMatchObject({ status: 401 });
    expect(onUnauthenticated).toHaveBeenCalledOnce();
  });

  it('401 da própria troca encerra a sessão', async () => {
    const deliver = heldServer();
    const end = api.switchSession(END).catch((e) => e);
    await deliver(END, unauthenticated());
    expect(await end).toMatchObject({ status: 401 });
    expect(onUnauthenticated).toHaveBeenCalledOnce();
  });

  it('sessão vencida de verdade, antes ou depois de uma troca, encerra a sessão', async () => {
    const deliver = heldServer();
    const before = api.get('/alerts/counts').catch((e) => e);
    await deliver('/alerts/counts', unauthenticated());
    expect(await before).toMatchObject({ status: 401 });
    expect(onUnauthenticated).toHaveBeenCalledOnce();
    sessionContext.approveTransition();
    const after = api.get('/auth/me').catch((e) => e);
    await deliver('/auth/me', unauthenticated());
    expect(await after).toMatchObject({ status: 401 });
    expect(onUnauthenticated).toHaveBeenCalledTimes(2);
  });
});
