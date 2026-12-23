import { ApiError } from '@/lib/errors';
import type { TransportResponse } from '@/lib/transport';

/** O servidor manda um sinal a cada 25 s; sem nenhum byte por este tempo, a conexão morreu sem avisar. */
const SILENCE = 60_000;
const FIRST_DELAY = 5_000;
const LONGEST_DELAY = 60_000;

/** Lê `text/event-stream` em pedaços de qualquer tamanho. Comentários (o sinal de vida do servidor) são ignorados. */
export function eventReader(handlers: {
  event: (name: string, data: string) => void;
  retry: (ms: number) => void;
}) {
  let rest = '';
  let name = '';
  let data: string[] = [];
  const line = (text: string) => {
    if (!text) {
      if (name || data.length) handlers.event(name || 'message', data.join('\n'));
      name = '';
      data = [];
      return;
    }
    const colon = text.indexOf(':');
    const field = colon < 0 ? text : text.slice(0, colon);
    const value = colon < 0 ? '' : text.slice(colon + 1).replace(/^ /, '');
    if (field === 'event') name = value;
    else if (field === 'data') data.push(value);
    else if (field === 'retry' && /^\d+$/.test(value)) handlers.retry(Number(value));
  };
  return (chunk: string) => {
    const lines = (rest + chunk).split(/\r?\n/);
    rest = lines.pop() ?? '';
    lines.forEach(line);
  };
}

/**
 * Espera até reconectar. Depois de uma conexão que funcionou ou quando o servidor pede um tempo (cheio, em manutenção),
 * vale o pedido dele; a cada falha seguida, dobra até um minuto. O acréscimo aleatório evita que todos voltem juntos.
 */
export function reconnectDelay(failures: number, asked: number | undefined, random: number): number {
  const base = failures ? Math.min(LONGEST_DELAY, FIRST_DELAY * 2 ** (failures - 1)) : (asked ?? FIRST_DELAY);
  return Math.round(Math.max(base, asked ?? 0) * (1 + random / 4));
}

/** Sessão encerrada, sem acesso ou de outro escritório: insistir não adianta, e quem decide é a sessão do app. */
const REFUSALS = [401, 403, 404, 409];
const refused = (error: unknown) => error instanceof ApiError && REFUSALS.includes(error.status);

interface EventChannel {
  /** Abre a conexão. Já aberta, só apressa uma reconexão que esteja esperando. */
  start: () => void;
  stop: () => void;
}

/**
 * Conexão que fica aberta recebendo eventos do servidor. O React Native não tem `EventSource`: aqui estão a leitura, a
 * reconexão e a percepção de que a conexão morreu.
 */
export function eventChannel({
  open,
  onEvent,
  random = Math.random,
}: {
  open: (signal: AbortSignal) => Promise<Pick<TransportResponse, 'body'>>;
  onEvent: (name: string, data: string) => void;
  random?: () => number;
}): EventChannel {
  let running: AbortController | null = null;
  let hurry: (() => void) | null = null;

  const wait = (ms: number, signal: AbortSignal) =>
    new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', done);
        hurry = null;
        resolve();
      };
      const timer = setTimeout(done, ms);
      signal.addEventListener('abort', done);
      hurry = done;
    });

  /** Uma conexão, do começo ao fim. Devolve o intervalo que o servidor pediu e se algum evento chegou. */
  const listen = async (signal: AbortSignal) => {
    const connection = new AbortController();
    const cancel = () => connection.abort();
    signal.addEventListener('abort', cancel);
    let silence = setTimeout(cancel, SILENCE);
    let asked: number | undefined;
    let worked = false;
    try {
      const { body } = await open(connection.signal);
      const reader = body?.getReader();
      if (!reader) return { asked, worked };
      const decoder = new TextDecoder();
      const read = eventReader({
        event: (name, data) => {
          worked = true;
          if (!signal.aborted) onEvent(name, data);
        },
        retry: (ms) => {
          asked = ms;
        },
      });
      while (true) {
        const { done, value } = await reader.read();
        if (done) return { asked, worked };
        clearTimeout(silence);
        silence = setTimeout(cancel, SILENCE);
        read(decoder.decode(value, { stream: true }));
      }
    } catch (error) {
      if (refused(error)) throw error;
      return { asked, worked };
    } finally {
      clearTimeout(silence);
      signal.removeEventListener('abort', cancel);
      connection.abort();
    }
  };

  const run = async (signal: AbortSignal) => {
    let failures = 0;
    while (!signal.aborted) {
      const { asked, worked } = await listen(signal);
      if (signal.aborted) return;
      // Resposta só com o intervalo é um pedido para voltar depois, e não uma falha.
      failures = worked || asked !== undefined ? 0 : failures + 1;
      await wait(reconnectDelay(failures, asked, random()), signal);
    }
  };

  return {
    start() {
      if (running) {
        hurry?.();
        return;
      }
      const mine = new AbortController();
      running = mine;
      void run(mine.signal)
        .catch(() => undefined)
        .finally(() => {
          if (running === mine) running = null;
        });
    },
    stop() {
      running?.abort();
      running = null;
    },
  };
}
