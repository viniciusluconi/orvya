import WebSocket from 'ws';

/** CDP mínimo: cada comando tem prazo e seus callbacks e timers saem em qualquer desfecho. */
export class Cdp {
  private nextId = 1;
  private readonly pending = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }
  >();

  private constructor(
    private readonly socket: WebSocket,
    onClose: () => void,
  ) {
    socket.on('message', (data) => {
      let message: { id?: number; result?: unknown; error?: { message?: string } };
      try {
        message = JSON.parse(data.toString());
      } catch {
        return;
      }
      if (typeof message.id !== 'number') return;
      const waiting = this.pending.get(message.id);
      if (!waiting) return;
      this.pending.delete(message.id);
      clearTimeout(waiting.timer);
      if (message.error) waiting.reject(new Error(message.error.message ?? 'Erro do navegador.'));
      else waiting.resolve(message.result);
    });
    socket.on('close', () => {
      this.rejectPending();
      onClose();
    });
    socket.on('error', () => undefined);
  }

  get pendingCount(): number {
    return this.pending.size;
  }

  static connect(url: string, onClose: () => void, timeoutMs = 10_000): Promise<Cdp> {
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(url, {
        perMessageDeflate: false,
        maxPayload: 64 * 1024 * 1024,
        handshakeTimeout: timeoutMs,
      });
      socket.once('open', () => resolve(new Cdp(socket, onClose)));
      socket.once('error', reject);
    });
  }

  send<T = Record<string, unknown>>(
    method: string,
    params: object = {},
    sessionId?: string,
    timeoutMs = 130_000,
  ): Promise<T> {
    if (this.socket.readyState !== WebSocket.OPEN) return Promise.reject(new Error('O navegador fechou.'));
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('Tempo esgotado no comando do navegador.'));
      }, timeoutMs);
      timer.unref();
      this.pending.set(id, { resolve: resolve as (value: unknown) => void, reject, timer });
      this.socket.send(
        JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }),
        (error) => {
          if (!error || !this.pending.delete(id)) return;
          clearTimeout(timer);
          reject(error);
        },
      );
    });
  }

  private rejectPending(): void {
    for (const waiting of this.pending.values()) {
      clearTimeout(waiting.timer);
      waiting.reject(new Error('O navegador fechou.'));
    }
    this.pending.clear();
  }

  close(): void {
    this.rejectPending();
    this.socket.close();
  }
}
