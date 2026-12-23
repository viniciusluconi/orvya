import { markRaw, reactive, shallowReactive } from './reactive';
import { Terminal, type IDecoration, type IMarker, type ITerminalOptions } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon } from '@xterm/addon-search';
import { SerializeAddon } from '@xterm/addon-serialize';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { WebglAddon } from '@xterm/addon-webgl';
import { pastedOf, type Pasted } from './clipboard';
import { fontOf, isMac, isTouch, preferences, type Preferences } from './preferences';
import { ansi, mix, schemeOf, themeOf } from './themes';
import type { Replay } from './protocol';

/** O que o terminal pede à tela em que está. */
export interface Host {
  /** O que sai do terminal para o programa: teclas, texto colado e as respostas automáticas do próprio terminal. */
  input: (session: Session, data: string) => void;
  send: (session: Session, data: Uint8Array) => void;
  resized: (session: Session) => void;
  drawn: (session: Session, position: number) => void;
  ended: (session: Session) => void;
  finished: (session: Session, command: Command) => void;
  rang: (session: Session) => void;
  paste: (session: Session, pasted: Pasted) => void;
  /** Colar sem o evento do navegador: a página lê a área de transferência. */
  fetch: (session: Session) => void;
  /** `program`: quem copiou foi o programa, e não a pessoa pela seleção do terminal. */
  copied: (text: string, program?: boolean) => void;
  notified: (session: Session, text: string) => void;
  /** Um endereço na saída: `hidden` quando o texto não é o próprio endereço. */
  link: (url: string, hidden: boolean) => void;
  hint: (event: MouseEvent | null, text?: string) => void;
  marked: (session: Session, command: Command, event: MouseEvent) => void;
}

/** Um comando que rodou no terminal, com o lugar dele na tela (as marcas do shell.bash). */
export interface Command {
  id: number;
  text: string;
  folder: string;
  prompt: IMarker;
  output: IMarker;
  end: IMarker | null;
  /** A saída não terminou em linha nova: a última linha é dela também. */
  tail: boolean;
  /** Quando começou e quanto levou, em ms; null no que veio da saída guardada. */
  at: number | null;
  took: number | null;
  code: number | null;
}

export interface SearchOptions {
  caseSensitive: boolean;
  wholeWord: boolean;
  regex: boolean;
}

const MOST_COMMANDS = 500;
/** De quanto em quanto a tela confirma o que desenhou: bem abaixo do que o agente deixa a caminho (512 KB). */
const CONFIRM = 64 * 1024;
/** Com a aba do navegador escondida, o desenho quase para: até aqui, o que chega é confirmado sem esperar por ele. */
const HIDDEN = 8 * 1024 * 1024;
const RULER = 12;

/**
 * Um terminal da CLI: o xterm.js com o que a página soma a ele (as marcas dos comandos, a retomada da saída guardada, a
 * confirmação do que foi desenhado, a busca e a gravação). O elemento é um só e muda de painel sem se redesenhar.
 */
export class Session {
  readonly term: Terminal;
  readonly element = document.createElement('div');
  readonly state = reactive({
    process: '',
    folder: '',
    busy: false,
    title: '',
    cols: 80,
    rows: 24,
    /** Já apareceu na tela e tem o tamanho dela. */
    open: false,
    /** O shell terminou, com este código. */
    ended: null as { code: number } | null,
    /** Saída nova ou campainha com o terminal fora da vista. */
    news: false,
    rang: false,
    flash: false,
    progress: null as { value: number | null; tone: 'accent' | 'danger' | 'warning' } | null,
    selected: false,
    recording: null as number | null,
    last: null as { code: number; took: number | null } | null,
    found: null as { index: number; count: number } | null,
    away: false,
  });
  readonly commands = shallowReactive<Command[]>([]);
  running: Command | null = null;
  /** Aberto agora, e não trazido do servidor: um shell que termina logo no começo não some da tela. */
  readonly at = Date.now();

  private fitter = new FitAddon();
  private finder: SearchAddon | null = null;
  private writer: SerializeAddon | null = null;
  private gpu: WebglAddon | null = null;
  private images: { dispose: () => void } | null = null;
  private position = 0;
  private painted = 0;
  private confirmed = 0;
  private replaying = false;
  private until = 0;
  private sizes: [number, number, number][] = [];
  private exit: { code: number; end: number } | null = null;
  private prompt: IMarker | null = null;
  private typing: { marker: IMarker; column: number } | null = null;
  private typed: string | null = null;
  private decorations = new Map<Command, IDecoration>();
  private count = 0;
  private visible = false;
  private greet!: () => void;
  /** O shell mostrou o primeiro prompt: antes disso, o que se manda aparece fora do lugar. */
  readonly prompted = new Promise<void>((resolve) => (this.greet = resolve));
  private record: { start: number; events: string[]; decoder: TextDecoder } | null = null;

  constructor(
    readonly id: number,
    private host: Host,
    private mark: () => string,
    private server: () => string,
  ) {
    this.element.className = 'ods-cli-terminal';
    const term = (this.term = markRaw(
      new Terminal({ allowProposedApi: true, ...this.options(preferences) }),
    ));
    term.loadAddon(this.fitter);
    term.loadAddon(new Unicode11Addon());
    term.unicode.activeVersion = '11';
    term.loadAddon(
      new WebLinksAddon((event, url) => this.follow(event) && host.link(url, false), {
        hover: (event) => host.hint(event, isTouch() ? '' : `${isMac ? '⌘' : 'Ctrl'} + clique para abrir`),
        leave: () => host.hint(null),
      }),
    );
    term.onData((data) => !this.replaying && host.input(this, data));
    term.onBinary(
      (data) =>
        !this.replaying &&
        host.send(
          this,
          Uint8Array.from(data, (c) => c.charCodeAt(0)),
        ),
    );
    term.onResize(({ cols, rows }) => {
      Object.assign(this.state, { cols, rows });
      this.keep('r', `${cols}x${rows}`);
      if (!this.replaying) host.resized(this);
    });
    term.onTitleChange((title) => (this.state.title = title.slice(0, 200)));
    term.onBell(() => !this.replaying && host.rang(this));
    term.onSelectionChange(() => {
      this.state.selected = term.hasSelection();
      if (preferences.copyOnSelect && term.hasSelection()) host.copied(term.getSelection());
    });
    term.onScroll(() => this.look());
    term.attachCustomKeyEventHandler((e) => this.allows(e));
    this.listen();
  }

  /** Ctrl+C e Ctrl+V como no Terminal do Windows, para quem prefere: copiar quando há texto selecionado, e colar. */
  private allows(e: KeyboardEvent): boolean {
    if (e.type !== 'keydown' || !e.ctrlKey || e.shiftKey || e.altKey || e.metaKey) return true;
    const key = e.key.toLowerCase();
    // No Claude Code, o Ctrl+V cola imagem, mas ele a procura no servidor: quem a tem é este navegador.
    if (key === 'v' && (preferences.windowsKeys || this.state.process === 'claude')) {
      if (isMac) {
        // no Mac, o navegador só cola com ⌘V
        e.preventDefault();
        this.host.fetch(this);
      }
      return false; // o navegador cola, e o que veio passa pela conferência da página
    }
    if (!preferences.windowsKeys || key !== 'c' || !this.term.hasSelection()) return true;
    e.preventDefault();
    this.host.copied(this.term.getSelection());
    this.term.clearSelection();
    return false;
  }

  // ---------------------------------------------------------------- aparência
  private options(p: Preferences): ITerminalOptions {
    const scheme = schemeOf(p.scheme);
    return {
      theme: themeOf(scheme),
      fontFamily: fontOf(p),
      fontSize: p.size,
      lineHeight: p.line,
      fontWeightBold: 700,
      cursorStyle: p.cursor,
      cursorBlink: p.blink,
      cursorInactiveStyle: 'outline',
      minimumContrastRatio: Number(p.contrast),
      scrollback: p.scrollback,
      screenReaderMode: p.reader,
      macOptionIsMeta: p.optionMeta,
      macOptionClickForcesSelection: true,
      rightClickSelectsWord: false,
      overviewRuler: { width: RULER },
      linkHandler: {
        activate: (event, url) => this.follow(event) && this.host.link(url, true),
        hover: (event, url) =>
          this.host.hint(event, isTouch() ? '' : `${isMac ? '⌘' : 'Ctrl'} + clique para abrir ${url}`),
        leave: () => this.host.hint(null),
      },
    };
  }

  /** As preferências mudaram: vale na hora, em todos os terminais. */
  dress(): void {
    Object.assign(this.term.options, this.options(preferences));
    this.draw();
    this.commands.forEach((command) => this.decorate(command));
    void this.illustrate();
    this.fit();
  }

  /** Abrir um endereço pede o Ctrl (ou o ⌘), para um clique no terminal nunca levar a outro lugar; no celular, o toque basta. */
  private follow(event: MouseEvent): boolean {
    return isTouch() || (isMac ? event.metaKey : event.ctrlKey);
  }

  // ---------------------------------------------------------------- na tela
  mount(container: HTMLElement): void {
    container.append(this.element);
    if (!this.term.element) {
      this.term.open(this.element);
      this.term.textarea?.setAttribute('aria-label', 'Terminal');
      // Antes do xterm: o que foi colado passa pela conferência da página.
      this.element.addEventListener(
        'paste',
        (e) => {
          e.preventDefault();
          e.stopPropagation();
          this.host.paste(this, pastedOf(e.clipboardData));
        },
        true,
      );
      this.slide();
      void this.illustrate();
    }
    this.state.open = true;
    this.visible = true;
    this.state.news = this.state.rang = false;
    this.draw();
    this.fit();
  }

  /** Rolar com o dedo: o xterm só conhece a roda do mouse, que também serve aos programas de tela cheia. */
  private slide(): void {
    let from = 0;
    this.element.addEventListener('touchstart', (e) => (from = e.touches[0].clientY), { passive: true });
    this.element.addEventListener(
      'touchmove',
      (e) => {
        const { clientX, clientY } = e.touches[0];
        e.preventDefault();
        this.element.querySelector('.xterm-screen')?.dispatchEvent(
          new WheelEvent('wheel', {
            deltaY: from - clientY,
            clientX,
            clientY,
            bubbles: true,
            cancelable: true,
          }),
        );
        from = clientY;
      },
      { passive: false },
    );
  }

  /** Fora da vista, o terminal segue recebendo a saída, sem gastar a placa de vídeo. */
  unmount(container: HTMLElement): void {
    if (this.element.parentElement !== container) return; // já está em outro painel
    this.element.remove();
    this.visible = false;
    this.draw();
  }

  fit(): void {
    if (this.replaying || !this.visible || !this.element.clientWidth) return;
    const size = this.fitter.proposeDimensions();
    if (!size || !(size.cols >= 2) || !(size.rows >= 1)) return;
    const cols = Math.min(1000, size.cols);
    const rows = Math.min(500, size.rows);
    if (cols !== this.term.cols || rows !== this.term.rows) this.term.resize(cols, rows);
  }

  /** Liga a placa de vídeo só no terminal à vista; sem ela, o xterm desenha com elementos da página. */
  private draw(): void {
    const wanted = preferences.gpu && this.visible && !!this.term.element;
    if (wanted === !!this.gpu) return;
    if (!wanted) {
      this.gpu?.dispose();
      this.gpu = null;
      return;
    }
    try {
      const gpu = new WebglAddon();
      gpu.onContextLoss(() => {
        gpu.dispose();
        if (this.gpu === gpu) this.gpu = null;
      });
      this.term.loadAddon(gpu);
      this.gpu = gpu;
    } catch {
      this.gpu = null; // navegador sem WebGL2
    }
  }

  /** Imagens no terminal (SIXEL e iTerm2), só para quem liga. */
  private async illustrate(): Promise<void> {
    if (!preferences.images) {
      this.images?.dispose();
      this.images = null;
    } else if (!this.images && this.term.element) {
      const { ImageAddon } = await import('@xterm/addon-image');
      if (this.images || !preferences.images) return;
      const images = new ImageAddon({ storageLimit: 64 });
      this.term.loadAddon(images);
      this.images = images;
    }
  }

  focus(): void {
    this.term.focus();
  }

  private look(): void {
    const buffer = this.term.buffer.active;
    this.state.away = buffer.viewportY < buffer.baseY;
  }

  // ---------------------------------------------------------------- saída
  /** O servidor vai mandar a saída guardada: do começo, com a tela limpa, ou só o que faltou. */
  replay({ start, end, fresh, modes, sizes }: Replay): void {
    if (fresh) {
      this.write('', () => this.clean());
      if (modes) this.write(modes);
      this.sizes = [...sizes];
    }
    this.position = this.painted = this.confirmed = start;
    this.exit = null;
    this.until = end;
    this.replaying = end > start || fresh;
    if (this.replaying && end === start) this.write('', () => this.settle());
  }

  private clean(): void {
    this.term.reset();
    this.commands.splice(0);
    this.decorations.clear();
    this.prompt = this.typing = this.running = null;
  }

  private settle(): void {
    if (!this.replaying || this.painted < this.until) return;
    this.replaying = false;
    this.fit();
    this.host.resized(this); // o servidor pode estar com o tamanho da tela anterior
    this.look();
  }

  receive(bytes: Uint8Array): void {
    this.recordOutput(bytes);
    while (bytes.length) {
      // Na saída guardada, cada trecho é desenhado no tamanho em que foi escrito, e no fim tudo se ajusta ao desta tela.
      while (this.sizes.length && this.sizes[0][0] <= this.position) {
        const [, cols, rows] = this.sizes.shift()!;
        this.write('', () => this.term.resize(cols, rows));
      }
      const length = this.sizes.length
        ? Math.min(bytes.length, this.sizes[0][0] - this.position)
        : bytes.length;
      const end = (this.position += length);
      this.write(bytes.subarray(0, length), () => {
        this.painted = Math.max(this.painted, end);
        this.confirm(end);
        this.settle();
        this.finish();
      });
      bytes = bytes.subarray(length);
    }
    if (document.hidden && this.position - this.painted < HIDDEN) this.confirm(this.position);
    if (!this.visible && !this.replaying) this.state.news = true;
  }

  private write(data: string | Uint8Array, done?: () => void): void {
    this.term.write(data, done);
  }

  private confirm(position: number): void {
    if (position - this.confirmed < CONFIRM) return;
    this.confirmed = position;
    this.host.drawn(this, position);
  }

  /** O que já chegou, para a retomada seguir daqui. */
  get seen(): number {
    return this.position;
  }

  /** O shell terminou; o aviso pode chegar antes do fim da saída. */
  stop(code: number, end: number): void {
    this.exit = { code, end };
    this.write('', () => this.finish());
  }

  private finish(): void {
    if (!this.exit || this.painted < this.exit.end || this.state.ended) return;
    this.state.ended = { code: this.exit.code };
    this.state.busy = false;
    this.host.ended(this);
  }

  // ---------------------------------------------------------------- o que os programas dizem ao terminal
  private listen(): void {
    const { parser } = this.term;
    const on = (code: number, run: (data: string) => void) =>
      parser.registerOscHandler(code, (data) => (run(data), true));
    // A pasta do shell, na hora (o servidor também diz, de segundo em segundo). A de um contêiner ou de outro servidor não conta.
    on(7, (data) => {
      const match = /^file:\/\/([^/]*)(\/.*)$/.exec(data);
      if (!match || (match[1] && match[1] !== this.server())) return;
      try {
        this.state.folder = decodeURIComponent(match[2]);
      } catch {
        // nome de pasta que não é texto
      }
    });
    on(9, (data) => (data.startsWith('4;') ? this.advance(data) : this.notify(data)));
    on(
      777,
      (data) =>
        data.startsWith('notify;') && this.notify(data.split(';').slice(1).filter(Boolean).join(': ')),
    );
    // Copiar pelo programa (Claude Code, vim, tmux): só escreve, nunca lê, e a tela avisa.
    on(52, (data) => {
      const text = data.split(';')[1] ?? '';
      if (this.replaying || !preferences.programsCopy || text === '?' || text.length > 1_400_000) return;
      try {
        this.host.copied(new TextDecoder().decode(Uint8Array.from(atob(text), (c) => c.charCodeAt(0))), true);
      } catch {
        // não é base64
      }
    });
    on(133, (data) => this.step(data));
    on(633, (data) => {
      const [kind, text, mark] = data.split(';');
      // Só o shell sabe a chave: a saída de um programa não se passa por um comando digitado. Sem texto: o histórico não o guardou.
      if (kind === 'E' && mark === this.mark())
        this.typed = text.replace(
          /\\(\\|x3b|x0a)/g,
          (_, c: string) => ({ '\\': '\\', x3b: ';', x0a: '\n' })[c] ?? '',
        );
    });
  }

  private notify(text: string): void {
    const plain = text
      .replace(/\p{Cc}/gu, ' ')
      .trim()
      .slice(0, 200);
    if (plain && !this.replaying) this.host.notified(this, plain);
  }

  /** O progresso que o programa informa (OSC 9;4): 1 em andamento, 2 com erro, 3 sem medida, 4 pausado. */
  private advance(data: string): void {
    const [, kind, value] = data.split(';').map(Number);
    const tones = { 1: 'accent', 2: 'danger', 3: 'accent', 4: 'warning' } as const;
    const tone = tones[kind as keyof typeof tones];
    this.state.progress = tone
      ? { value: kind === 3 ? null : Math.min(100, Math.max(0, value || 0)), tone }
      : null;
  }

  /** As marcas do shell: A, o prompt; B, o fim dele; C, o comando começou; D, terminou, com o código. */
  private step(data: string): void {
    if (this.term.buffer.active.type === 'alternate') return;
    const [kind, value] = data.split(';');
    if (kind === 'A') {
      if (!this.commands.some((c) => c.prompt === this.prompt)) this.prompt?.dispose();
      this.prompt = this.term.registerMarker(0) ?? null;
    } else if (kind === 'B') {
      this.greet();
      this.typing?.marker.dispose();
      const marker = this.term.registerMarker(0);
      this.typing = marker ? { marker, column: this.term.buffer.active.cursorX } : null;
    } else if (kind === 'C' && this.prompt && this.typed !== null) {
      const text = this.typed || this.shown();
      const output = text ? this.term.registerMarker(0) : null;
      this.typed = null;
      if (!output) return;
      const command: Command = {
        id: ++this.count,
        text,
        folder: this.state.folder,
        prompt: this.prompt,
        output,
        end: null,
        tail: false,
        at: this.replaying ? null : Date.now(),
        took: null,
        code: null,
      };
      this.running = command;
      this.commands.push(command);
      if (this.commands.length > MOST_COMMANDS) this.forget(this.commands.shift()!);
      this.decorate(command);
    } else if (kind === 'D' && this.running) {
      const command = this.running;
      this.running = null;
      Object.assign(command, {
        end: this.term.registerMarker(0) ?? null,
        tail: this.term.buffer.active.cursorX > 0,
        code: Number(value) || 0,
        took: command.at === null ? null : Date.now() - command.at,
      });
      this.state.last = { code: command.code!, took: command.took };
      this.state.progress = null;
      this.decorate(command);
      if (!this.replaying) this.host.finished(this, command);
    }
  }

  /**
   * O comando como está na tela, quando o histórico do shell não o guardou (começa com espaço, por exemplo). O de várias linhas
   * fica sem marca: na tela, ele vem com o sinal de continuação do shell no meio.
   */
  private shown(): string {
    const buffer = this.term.buffer.active;
    if (!this.typing || this.typing.marker.isDisposed) return '';
    let y = this.typing.marker.line;
    let text = buffer.getLine(y)?.translateToString(false, this.typing.column) ?? '';
    while (buffer.getLine(++y)?.isWrapped) text += buffer.getLine(y)!.translateToString(false);
    return y === buffer.baseY + buffer.cursorY ? text.trim() : '';
  }

  private forget(command: Command): void {
    this.decorations.get(command)?.dispose();
    this.decorations.delete(command);
    [command.prompt, command.output, command.end].forEach((marker) => marker?.dispose());
  }

  /** A marca ao lado do comando, na margem e na régua da rolagem: em andamento, certo ou com erro. */
  private decorate(command: Command): void {
    this.decorations.get(command)?.dispose();
    this.decorations.delete(command);
    if (!preferences.marks || command.prompt.isDisposed) return;
    const scheme = schemeOf(preferences.scheme);
    const kind = command.code === null ? 'running' : command.code === 0 ? 'right' : 'wrong';
    const color = { running: ansi(scheme, 8), right: ansi(scheme, 2), wrong: ansi(scheme, 1) }[kind];
    const decoration = this.term.registerDecoration({
      marker: command.prompt,
      width: 1,
      overviewRulerOptions: { color, position: 'left' },
    });
    if (!decoration) return;
    this.decorations.set(command, decoration);
    decoration.onRender((el) => {
      if (el.dataset.kind) return;
      el.dataset.kind = kind;
      el.classList.add('ods-cli-mark');
      el.style.setProperty('--mark', color);
      el.addEventListener('mousedown', (e) => e.stopPropagation());
      el.addEventListener('click', (e) => this.host.marked(this, command, e));
    });
  }

  // ---------------------------------------------------------------- texto
  /** As linhas do terminal como texto, juntando a que quebrou só porque a tela acabou. */
  text(from = 0, to = this.term.buffer.active.length): string {
    const buffer = this.term.buffer.active;
    const lines: string[] = [];
    for (let y = Math.max(0, from); y < Math.min(to, buffer.length); y++) {
      const line = buffer.getLine(y);
      if (!line) continue;
      const content = line.translateToString(!buffer.getLine(y + 1)?.isWrapped);
      if (line.isWrapped && lines.length) lines[lines.length - 1] += content;
      else lines.push(content);
    }
    return lines.join('\n').trimEnd();
  }

  outputOf(command: Command): string {
    if (command.output.isDisposed) return '';
    const end =
      command.end && !command.end.isDisposed
        ? command.end.line + (command.tail ? 1 : 0)
        : this.term.buffer.active.length;
    return this.text(command.output.line, end);
  }

  html(): string {
    if (!this.writer) this.term.loadAddon((this.writer = new SerializeAddon()));
    return this.writer.serializeAsHTML({ includeGlobalBackground: true });
  }

  /** Os comandos que ainda estão na tela, do mais antigo ao mais novo. */
  present(): Command[] {
    return this.commands.filter((command) => !command.prompt.isDisposed && command.prompt.line >= 0);
  }

  /** Leva ao comando anterior ou ao seguinte, com o primeiro logo abaixo da borda. */
  jump(step: -1 | 1): void {
    const top = this.term.buffer.active.viewportY;
    const lines = this.present().map((command) => command.prompt.line);
    const line = step < 0 ? lines.filter((l) => l < top).pop() : lines.find((l) => l > top);
    if (line !== undefined) this.term.scrollToLine(line);
    else if (step > 0) this.term.scrollToBottom();
  }

  // ---------------------------------------------------------------- busca
  search(text: string, options: SearchOptions, back = false, typing = false): void {
    if (!this.finder) {
      this.finder = new SearchAddon({ highlightLimit: 5000 });
      this.term.loadAddon(this.finder);
      this.finder.onDidChangeResults(
        ({ resultIndex, resultCount }) => (this.state.found = { index: resultIndex, count: resultCount }),
      );
    }
    if (!text) return this.calm();
    const scheme = schemeOf(preferences.scheme);
    const color = ansi(scheme, 3);
    const settings = {
      ...options,
      incremental: typing,
      decorations: {
        matchBackground: mix(scheme.background, color, 0.3),
        activeMatchBackground: mix(scheme.background, color, 0.65),
        matchOverviewRuler: mix(scheme.background, color, 0.6),
        activeMatchColorOverviewRuler: color,
      },
    };
    try {
      const found = back ? this.finder.findPrevious(text, settings) : this.finder.findNext(text, settings);
      if (!found) this.state.found = { index: -1, count: 0 };
    } catch {
      this.state.found = { index: -1, count: 0 }; // expressão regular pela metade
    }
  }

  /** Fim da busca: some o destaque. */
  calm(): void {
    this.finder?.clearDecorations();
    this.state.found = null;
  }

  // ---------------------------------------------------------------- gravação (asciicast v2)
  startRecording(): void {
    const { cols, rows } = this.term;
    const head = {
      version: 2,
      width: cols,
      height: rows,
      timestamp: Math.round(Date.now() / 1000),
      env: { TERM: 'xterm-256color', SHELL: '/bin/bash' },
    };
    this.record = { start: performance.now(), events: [JSON.stringify(head)], decoder: new TextDecoder() };
    this.state.recording = Date.now();
  }

  private keep(kind: 'o' | 'r', data: string): void {
    if (this.record && data)
      this.record.events.push(
        JSON.stringify([Number(((performance.now() - this.record.start) / 1000).toFixed(6)), kind, data]),
      );
  }

  private recordOutput(bytes: Uint8Array): void {
    if (this.record) this.keep('o', this.record.decoder.decode(bytes, { stream: true }));
  }

  /** Só o que apareceu na tela: a senha digitada num programa, que não aparece, não entra. */
  stopRecording(): string {
    const events = this.record?.events ?? [];
    this.record = null;
    this.state.recording = null;
    return events.join('\n') + '\n';
  }

  dispose(): void {
    this.visible = false;
    this.gpu?.dispose();
    this.gpu = null;
    this.term.dispose();
    this.element.remove();
  }
}
