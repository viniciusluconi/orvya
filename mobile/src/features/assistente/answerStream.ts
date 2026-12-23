import { readStream, type StreamEvent, type StreamResponse } from './stream';

/** O texto entra na tela em lotes: desenhar a cada palavra pesaria no celular. */
const FLUSH_MS = 80;
/** O servidor não dá sinal enquanto pensa. Depois disto, a ligação pode ter morrido sem aviso. */
const SILENCE_MS = 45_000;

/** A ligação por onde uma resposta chega a esta tela. */
export class AnswerStream {
  /** O servidor já tem o pedido: daqui em diante ele termina a resposta mesmo sem esta tela. */
  started = false;
  /** A resposta terminou; a ligação pode seguir aberta à espera do título da conversa. */
  finished = false;
  private readonly controller = new AbortController();
  private text = '';
  private flushTimer: ReturnType<typeof setTimeout> | undefined;
  private silenceTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly onEvent: (event: StreamEvent) => void,
    private readonly onSilence: () => void,
  ) {}

  /** Lê até o fim. Falha quando o servidor recusa o pedido, a ligação cai ou `close` é chamado. */
  async read(open: (signal: AbortSignal) => Promise<StreamResponse>) {
    this.watch();
    try {
      await readStream(await open(this.controller.signal), (event) => this.take(event));
      this.flush();
    } finally {
      clearTimeout(this.flushTimer);
      clearTimeout(this.silenceTimer);
    }
  }

  close() {
    this.controller.abort();
  }

  /** Entrega o texto que chegou desde a última vez. */
  flush() {
    clearTimeout(this.flushTimer);
    this.flushTimer = undefined;
    const { text } = this;
    this.text = '';
    if (text) this.onEvent({ type: 'text', text });
  }

  private take(event: StreamEvent) {
    this.watch();
    if (event.type === 'text') {
      this.text += event.text;
      this.flushTimer ??= setTimeout(() => this.flush(), FLUSH_MS);
      return;
    }
    this.flush();
    if (event.type === 'start' || event.type === 'approval') this.started = true;
    if (event.type === 'done' || event.type === 'error') this.finished = true;
    this.onEvent(event);
  }

  private watch() {
    clearTimeout(this.silenceTimer);
    this.silenceTimer = setTimeout(this.onSilence, SILENCE_MS);
  }
}
