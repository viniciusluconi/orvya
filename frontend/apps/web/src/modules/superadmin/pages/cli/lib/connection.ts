import { reactive } from './reactive';
import { HttpError, OFFLINE, sessionOver, ticket } from './http';
import { PROTOCOL, Refused, TERMINAL, pack, unpack, type Message, type Reason } from './protocol';

/** O que a tela faz com o que chega do servidor. */
export interface Handlers {
  message: (message: Message) => void;
  data: (channel: number, id: number, bytes: Uint8Array) => void;
  /** A conexão caiu; a retomada começa sozinha. */
  dropped: () => void;
  /** O que já foi recebido de cada terminal, para a retomada continuar dali. */
  seen: () => Record<number, number>;
  /** A tela foi solta. */
  closed: (reason: Reason) => void;
}

/** A resposta à senha. `left`: tentativas que sobram; `seconds`: a pausa que falta. */
export type Entry =
  | { ok: true }
  | {
      ok: false;
      reason: 'password' | 'blocked' | 'failed' | 'session' | 'offline';
      left?: number | null;
      seconds?: number;
      message?: string;
    };

const BEAT = 10_000;
/** Sem nada do servidor por este tempo depois de uma batida, a conexão morreu sem avisar (o notebook dormiu, a rede mudou). */
const SILENCE = 10_000;
/** O serviço guarda a chave da retomada por dez minutos. */
const RESUME = 10 * 60_000;
const WAITS = [300, 1000, 2000, 4000, 8000, 15_000];
/** Até a conexão abrir e, dela em diante, até a resposta: o servidor demora de propósito para recusar uma senha. */
const OPENING = 10_000;
const ANSWER = 45_000;

/**
 * A conexão da CLI. A senha do root vai na primeira mensagem e não fica guardada em lugar nenhum. O serviço responde com
 * uma chave que vale uma vez: com ela, só na memória desta página, uma queda da rede retoma os terminais sozinha.
 */
export class Connection {
  readonly state = reactive({
    online: false,
    latency: null as number | null,
    next: null as number | null,
    idle: 30,
    keep: 480,
  });
  private socket: WebSocket | null = null;
  private key: string | null = null;
  private handlers: Handlers | null = null;
  private waiting: (() => void)[] = [];
  private pending = new Map<number, { resolve: (value: never) => void; reject: (error: Refused) => void }>();
  private number = 0;
  /** A batida que ainda não teve resposta, a última que saiu, a última notícia do servidor e o que faltava enviar. */
  private asked: number | null = null;
  private beaten = 0;
  private heard = 0;
  private left = 0;
  private used = false;
  private timer: ReturnType<typeof setInterval> | undefined;
  private wake: (() => void) | null = null;

  constructor(private path: string) {
    this.timer = setInterval(() => this.watch(), 1000);
    window.addEventListener('online', this.hurry);
    window.addEventListener('offline', this.lost);
    document.addEventListener('visibilitychange', this.hurry);
  }

  /** Liga a tela; o que chegou antes dela é entregue agora, na ordem. */
  listen(handlers: Handlers): void {
    this.handlers = handlers;
    this.waiting.splice(0).forEach((deliver) => deliver());
  }

  // ---------------------------------------------------------------- entrar
  async enter(password: string): Promise<Entry> {
    let answer: Message | null;
    try {
      answer = await this.open({ t: 'login', password });
    } catch (e) {
      return {
        ok: false,
        reason: sessionOver(e) ? 'session' : 'offline',
        message: e instanceof HttpError ? e.message : OFFLINE,
      };
    }
    if (!answer) return { ok: false, reason: 'offline', message: 'Sem resposta do servidor. Tente de novo.' };
    if (answer.t === 'ready') return { ok: true };
    const seconds = Number(answer.seconds ?? 0);
    if (answer.reason === 'failed') return { ok: false, reason: 'failed' };
    return {
      ok: false,
      reason: seconds > 0 ? 'blocked' : 'password',
      left: answer.left as number | null,
      seconds,
    };
  }

  /** Abre a conexão com a primeira mensagem, a senha ou a chave, e devolve a resposta a ela (null: fechou sem responder). */
  private async open(first: Message): Promise<Message | null> {
    const pass = await ticket();
    const url = new URL(this.path, window.location.href);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    return new Promise((resolve) => {
      const socket = new WebSocket(url, [PROTOCOL, pass]);
      let limit = setTimeout(() => socket.close(), OPENING);
      let answered = false;
      socket.binaryType = 'arraybuffer';
      socket.onopen = () => {
        clearTimeout(limit);
        limit = setTimeout(() => socket.close(), ANSWER);
        socket.send(JSON.stringify(first));
      };
      socket.onmessage = ({ data }) => {
        if (answered) return void (this.socket === socket && this.receive(data));
        answered = true;
        clearTimeout(limit);
        const message = JSON.parse(data as string) as Message;
        if (message.t === 'ready') this.take(socket, message);
        resolve(message);
      };
      socket.onclose = () => {
        clearTimeout(limit);
        if (!answered) resolve(null);
        else if (this.socket === socket) this.drop();
      };
    });
  }

  private take(socket: WebSocket, ready: Message): void {
    this.socket = socket;
    this.key = ready.key as string;
    this.asked = null;
    this.heard = performance.now();
    Object.assign(this.state, { online: true, next: null, idle: ready.idle, keep: ready.keep });
    this.beat();
  }

  // ---------------------------------------------------------------- o que chega
  private deliver(run: (handlers: Handlers) => void): void {
    if (this.handlers) run(this.handlers);
    else this.waiting.push(() => run(this.handlers!));
  }

  private receive(data: string | ArrayBuffer): void {
    this.heard = performance.now();
    if (typeof data !== 'string') {
      const { channel, id, bytes } = unpack(data);
      return this.deliver((h) => h.data(channel, id, bytes));
    }
    const message = JSON.parse(data) as Message;
    if (message.t === 'pong') {
      this.asked = null;
      this.state.latency = Math.max(0, Math.round(performance.now() - Number(message.at)));
    } else if (message.t === 'result') {
      const request = this.pending.get(message.r as number);
      this.pending.delete(message.r as number);
      if (message.error) request?.reject(new Refused(message.error as string, message.code as string | null));
      else request?.resolve(message.data as never);
    } else if (message.t === 'locked') this.close(message.reason as Reason);
    else this.deliver((h) => h.message(message));
  }

  // ---------------------------------------------------------------- pedidos
  send(message: Message): void {
    this.socket?.send(JSON.stringify(message));
  }

  /** Pedido com resposta: o resultado, ou a recusa com a frase do servidor. */
  request<T = void>(t: string, fields: Record<string, unknown> = {}): Promise<T> {
    return new Promise((resolve, reject) => {
      if (!this.socket) return reject(new Refused('Sem conexão com o servidor.', 'offline'));
      const r = ++this.number;
      this.pending.set(r, { resolve: resolve as (value: never) => void, reject });
      this.send({ t, r, ...fields });
    });
  }

  data(channel: number, id: number, content: Uint8Array | string): void {
    this.socket?.send(pack(channel, id, content));
    // Quem digita descobre logo que a conexão morreu, sem esperar a próxima batida.
    if (channel === TERMINAL && this.asked === null && performance.now() - this.beaten > 3000) this.beat();
  }

  options(idle: number, keep: number): void {
    Object.assign(this.state, { idle, keep });
    this.send({ t: 'options', idle, keep });
  }

  /** A pessoa está usando a tela sem digitar no terminal (rolando, lendo os arquivos): vai na próxima batida. */
  touch(): void {
    this.used = true;
  }

  private beat(): void {
    if (!this.socket) return;
    this.beaten = performance.now();
    this.asked ??= this.beaten;
    this.send({ t: 'ping', at: this.beaten, ...(this.used ? { used: true } : {}) });
    this.used = false;
  }

  /** De segundo em segundo: bate na hora certa e dá por morta a conexão em que nada chega nem sai. */
  private watch(): void {
    if (!this.socket) return;
    const now = performance.now();
    if (this.socket.bufferedAmount !== this.left) [this.left, this.heard] = [this.socket.bufferedAmount, now];
    if (this.asked !== null && now - Math.max(this.asked, this.heard) > SILENCE) this.drop();
    else if (now - this.beaten >= BEAT) this.beat();
  }

  // ---------------------------------------------------------------- queda e retomada
  private drop(): void {
    const socket = this.socket;
    this.socket = null;
    if (socket) {
      socket.onclose = null;
      socket.close();
    }
    Object.assign(this.state, { online: false, latency: null });
    this.pending.forEach((request) =>
      request.reject(new Refused('A conexão caiu antes da resposta.', 'offline')),
    );
    this.pending.clear();
    this.deliver((h) => h.dropped());
    if (this.key) void this.retry();
  }

  private async retry(): Promise<void> {
    const until = Date.now() + RESUME;
    for (let i = 0; this.key && Date.now() < until; i++) {
      const wait = WAITS[Math.min(i, WAITS.length - 1)];
      this.state.next = Date.now() + wait;
      await new Promise<void>((resolve) => {
        this.wake = resolve;
        setTimeout(resolve, wait);
      });
      this.state.next = null;
      if (!this.key) return;
      try {
        const answer = await this.open({ t: 'resume', key: this.key, seen: this.handlers?.seen() ?? {} });
        if (answer?.t === 'ready') return;
        if (answer) break;
      } catch (e) {
        // A sessão do Orvya acabou, ou o acesso à CLI: só entrando de novo.
        if (sessionOver(e)) return this.close('access');
      }
    }
    if (this.key) this.close('expired');
  }

  /** Confere agora, sem esperar a vez: a internet voltou, a aba voltou à frente ou a pessoa pediu. */
  readonly hurry = (): void => {
    if (document.hidden) return;
    if (this.socket) this.beat();
    else this.wake?.();
  };

  /** O computador ficou sem rede: a tela diz na hora, e a volta dela retoma. */
  private readonly lost = (): void => {
    if (this.socket) this.drop();
  };

  // ---------------------------------------------------------------- sair
  /** Guarda a tela: os terminais seguem no servidor. Sem conexão, a página se fecha sozinha, com o motivo dela. */
  lock(reason: Reason = 'asked'): void {
    if (this.socket) this.send({ t: 'lock' });
    else this.close(reason);
  }

  /** Encerra os terminais. */
  end(): void {
    if (this.socket) this.send({ t: 'end' });
    else this.close('asked');
  }

  private close(reason: Reason): void {
    const socket = this.socket;
    this.socket = this.key = null;
    if (socket) {
      socket.onclose = null;
      socket.close();
    }
    this.state.online = false;
    this.state.next = null;
    this.pending.forEach((request) => request.reject(new Refused('A CLI foi fechada.', 'offline')));
    this.pending.clear();
    this.deliver((h) => h.closed(reason));
  }

  dispose(): void {
    this.key = null;
    this.handlers = null;
    clearInterval(this.timer);
    window.removeEventListener('online', this.hurry);
    window.removeEventListener('offline', this.lost);
    document.removeEventListener('visibilitychange', this.hurry);
    this.wake?.();
    if (this.socket) {
      this.socket.onclose = null;
      this.socket.close();
      this.socket = null;
    }
  }
}
