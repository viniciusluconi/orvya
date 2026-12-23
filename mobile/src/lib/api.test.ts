import { onlineManager } from '@tanstack/react-query';
import { api, queryString, setApiHandlers } from './api';
import { ApiError, errorMessage, NetworkError, StaleSessionError, unconfirmed } from './errors';
import { session } from './session';
import { send } from './transport';

jest.mock('./transport', () => ({ send: jest.fn(), cookieHeader: () => ({}) }));

const mockSend = send as jest.MockedFunction<typeof send>;
const respond = (status: number, body?: unknown, headers: Record<string, string> = {}) =>
  ({
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name: string) => headers[name.toLowerCase()] ?? null },
    text: async () => (body === undefined ? '' : JSON.stringify(body)),
  }) as never;
const refusal = (status: number, code: string, message = 'texto do servidor') =>
  respond(status, { error: { code, message, requestId: 'req_1' } });
const ME = { user: { id: 'u1' }, tenant: { id: 't1' }, sessionKind: 'APP', impersonation: null };

const handlers = { unauthenticated: jest.fn(), contextChanged: jest.fn() };

beforeEach(async () => {
  jest.clearAllMocks();
  mockSend.mockReset();
  setApiHandlers(handlers);
  session.setCsrf(null);
  await session.start('sessao-de-teste-com-tamanho', false);
  session.setContext(ME);
});

test('monta a consulta sem vazios e repete os itens de lista', () => {
  expect(queryString({ a: 1, b: '', c: null, d: undefined, e: ['x', 'y'], f: false })).toBe(
    '?a=1&e=x&e=y&f=false',
  );
  expect(queryString({})).toBe('');
});

test('leitura leva os cookies e a identidade do escritório', async () => {
  mockSend.mockResolvedValueOnce(respond(200, { ok: true }));
  await expect(api.get('/contacts', { page: 2 })).resolves.toEqual({ ok: true });
  const [request] = mockSend.mock.calls[0];
  expect(request.url).toBe('https://app.orvya.net/api/v1/contacts?page=2');
  expect(request.cookies.orvya_sid).toBe('sessao-de-teste-com-tamanho');
  expect(request.headers['X-Orvya-Context']).toBe('["u1","t1","APP",null]');
  expect(request.headers['X-CSRF-Token']).toBeUndefined();
  expect(request.headers['X-Orvya-App']).toMatch(/^ios\/.+/);
});

test('gravações simultâneas buscam a proteção uma vez só', async () => {
  mockSend.mockImplementation(async (request) =>
    request.url.endsWith('/auth/csrf') ? respond(200, { csrfToken: 'token-1' }) : respond(204),
  );
  await Promise.all([api.post('/tags', { name: 'a' }), api.post('/tags', { name: 'b' })]);
  const calls = mockSend.mock.calls.map(([request]) => request);
  expect(calls.filter((call) => call.url.endsWith('/auth/csrf'))).toHaveLength(1);
  expect(calls.filter((call) => call.method === 'POST').map((call) => call.headers['X-CSRF-Token'])).toEqual([
    'token-1',
    'token-1',
  ]);
});

test('proteção vencida é renovada e o pedido repete uma única vez', async () => {
  session.setCsrf('velho');
  mockSend
    .mockResolvedValueOnce(refusal(403, 'CSRF_INVALID'))
    .mockResolvedValueOnce(respond(200, { csrfToken: 'novo' }))
    .mockResolvedValueOnce(respond(204));
  await api.post('/tags', { name: 'a' });
  expect(mockSend.mock.calls[2][0].headers['X-CSRF-Token']).toBe('novo');
});

test('sessão encerrada avisa o app; senha errada na entrada, não', async () => {
  session.setCsrf('t');
  mockSend.mockResolvedValueOnce(refusal(401, 'UNAUTHENTICATED'));
  await expect(api.get('/contacts')).rejects.toBeInstanceOf(ApiError);
  expect(handlers.unauthenticated).toHaveBeenCalledTimes(1);
  mockSend.mockResolvedValueOnce(refusal(401, 'INVALID_CREDENTIALS', 'E-mail ou senha inválidos'));
  await expect(api.post('/auth/login', {})).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
  expect(handlers.unauthenticated).toHaveBeenCalledTimes(1);
});

test('resposta de antes da troca de escritório é descartada, inclusive erro', async () => {
  let answer: (value: never) => void = () => undefined;
  mockSend.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)) as never);
  const pending = api.get('/contacts');
  await Promise.resolve();
  session.setContext({ ...ME, tenant: { id: 't2' } });
  answer(refusal(401, 'UNAUTHENTICATED'));
  await expect(pending).rejects.toBeInstanceOf(StaleSessionError);
  expect(handlers.unauthenticated).not.toHaveBeenCalled();
});

test('falta de internet vira erro de conexão, sem derrubar a sessão', async () => {
  mockSend.mockRejectedValueOnce(new Error('The Internet connection appears to be offline.'));
  await expect(api.get('/contacts')).rejects.toBeInstanceOf(NetworkError);
  expect(handlers.unauthenticated).not.toHaveBeenCalled();
});

test('um envio cancelado enquanto a proteção é buscada não chega ao servidor', async () => {
  const controller = new AbortController();
  mockSend.mockImplementation(async (request) => {
    if (!request.url.endsWith('/auth/csrf')) return respond(204);
    controller.abort();
    return respond(200, { csrfToken: 'token-1' });
  });
  await expect(api.post('/captain/chat/messages', {}, { signal: controller.signal })).rejects.toThrow();
  expect(mockSend).toHaveBeenCalledTimes(1);
});

test('a conexão que cai no meio da resposta de uma gravação também é falta de conexão', async () => {
  session.setCsrf('token-1');
  const text = () => Promise.reject(new Error('The network connection was lost.'));
  mockSend.mockResolvedValueOnce(Object.assign(respond(201), { text }));
  await expect(api.post('/honoraries', {})).rejects.toBeInstanceOf(NetworkError);
});

test('só o que pode ter chegado ao servidor pede para conferir antes de repetir', async () => {
  const create = async () => {
    mockSend.mockResolvedValueOnce(respond(200, { csrfToken: 'token' }));
    mockSend.mockRejectedValueOnce(new TypeError('Network request failed'));
    session.setCsrf(null);
    return unconfirmed(await api.post('/contacts', {}).catch((error) => error));
  };
  await expect(create()).resolves.toMatchObject({ code: 'UNCONFIRMED' });
  onlineManager.setOnline(false);
  await expect(create()).resolves.toMatchObject({ name: 'NetworkError' });
  onlineManager.setOnline(true);
});

test('um arquivo grande num sinal fraco tem tempo de chegar; um pequeno desiste em três minutos', async () => {
  session.setCsrf('token-1');
  jest.useFakeTimers();
  try {
    // O envio só termina quando o app desiste dele.
    mockSend.mockImplementation(
      ({ signal }) =>
        new Promise((_, reject) => signal?.addEventListener('abort', () => reject(new Error('cancelado')))),
    );
    const outcome = (bytes: number) => {
      const upload = { failed: false };
      api.upload('/documents', new FormData(), bytes).catch(() => (upload.failed = true));
      return upload;
    };
    const [small, large] = [outcome(1024), outcome(25 * 1024 * 1024)];
    await jest.advanceTimersByTimeAsync(200_000);
    expect([small.failed, large.failed]).toEqual([true, false]);
    await jest.advanceTimersByTimeAsync(500_000);
    expect(large.failed).toBe(true);
  } finally {
    jest.useRealTimers();
  }
});

test('mensagens de venda e termos técnicos do servidor não chegam à pessoa', async () => {
  const shown = (code: string) =>
    errorMessage(new ApiError(403, code, 'Regularize a assinatura. Faça o upgrade do seu plano.'));
  for (const code of [
    'TENANT_READ_ONLY',
    'PLAN_LIMIT_REACHED',
    'FEATURE_DISABLED',
    'SESSION_CONTEXT_CHANGED',
    'DATABASE_MAINTENANCE',
  ])
    expect(shown(code)).not.toMatch(/assinatura|plano|upgrade|banco de dados|aba|página/i);
  expect(errorMessage(new ApiError(422, 'QUALQUER', 'Texto pronto'))).toBe('Texto pronto');
  expect(errorMessage(new ApiError(502, 'HTTP_ERROR', 'x'))).toMatch(/indisponível/);
});
