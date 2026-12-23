import { computed, markRaw, nextTick, reactive, shallowReactive, shallowRef, watch } from './reactive';
import type { MenuItem } from '../kit/UiDropdown';
import { readClipboard, writeClipboard, type Pasted } from './clipboard';
import { toast } from './toast';
import { createActions, type Actions } from './actions';
import type { Connection } from './connection';
import {
  drag,
  neighbor,
  newTab,
  remove,
  restore,
  split,
  swap,
  terminals,
  type Direction,
  type Layout,
  type Side,
  type Split,
  type Tab,
} from './layout';
import { fontOf, isMac, isTouch, preferences } from './preferences';
import {
  TERMINAL,
  Refused,
  type Attached,
  type Message,
  type Reason,
  type Replay,
  type ServerInfo,
  type Stats,
} from './protocol';
import { Session, type Command, type Host } from './session';
import { canFullscreen, enterFullscreen, leaveFullscreen } from './screen';
import { schemeOf } from './themes';
import { join, nameOf, pastedName, quoted, save, stamp, timeOf } from './text';
import { createTransfers, type Choice, type Dropped } from './transfers';

const MOST_TERMINALS = 32;
/** Um shell que termina antes disto não foi fechado pela pessoa: o painel fica, com o que houve. */
const TOO_SOON = 1500;
/** A partir daqui, o fim do comando avisa quem foi fazer outra coisa. */
const LONG = 10_000;
/** Segundos de aviso antes de a CLI ser bloqueada por falta de uso. */
const WARNING = 60;
/** O que o próprio terminal responde aos programas (posição, cores, mouse): nunca vai aos outros painéis. */
// eslint-disable-next-line no-control-regex
const AUTOMATIC = /^\x1b(\[[?>]?[\d;]*[cnR]|\[[IO]$|\[<[\d;]+[Mm]|\[M|\[\?[\d;]+\$y|\]|P)/;

export type PanelName = 'files' | 'commands' | 'history';

/** Uma pergunta da CLI, com [Cancelar] sempre à esquerda e a resposta principal por último. */
export interface Question {
  title: string;
  body?: string[];
  /** O texto de que a pergunta fala (o que vai ser colado, o endereço de um link), mostrado como é. */
  quote?: string;
  /** Um campo a preencher, com o valor de partida. */
  field?: { label: string; value: string; help?: string; rows?: number };
  answers: { label: string; danger?: boolean; run: (value: string) => void | Promise<unknown> }[];
  canceled?: () => void;
  /** A resposta vai para o terminal: o teclado vai junto, mesmo com a pergunta aberta pelo painel lateral. */
  terminal?: boolean;
}

interface Opening {
  folder: string;
  run: string | null;
}

/** Um terminal novo: numa aba (sem `where`) ou ao lado do que está em uso. */
export interface OpenOptions {
  where?: Direction | null;
  folder?: string | null;
  /** O que digitar quando o shell estiver pronto. */
  run?: string | null;
}

/** O estado da CLI aberta: as abas, os terminais, a conexão com o servidor e as janelas da tela. */
export function createWorkspace(connection: Connection, closed: (reason: Reason) => void) {
  const layout = reactive<Layout>({ tabs: [], active: 0, next: 1 });
  const sessions = shallowReactive(new Map<number, Session>());
  const openings = new Map<number, Opening>();
  const state = reactive({
    attached: false,
    /** As fontes do terminal já carregaram: sem elas, o tamanho dos caracteres sairia errado. */
    ready: false,
    server: null as ServerInfo | null,
    stats: null as Stats | null,
    /** Segundos até a CLI ser bloqueada por falta de uso, quando faltam poucos. */
    idle: null as number | null,
    fullscreen: false,
  });
  const ui = reactive({
    panel: null as PanelName | null,
    searching: false,
    palette: false,
    preferences: false,
    shortcuts: false,
    renaming: null as number | null,
    /** A lista de arquivos: a pasta aberta, que acompanha a do terminal até a pessoa ir a outra, e os ocultos. */
    files: { path: '/', follow: true, hidden: false },
    hint: null as { text: string; x: number; y: number } | null,
    /** Teclas do teclado de toque que valem para a próxima. */
    ctrl: false,
    alt: false,
  });
  /** As perguntas à espera de resposta, uma de cada vez. */
  const questions = shallowReactive<Question[]>([]);
  const menu = shallowRef<{ x: number; y: number; items: MenuItem[] } | null>(null);
  let mark = '';
  let used = Date.now();
  let pasting = false;

  const tab = computed(() => layout.tabs.find((t) => t.id === layout.active) ?? null);
  const session = computed(() => (tab.value ? (sessions.get(tab.value.active) ?? null) : null));
  const divided = computed(() => !!tab.value && terminals(tab.value.root).length > 1);
  const dark = computed(() => schemeOf(preferences.scheme).dark);

  const ask = (question: Question) => void questions.push(question);
  const online = () => {
    if (!connection.state.online) toast('Sem conexão com o servidor. Espere ela voltar.', 'error');
    return connection.state.online;
  };
  const fail = (e: unknown) => toast(e instanceof Error ? e.message : 'A operação falhou.', 'error');

  const clash = (name: string, more: boolean) =>
    new Promise<Choice>((resolve) => {
      ask({
        title: 'Substituir o arquivo?',
        body: [
          `Já existe ${name} nesta pasta. O arquivo de agora entra no lugar dele, com o mesmo dono e as mesmas permissões.`,
        ],
        answers: [
          ...(more ? [{ label: 'Substituir todos', run: () => resolve('all') }] : []),
          { label: 'Substituir', run: () => resolve('replace') },
        ],
        canceled: () => resolve('skip'),
      });
    });
  const transfers = createTransfers(connection, clash, () => chooser());

  /** Soltar arquivos num terminal envia para a pasta dele, com o painel de arquivos aberto nela. */
  function drop(into: Session, dropped: Dropped[]): void {
    if (!dropped.length || !online()) return;
    const folder = into.state.folder || '/';
    ui.panel = 'files';
    ui.files.follow = true;
    transfers.drop(dropped, folder).catch(fail);
  }

  // ---------------------------------------------------------------- o que o terminal pede à tela
  /** Os painéis que recebem o que se digita neste, além dele. */
  const others = (from: Session): Session[] =>
    tab.value?.together && tab.value.active === from.id
      ? terminals(tab.value.root)
          .filter((id) => id !== from.id)
          .flatMap((id) => sessions.get(id) ?? [])
      : [];

  const host: Host = {
    input(from, data) {
      if (!connection.state.online) return;
      data = combined(data);
      connection.data(TERMINAL, from.id, data);
      if (!pasting && !AUTOMATIC.test(data))
        others(from).forEach((other) => connection.data(TERMINAL, other.id, data));
    },
    send: (from, data) => connection.data(TERMINAL, from.id, data),
    resized: ({ id, term }) =>
      !openings.has(id) &&
      connection.state.online &&
      connection.send({ t: 'resize', id, cols: term.cols, rows: term.rows }),
    drawn: ({ id }, position) => connection.send({ t: 'ack', id, position }),
    ended(from) {
      // Saiu porque a pessoa quis (exit, Ctrl+D): o painel fecha. Derrubado, ou terminado logo ao abrir, fica à vista.
      if (from.state.ended!.code >= 0 && Date.now() - from.at > TOO_SOON) discard(from.id);
    },
    finished(from, command) {
      if (preferences.notify && document.hidden && (command.took ?? 0) >= LONG)
        notify(
          from,
          `${command.code ? 'Terminou com erro' : 'Terminou'} em ${timeOf(command.took!)}: ${command.text}`,
        );
    },
    rang(from) {
      if (from !== session.value) from.state.rang = true;
      if (preferences.bell === 'sound') beep();
      if (preferences.bell !== 'visual') return;
      from.state.flash = true;
      setTimeout(() => (from.state.flash = false), 150);
    },
    paste: insert,
    fetch: (into) => void pasteClipboard(into),
    copied: (text, program) => void copy(text, program ? 'Copiado pelo programa' : undefined),
    notified: (from, text) =>
      preferences.notify && document.hidden ? notify(from, text) : toast(text, 'info'),
    link(url, hidden) {
      const address = document.createElement('a');
      address.href = url;
      if (!/^https?:$/.test(address.protocol))
        return void toast('Daqui, só endereços da web são abertos.', 'info');
      const go = () => void window.open(address.href, '_blank', 'noopener,noreferrer');
      if (hidden)
        ask({
          title: 'Abrir este endereço?',
          body: ['O texto do link não mostra para onde ele leva:'],
          quote: address.href,
          answers: [{ label: 'Abrir', run: go }],
        });
      else go();
    },
    hint: (event, text) => (ui.hint = event && text ? { text, x: event.clientX, y: event.clientY } : null),
    marked: (from, command, event) => popup(event.clientX, event.clientY, commandItems(from, command)),
  };

  const create = (id: number) =>
    markRaw(
      new Session(
        id,
        host,
        () => mark,
        () => state.server?.host ?? '',
      ),
    );

  // ---------------------------------------------------------------- conexão
  function attach(news: Attached): void {
    mark = news.mark;
    state.server = news.server;
    const next = restore(state.attached ? layout : news.layout, news.terminals);
    sessions.forEach((s, id) => news.terminals.includes(id) || forget(s));
    news.terminals.forEach((id) => sessions.has(id) || sessions.set(id, create(id)));
    Object.assign(layout, next);
    state.attached = true;
    if (connection.state.idle !== preferences.idle || connection.state.keep !== preferences.keep)
      connection.options(preferences.idle, preferences.keep);
    if (!layout.tabs.length) open({ folder: '/' });
    measure();
    transfers.resume();
  }

  function receive(message: Message): void {
    const from = sessions.get(message.id as number);
    switch (message.t) {
      case 'attached':
        return attach(message as unknown as Attached);
      case 'replay':
        return from?.replay(message as unknown as Replay);
      case 'exit':
        return from?.stop(message.code as number, message.end as number);
      case 'state':
        if (from)
          Object.assign(from.state, {
            process: message.process,
            folder: message.folder || from.state.folder,
            busy: message.busy,
          });
        return;
      case 'stats':
        state.stats = message as unknown as Stats;
        return;
      case 'got':
      case 'end':
        return transfers.message(message);
      case 'problem':
        toast(message.message as string, 'error');
    }
  }

  /** As medidas do servidor vêm a cada 5 segundos, só com a página à vista. */
  const measure = () =>
    connection.state.online && connection.send({ t: 'stats', every: document.hidden ? 0 : 5 });

  connection.listen({
    message: receive,
    data: (channel, id, bytes) =>
      channel === TERMINAL ? sessions.get(id)?.receive(bytes) : transfers.receive(id, bytes),
    dropped: transfers.lost,
    seen: () => Object.fromEntries([...sessions.values()].map((s) => [s.id, s.seen])),
    closed,
  });

  // As abas ficam guardadas no servidor, com os terminais: valem em qualquer computador.
  let saving: ReturnType<typeof setTimeout> | undefined;
  const saved = watch(
    () => JSON.stringify({ tabs: layout.tabs, active: layout.active, next: layout.next }),
    (saved) => {
      clearTimeout(saving);
      saving = setTimeout(
        () =>
          state.attached &&
          connection.state.online &&
          connection.send({ t: 'layout', layout: JSON.parse(saved) }),
        400,
      );
    },
  );

  // ---------------------------------------------------------------- terminais e abas
  const tabOf = (id: number) => layout.tabs.find((t) => terminals(t.root).includes(id));
  /** Tem um programa rodando: o servidor diz de segundo em segundo, e a marca do comando, na hora. */
  const working = (s: Session) => s.state.busy || Date.now() - (s.running?.at ?? 0) < 1500;

  /** Um terminal novo, ainda sem lugar na tela: é aberto no servidor quando ganha um (place). */
  function prepare(folder: string, run: string | null = null): number {
    const id = layout.next++;
    openings.set(id, { folder, run });
    sessions.set(id, create(id));
    return id;
  }

  function open({ where = null, folder = null, run = null }: OpenOptions = {}): void {
    if (!online()) return;
    if (sessions.size >= MOST_TERMINALS)
      return void toast(
        `São até ${MOST_TERMINALS} terminais ao mesmo tempo. Feche um para abrir outro.`,
        'error',
      );
    const id = prepare(
      folder ?? ((preferences.folder === 'same' && session.value?.state.folder) || '/'),
      run,
    );
    const current = tab.value;
    if (where && current) {
      Object.assign(current, {
        root: split(current.root, current.active, where, id),
        active: id,
        zoomed: false,
      });
    } else {
      const fresh = newTab(Math.max(0, ...layout.tabs.map((t) => t.id)) + 1, id);
      layout.tabs.push(fresh);
      layout.active = fresh.id;
    }
  }

  /** O painel entrou na tela: o terminal ganha o tamanho dele e, novo, é aberto no servidor já com ele. */
  async function place(id: number, container: HTMLElement): Promise<void> {
    const s = sessions.get(id);
    if (!s) return;
    s.mount(container);
    if (s === session.value) focus();
    const opening = openings.get(id);
    if (!opening) return;
    openings.delete(id);
    try {
      await connection.request('new', { id, cols: s.term.cols, rows: s.term.rows, folder: opening.folder });
    } catch (e) {
      if (!connection.state.online) return; // a retomada da conexão refaz as abas com o que há no servidor
      fail(e);
      return discard(id);
    }
    host.resized(s); // o painel pode ter mudado de tamanho enquanto o pedido ia
    if (!opening.run) return;
    await Promise.race([s.prompted, new Promise((resolve) => setTimeout(resolve, 2000))]);
    type(opening.run, true, s);
  }

  function forget(s: Session): void {
    sessions.delete(s.id);
    openings.delete(s.id);
    s.dispose();
  }

  /** Tira o terminal da tela e do servidor. Sem nenhum, a CLI termina, como ao sair do último shell. */
  function discard(id: number): void {
    const s = sessions.get(id);
    if (!s) return;
    connection.send({ t: 'close', id });
    const where = tabOf(id);
    if (where) {
      const beside = (['left', 'up', 'right', 'down'] as Side[])
        .map((side) => neighbor(where.root, id, side))
        .find((n) => n !== null);
      const root = remove(where.root, id);
      if (root) {
        Object.assign(where, {
          root,
          active: where.active === id ? (beside ?? terminals(root)[0]) : where.active,
        });
        if (terminals(root).length < 2) Object.assign(where, { zoomed: false, together: false });
      } else {
        const index = layout.tabs.indexOf(where);
        layout.tabs.splice(index, 1);
        if (layout.active === where.id)
          layout.active = (layout.tabs[index] ?? layout.tabs[index - 1])?.id ?? 0;
      }
    }
    forget(s);
    if (!layout.tabs.length) return connection.end();
    void nextTick(focus);
  }

  /** Fecha terminais, com a pergunta quando algum ainda tem um programa rodando. */
  function close(ids: number[]): void {
    if (!online()) return;
    const busy = ids.flatMap((id) => sessions.get(id) ?? []).filter(working);
    const run = () => ids.forEach(discard);
    if (!busy.length) return run();
    const names = [...new Set(busy.map((s) => s.state.process || 'um programa'))].join(', ');
    ask({
      title: ids.length > 1 ? `Fechar ${ids.length} terminais?` : 'Fechar o terminal?',
      body: [`Ainda em execução: ${names}. Fechar encerra o que está rodando aqui.`],
      answers: [{ label: 'Fechar', danger: true, run }],
    });
  }

  const closeTab = (t: Tab) => close(terminals(t.root));

  /** Outro terminal no lugar do que terminou. */
  function reopen(id: number): void {
    const where = tabOf(id);
    const old = sessions.get(id);
    if (!where || !old || !online()) return;
    const next = prepare(old.state.folder || '/');
    Object.assign(where, { root: swap(where.root, id, next), active: next });
    connection.send({ t: 'close', id });
    forget(old);
  }

  function activate(id: number): void {
    layout.active = id;
    void nextTick(focus);
  }

  function step(by: 1 | -1): void {
    const count = layout.tabs.length;
    const index = layout.tabs.findIndex((t) => t.id === layout.active);
    if (count) activate(layout.tabs[(index + by + count) % count].id);
  }

  function select(id: number): void {
    const where = tabOf(id);
    if (where && where.active !== id) where.active = id;
  }

  function toward(side: Side): void {
    const next = tab.value && neighbor(tab.value.root, tab.value.active, side);
    if (next === null || !tab.value) return;
    Object.assign(tab.value, { active: next, zoomed: false });
    void nextTick(focus);
  }

  function moveTab(id: number, to: number): void {
    const index = layout.tabs.findIndex((t) => t.id === id);
    if (index < 0 || to === index) return;
    layout.tabs.splice(Math.max(0, Math.min(layout.tabs.length - 1, to)), 0, ...layout.tabs.splice(index, 1));
  }

  const resizeSplit = (pane: Split, index: number, part: number, least: number) =>
    (pane.sizes = drag(pane, index, part, least));

  /** O nome da aba: o que a pessoa deu, o programa em uso ou a pasta. */
  function labelOf(t: Tab): string {
    const s = sessions.get(t.active)?.state;
    if (t.name) return t.name;
    if (s?.busy && s.process) return s.process;
    if (!s?.folder) return 'Terminal';
    return s.folder === state.server?.home ? '~' : nameOf(s.folder);
  }

  const focus = () => session.value?.focus();

  // ---------------------------------------------------------------- texto
  async function copy(text: string, what?: string): Promise<void> {
    if (!text) return void toast('Não há nada selecionado.', 'info');
    if (!(await writeClipboard(text))) toast('O navegador não deixou copiar.', 'error');
    else if (what) toast(`${what}.`);
  }

  function paste(into: Session, text: string): void {
    if (!text || !online()) return;
    const targets = [into, ...others(into)];
    const go = (content: string) => {
      pasting = true;
      targets.forEach((s) => s.term.paste(content));
      pasting = false;
      into.focus();
    };
    // Com o programa sabendo o que é texto colado (bash, vim), nada roda antes do Enter; sem isso, cada linha é um comando.
    const several = /[\r\n]/.test(text.trimEnd());
    if (!preferences.warnPaste || !several || targets.every((s) => s.term.modes.bracketedPasteMode))
      return go(text);
    const lines = text.trimEnd().split(/\r\n|\r|\n/).length;
    ask({
      title: `Colar ${lines} linhas?`,
      body: ['O programa em uso recebe cada linha como se você tivesse dado Enter no fim dela.'],
      quote: text.length > 4000 ? `${text.slice(0, 4000)}…` : text,
      answers: [
        { label: 'Colar numa linha só', run: () => go(text.trim().replace(/\\?\s*(\r\n|\r|\n)\s*/g, ' ')) },
        { label: 'Colar', run: () => go(text) },
      ],
    });
  }

  /** Copia o que está selecionado no terminal em uso; com o mouse por conta do programa, a seleção pode ser dele. */
  function copySelection(): void {
    const from = session.value;
    if (!from) return;
    if (from.term.hasSelection()) return void copy(from.term.getSelection());
    if (from.term.modes.mouseTrackingMode === 'none') return void copy('');
    // O Claude Code copia a seleção dele com esta mesma tecla, que o terminal não teria como lhe mandar de outro jeito.
    if (from.state.process === 'claude') {
      if (online()) host.send(from, new TextEncoder().encode('\x1b[99;6u'));
      return;
    }
    toast(`Este programa cuida do mouse. Para copiar, selecione segurando ${isMac ? '⌥' : 'Shift'}.`, 'info');
  }

  /** O que foi colado: o texto vai ao programa; o arquivo vai ao servidor, e o programa recebe o caminho dele. */
  function insert(into: Session, { text, files }: Pasted): void {
    if (files.length) void pasteFiles(into, files).catch(fail);
    else if (text) paste(into, text);
    else toast('Não há texto nem imagem para colar.', 'info');
  }

  /**
   * O programa roda no servidor e não alcança a imagem copiada neste computador: ela é enviada a uma pasta só do root, e o caminho
   * é colado. O Claude Code reconhece o caminho e anexa a imagem.
   */
  async function pasteFiles(into: Session, files: File[]): Promise<void> {
    if (!state.server || !online()) return;
    let folder = state.server.home;
    for (const name of ['.cache', 'orvya-cli']) {
      await connection.request('mkdir', { path: folder, name }).catch((e: unknown) => {
        if (!(e instanceof Refused) || e.code !== 'exists') throw e;
      });
      folder = join(folder, name);
    }
    toast(
      files.length > 1 ? `Enviando ${files.length} arquivos ao servidor…` : 'Enviando ao servidor…',
      'info',
    );
    files.forEach((file) =>
      transfers.put(file, folder, pastedName(file.name, crypto.randomUUID().slice(0, 8)), (path) => {
        // O terminal pode ter sido fechado enquanto o arquivo subia.
        if (sessions.get(into.id) === into && !into.state.ended)
          paste(into, quoted(path) + (files.length > 1 ? ' ' : ''));
      }),
    );
  }

  async function pasteClipboard(into = session.value): Promise<void> {
    if (!into) return;
    try {
      insert(into, await readClipboard());
    } catch {
      toast(`O navegador não deixou ler o que foi copiado. Use ${isMac ? '⌘V' : 'Ctrl+Shift+V'}.`, 'info');
    }
  }

  /** Escreve no terminal em uso, sem dar Enter; com `enter`, executa. */
  function type(text: string, enter = false, into = session.value): void {
    if (!into || !online()) return;
    if (into === session.value && into.state.ended)
      return void toast('Este terminal já terminou. Abra outro.', 'info');
    into.term.paste(text);
    if (enter) host.input(into, '\r');
    into.term.scrollToBottom();
    into.focus();
  }

  /** Executa num terminal livre: no que está em uso ou, com um programa rodando nele, numa aba nova. */
  function run(command: string): void {
    if (session.value && working(session.value)) open({ run: command, folder: session.value.state.folder });
    else type(command, true);
  }

  /** Pergunta o que muda num comando guardado, marcado como [[nome]], antes de usá-lo. */
  function fill(command: string, then: (command: string) => void): void {
    const [mark, name] = /\[\[(\p{L}[^[\]]*)\]\]/u.exec(command) ?? [];
    if (!mark) return then(command);
    ask({
      title: 'Completar o comando',
      quote: command,
      field: { label: name[0].toUpperCase() + name.slice(1), value: '' },
      answers: [
        {
          label: 'Continuar',
          run: (value) =>
            fill(
              command.replaceAll(mark, () => value),
              then,
            ),
        },
      ],
      terminal: true,
    });
  }

  function exportText(html = false): void {
    const s = session.value;
    if (!s) return;
    const name = `cli-${state.server?.host ?? 'servidor'}-${stamp()}`;
    if (html) save(new Blob([s.html()], { type: 'text/html' }), `${name}.html`);
    else save(new Blob([s.text() + '\n'], { type: 'text/plain' }), `${name}.txt`);
  }

  function record(): void {
    const s = session.value;
    if (!s) return;
    if (s.state.recording === null) {
      s.startRecording();
      toast('Gravando este terminal. Só o que aparece na tela entra no arquivo.', 'info');
    } else
      save(
        new Blob([s.stopRecording()], { type: 'application/x-asciicast' }),
        `cli-${state.server?.host ?? 'servidor'}-${stamp()}.cast`,
      );
  }

  // ---------------------------------------------------------------- comandos
  /** As ações de um comando que já rodou, na marca ao lado dele. */
  function commandItems(from: Session, command: Command): MenuItem[] {
    return [
      { label: 'Copiar o comando', action: () => void copy(command.text, 'Comando copiado') },
      {
        label: 'Copiar a saída',
        action: () => void copy(from.outputOf(command), 'Saída copiada'),
        disabled: command.code === null,
      },
      { label: 'Executar de novo', action: () => run(command.text) },
      { label: 'Escrever no terminal', action: () => type(command.text) },
      { label: 'Guardar nos comandos', action: () => keep(command.text) },
    ];
  }

  /** O painel de comandos abre com o formulário do comando preenchido. */
  const keeping = shallowRef<string | null>(null);
  function keep(command: string): void {
    ui.panel = 'commands';
    keeping.value = command;
  }

  function signal(name: string, title?: string): void {
    const s = session.value;
    if (!s || !online()) return;
    const go = () => connection.send({ t: 'signal', id: s.id, signal: name });
    if (!working(s)) toast('Não há programa em execução neste terminal.', 'info');
    else if (title)
      ask({
        title,
        body: [
          `O programa em uso neste terminal é ${s.state.process || 'desconhecido'}. Ele recebe o sinal SIG${name}.`,
        ],
        answers: [{ label: 'Encerrar', danger: true, run: go }],
      });
    else go();
  }

  /** Edita um arquivo do servidor no próprio terminal, com o editor do root. */
  const edit = (path: string) => open({ run: `\${EDITOR:-nano} ${quoted(path)}` });

  // ---------------------------------------------------------------- avisos
  function notify(from: Session, text: string): void {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    try {
      const note = new Notification('CLI do servidor', { body: text, tag: `orvya-cli-${from.id}` });
      note.onclick = () => {
        window.focus();
        const where = tabOf(from.id);
        if (where) activate(where.id);
        note.close();
      };
    } catch {
      // o navegador do celular só avisa pelo aplicativo
    }
  }

  let audio: AudioContext | null = null;
  function beep(): void {
    audio ??= new AudioContext();
    const tone = audio.createOscillator();
    const volume = audio.createGain();
    volume.gain.setValueAtTime(0.08, audio.currentTime);
    volume.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.15);
    tone.frequency.value = 660;
    tone.connect(volume).connect(audio.destination);
    tone.start();
    tone.stop(audio.currentTime + 0.15);
  }

  function popup(x: number, y: number, items: MenuItem[]): void {
    menu.value = { x, y, items };
  }

  // ---------------------------------------------------------------- teclado de toque
  /** Ctrl e Alt do teclado de toque, somados à próxima tecla do teclado do celular. */
  function combined(data: string): string {
    if ((!ui.ctrl && !ui.alt) || data.length !== 1) return data;
    const code = data.toUpperCase().charCodeAt(0);
    const key =
      ui.ctrl && code >= 63 && code <= 95
        ? code === 63
          ? '\x7f'
          : String.fromCharCode(code & 31)
        : ui.ctrl && code === 32
          ? '\0'
          : data;
    const result = ui.alt ? `\x1b${key}` : key;
    ui.ctrl = ui.alt = false;
    return result;
  }

  // ---------------------------------------------------------------- tela
  type Keyboard = { lock: (keys: string[]) => Promise<void>; unlock: () => void };
  const keyboard = (navigator as unknown as { keyboard?: Keyboard }).keyboard;
  /** Em tela cheia, o Chrome e o Edge entregam ao terminal as teclas do navegador: o Esc (vim, less), o Ctrl+W, o Ctrl+T e o Ctrl+N. */
  const OWN = ['Escape', 'KeyW', 'KeyT', 'KeyN'];
  let explained = false;

  const alive = () => layout.tabs.length > 0;
  const fullscreen = (): Promise<void> =>
    document.fullscreenElement ? leaveFullscreen() : enterFullscreen(alive);
  /** A janela de arquivos do navegador tira a página da tela cheia. Devolve o que chamar quando ela fechar, para voltar. */
  function chooser(): () => void {
    const full = state.fullscreen;
    return () => void (full && enterFullscreen(alive));
  }

  async function screen(): Promise<void> {
    state.fullscreen = !!document.fullscreenElement;
    if (!state.fullscreen) return keyboard?.unlock();
    if (
      keyboard &&
      (await keyboard.lock(OWN).then(
        () => true,
        () => false,
      ))
    )
      return; // só segurar o Esc sai da tela cheia
    if (explained || isTouch()) return;
    explained = true;
    toast(
      `Neste navegador, o Esc sai da tela cheia. Para usá-lo no terminal, saia dela e ${isMac ? 'use a da janela (⌃⌘F)' : 'entre pelo F11'}.`,
      'info',
    );
  }

  const bigger = (by: number) => (preferences.size = Math.max(8, Math.min(32, preferences.size + by)));

  async function fonts(): Promise<void> {
    const family = `${preferences.size}px ${fontOf(preferences)}`;
    const loaded = Promise.all(['', 'bold ', 'italic '].map((style) => document.fonts.load(style + family)));
    await Promise.race([loaded.catch(() => undefined), new Promise((resolve) => setTimeout(resolve, 2000))]);
  }
  void fonts().then(() => (state.ready = true));
  const dressed = watch(
    () => [
      preferences.scheme,
      preferences.font,
      preferences.fontName,
      preferences.size,
      preferences.line,
      preferences.cursor,
      preferences.blink,
      preferences.contrast,
      preferences.scrollback,
      preferences.reader,
      preferences.optionMeta,
      preferences.marks,
      preferences.images,
      preferences.gpu,
    ],
    async ([, font, name], [, oldFont, oldName]) => {
      if (font !== oldFont || name !== oldName) await fonts();
      sessions.forEach((s) => s.dress());
    },
  );
  const timed = watch(
    () => [preferences.idle, preferences.keep],
    ([idle, kept]) => connection.state.online && connection.options(idle, kept),
  );

  // ---------------------------------------------------------------- uso e bloqueio
  /** O aviso sai na volta seguinte do relógio: tirado já aqui, o botão dele sumiria entre o apertar e o soltar do clique. */
  function touch(): void {
    used = Date.now();
    connection.touch();
  }
  function stay(): void {
    state.idle = null;
    focus();
  }
  const clock = setInterval(() => {
    const left = Math.ceil((used + connection.state.idle * 60_000 - Date.now()) / 1000);
    state.idle = left <= WARNING ? Math.max(0, left) : null;
    // Quem bloqueia é o servidor; sem conexão com ele, a própria tela.
    if (left < 0 && !connection.state.online) connection.lock('idle');
  }, 1000);

  const lock = () => connection.lock();

  function leave(): void {
    const busy = [...sessions.values()].filter(working);
    if (!connection.state.online) return connection.lock();
    if (!busy.length) return connection.end();
    const names = [...new Set(busy.map((s) => s.state.process || 'um programa'))].join(', ');
    ask({
      title: 'Sair da CLI?',
      body: [
        `Ainda em execução: ${names}.`,
        'Deixe rodando para voltar depois, com a senha do root, ou encerre tudo agora.',
      ],
      answers: [
        { label: 'Encerrar tudo', run: () => connection.end() },
        { label: 'Deixar rodando', run: () => connection.lock() },
      ],
    });
  }

  function warn(e: BeforeUnloadEvent): void {
    if (preferences.leave && connection.state.online) e.preventDefault();
  }

  document.addEventListener('fullscreenchange', screen);
  document.addEventListener('visibilitychange', measure);
  window.addEventListener('beforeunload', warn);
  void screen();

  function dispose(): void {
    [saved, dressed, timed].forEach((stop) => stop());
    clearInterval(clock);
    clearTimeout(saving);
    document.removeEventListener('fullscreenchange', screen);
    document.removeEventListener('visibilitychange', measure);
    window.removeEventListener('beforeunload', warn);
    void audio?.close();
    sessions.forEach((s) => s.dispose());
    sessions.clear();
  }

  return {
    dispose,
    connection,
    layout,
    sessions,
    state,
    ui,
    questions,
    menu,
    keeping,
    transfers,
    tab,
    session,
    divided,
    dark,
    ask,
    fail,
    online,
    open,
    place,
    discard,
    close,
    closeTab,
    reopen,
    activate,
    step,
    select,
    toward,
    moveTab,
    resizeSplit,
    labelOf,
    focus,
    copy,
    copySelection,
    paste,
    pasteClipboard,
    drop,
    type,
    run,
    /** Os comandos guardados, com o que muda neles já perguntado: executar ou só escrever no terminal. */
    launch: (command: string) => fill(command, run),
    write: (command: string) => fill(command, (text) => type(text)),
    exportText,
    record,
    commandItems,
    keep,
    signal,
    edit,
    notify,
    popup,
    input: host.input,
    fullscreen,
    chooser,
    bigger,
    touch,
    stay,
    lock,
    leave,
    canFullscreen: canFullscreen(),
    /** Em tela cheia, o navegador deixa as teclas dele com a página. */
    ownsKeys: !!keyboard,
  };
}

export type Workspace = ReturnType<typeof createWorkspace>;
export type Cli = Workspace & { actions: Actions };

/** A CLI de uma tela, com as ações dos menus, da paleta e do teclado. Quem cria também a encerra (dispose). */
export function createCli(connection: Connection, closed: (reason: Reason) => void): Cli {
  const workspace = createWorkspace(connection, closed);
  const actions = createActions(workspace);
  return {
    ...workspace,
    actions,
    dispose() {
      actions.dispose();
      workspace.dispose();
    },
  };
}
