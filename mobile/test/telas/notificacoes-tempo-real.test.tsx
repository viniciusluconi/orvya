import { onlineManager } from '@tanstack/react-query';
import { View } from 'react-native';
import { eventChannel, eventReader, reconnectDelay } from '@/features/notificacoes/eventStream';
import { useLiveUpdates } from '@/features/notificacoes/liveUpdates';
import { useAlertCounts } from '@/features/notificacoes/useUnreadCount';
import { api } from '@/lib/api';
import { ApiError, NetworkError } from '@/lib/errors';
import { followAppState } from '../dados/notificacoes';
import { act, openScreen, screen, server, waitFor } from '../telas';

const encoder = new TextEncoder();

/** Conexão de mentira: `send` manda um pedaço do texto e `end` a encerra. */
function connection() {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({ start: (value) => void (controller = value) });
  return {
    response: { body } as never,
    send: (text: string | Uint8Array) =>
      controller.enqueue(typeof text === 'string' ? encoder.encode(text) : text),
    end: () => controller.close(),
    fail: (error: Error) => controller.error(error),
  };
}
const READY = 'retry: 5000\nevent: ready\ndata: {"at":"2026-12-22T14:03:11.482Z"}\n\n';

describe('leitura', () => {
  const read = (...chunks: string[]) => {
    const seen: unknown[] = [];
    const push = eventReader({
      event: (name, data) => seen.push([name, data]),
      retry: (ms) => seen.push(ms),
    });
    chunks.forEach(push);
    return seen;
  };

  test('junta pedaços cortados em qualquer ponto', () => {
    const text = `${READY}event: alert.created\ndata: {"a":1}\n\n`;
    const expected = [5000, ['ready', '{"at":"2026-12-22T14:03:11.482Z"}'], ['alert.created', '{"a":1}']];
    expect(read(text)).toEqual(expected);
    expect(read(...text)).toEqual(expected);
  });

  test('ignora comentários, une linhas de dados e aceita quebras do Windows', () => {
    expect(read(': heartbeat 1766412191482\n\n:\n\n')).toEqual([]);
    expect(read('data: um\ndata:dois\r\n\r\n')).toEqual([['message', 'um\ndois']]);
    expect(read('retry: logo\n\nid\n\n')).toEqual([]);
  });

  test('evento incompleto espera o resto', () => {
    expect(read('event: alert.read\ndata: {}')).toEqual([]);
  });
});

test.each([
  ['depois de funcionar, volta em 5 s', 0, undefined, 5_000],
  ['respeita o intervalo pedido pelo servidor', 0, 15_000, 15_000],
  ['dobra a cada falha', 3, undefined, 20_000],
  ['e para em um minuto', 9, undefined, 60_000],
  ['nunca volta antes do que o servidor pediu', 1, 15_000, 15_000],
])('%s', (_, failures, asked, expected) => {
  expect(reconnectDelay(failures, asked, 0)).toBe(expected);
  expect(reconnectDelay(failures, asked, 1)).toBe(expected * 1.25);
});

describe('conexão', () => {
  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
  });
  afterEach(() => jest.useRealTimers());
  const pass = (ms: number) => jest.advanceTimersByTimeAsync(ms);

  /** Cada abertura responde com o próximo item; depois do último, fica sem resposta. */
  function channelWith(...answers: (Error | ReturnType<typeof connection>)[]) {
    const events: [string, string][] = [];
    const signals: AbortSignal[] = [];
    const open = jest.fn((signal: AbortSignal) => {
      signals.push(signal);
      const answer = answers.shift();
      if (answer instanceof Error) return Promise.reject(answer);
      return answer ? Promise.resolve(answer.response) : new Promise<never>(() => undefined);
    });
    const channel = eventChannel({
      open,
      onEvent: (name, data) => events.push([name, data]),
      random: () => 0,
    });
    return { channel, open, events, signals };
  }

  test('entrega os eventos e volta sozinha quando o servidor encerra', async () => {
    const [first, second] = [connection(), connection()];
    const { channel, open, events } = channelWith(first, second);
    channel.start();
    await pass(0);
    // Um acento cortado ao meio entre dois pedaços.
    const [before, after] = [encoder.encode('event: alert.created\ndata: {"t":"Audi'), encoder.encode('ê')];
    first.send(READY);
    first.send(new Uint8Array([...before, after[0]]));
    first.send(new Uint8Array([after[1], ...encoder.encode('ncia"}\n\n')]));
    await pass(0);
    expect(events).toEqual([
      ['ready', '{"at":"2026-12-22T14:03:11.482Z"}'],
      ['alert.created', '{"t":"Audiência"}'],
    ]);
    first.end();
    await pass(4_999);
    expect(open).toHaveBeenCalledTimes(1);
    await pass(1);
    expect(open).toHaveBeenCalledTimes(2);
    channel.stop();
  });

  test('servidor cheio ou em manutenção: espera o que ele pediu, sem contar como falha', async () => {
    const full = connection();
    const { channel, open } = channelWith(full);
    channel.start();
    await pass(0);
    full.send('retry: 15000\n\n');
    full.end();
    await pass(14_999);
    expect(open).toHaveBeenCalledTimes(1);
    await pass(1);
    expect(open).toHaveBeenCalledTimes(2);
    channel.stop();
  });

  test('sem resposta, espera cada vez mais; uma conexão que funciona zera a conta', async () => {
    const good = connection();
    const { channel, open } = channelWith(new NetworkError(), new ApiError(502, 'UPSTREAM_ERROR', 'x'), good);
    channel.start();
    await pass(5_000);
    expect(open).toHaveBeenCalledTimes(2);
    await pass(9_999);
    expect(open).toHaveBeenCalledTimes(2);
    await pass(1);
    expect(open).toHaveBeenCalledTimes(3);
    good.send(READY);
    await pass(0);
    good.fail(new Error('conexão perdida'));
    await pass(5_000);
    expect(open).toHaveBeenCalledTimes(4);
    channel.stop();
  });

  test.each([401, 403, 404, 409])('recusa %i não insiste; a volta do app tenta de novo', async (status) => {
    const { channel, open } = channelWith(new ApiError(status, 'X', 'x'));
    channel.start();
    await pass(600_000);
    expect(open).toHaveBeenCalledTimes(1);
    channel.start();
    await pass(0);
    expect(open).toHaveBeenCalledTimes(2);
    channel.stop();
  });

  test('um minuto sem nenhum sinal encerra a conexão morta', async () => {
    const quiet = connection();
    const { channel, open, signals } = channelWith(quiet);
    channel.start();
    await pass(0);
    quiet.send(READY);
    await pass(50_000);
    quiet.send(': heartbeat 1\n\n');
    await pass(50_000);
    expect(signals[0].aborted).toBe(false);
    await pass(10_000);
    expect(signals[0].aborted).toBe(true);
    quiet.fail(new Error('abortada'));
    await pass(5_000);
    expect(open).toHaveBeenCalledTimes(2);
    channel.stop();
  });

  test('parada, não reconecta; chamada de novo durante a espera, apressa', async () => {
    const { channel, open, signals } = channelWith(new NetworkError(), new NetworkError());
    channel.start();
    await pass(100);
    channel.start();
    await pass(0);
    expect(open).toHaveBeenCalledTimes(2);
    channel.stop();
    await pass(600_000);
    expect(open).toHaveBeenCalledTimes(2);
    expect(signals.every((signal) => signal.aborted)).toBe(true);
  });
});

describe('com o app aberto', () => {
  let follow: ReturnType<typeof followAppState>;
  beforeEach(() => {
    follow = followAppState();
  });
  afterEach(() => jest.restoreAllMocks());

  function Probe() {
    useLiveUpdates();
    useAlertCounts();
    return <View />;
  }

  test('busca as notificações de novo a cada evento e fecha a conexão em segundo plano', async () => {
    const streams = [connection(), connection()];
    const signals: AbortSignal[] = [];
    const response = jest.spyOn(api, 'response').mockImplementation(async (_m, _p, _b, options) => {
      signals.push(options!.signal!);
      return streams[signals.length - 1].response;
    });
    await openScreen('/sonda', { sonda: Probe });
    await waitFor(() => expect(response).toHaveBeenCalledTimes(1));
    expect(response.mock.calls[0].slice(0, 2)).toEqual(['GET', '/events/stream']);
    expect(response.mock.calls[0][3]?.headers).toEqual({ Accept: 'text/event-stream' });
    const before = server.sent('GET /alerts/counts').length;
    await act(async () => {
      streams[0].send(`${READY}event: alert.created\ndata: {"payload":{"category":"TASK"}}\n\n`);
      await jest.advanceTimersByTimeAsync(1_100);
    });
    // Os dois eventos chegaram juntos: uma busca só.
    expect(server.sent('GET /alerts/counts')).toHaveLength(before + 1);

    await act(async () => follow('inactive'));
    expect(signals[0].aborted).toBe(false);
    await act(async () => follow('background'));
    expect(signals[0].aborted).toBe(true);
    await act(async () => follow('active'));
    await waitFor(() => expect(response).toHaveBeenCalledTimes(2));
    await act(async () => screen.unmount());
    expect(signals[1].aborted).toBe(true);
  });

  test('a volta da internet reconecta na hora', async () => {
    const response = jest.spyOn(api, 'response').mockRejectedValue(new NetworkError());
    await openScreen('/sonda', { sonda: Probe });
    await waitFor(() => expect(response).toHaveBeenCalledTimes(1));
    await act(async () => {
      onlineManager.setOnline(false);
      onlineManager.setOnline(true);
    });
    await waitFor(() => expect(response).toHaveBeenCalledTimes(2));
  });
});
