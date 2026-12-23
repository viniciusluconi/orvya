import { computed } from './reactive';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Clipboard,
  Copy,
  Download,
  Eraser,
  Folder,
  Fullscreen,
  FullscreenExit,
  History,
  Info,
  Keyboard,
  List,
  Lock,
  LogOut,
  Maximize,
  Palette,
  Pause,
  Pencil,
  Play,
  Plus,
  Power,
  Record,
  RefreshCw,
  RotateCcw,
  Search,
  Settings,
  SplitDown,
  SplitRight,
  StopCircle,
  Terminal,
  TextDecrease,
  TextIncrease,
  Users,
  X,
  type Icon,
} from '../icons';
import type { MenuItem } from '../kit/UiDropdown';
import { isMac, preferences, SIZES } from './preferences';
import { actionOf, hintOf, pressed } from './shortcuts';
import { SCHEMES } from './themes';
import type { Workspace } from './workspace';
import type { Side } from './layout';

/** Tudo o que a CLI faz, uma vez só: os menus, a paleta e o teclado usam a mesma lista. */
export interface Action {
  key: string;
  label: string;
  group: string;
  icon: Icon;
  run: () => void;
  /** Só aparece quando serve (ampliar, com a aba dividida). */
  when?: () => boolean;
  on?: () => boolean;
  /** Outros nomes pelos quais se procura na paleta. */
  words?: string;
}

export function createActions(cli: Workspace) {
  const { ui, state, tab, session, divided } = cli;
  const term = () => session.value?.term;
  const panel = (name: 'files' | 'commands' | 'history') => () =>
    (ui.panel = ui.panel === name ? null : name);
  const last = () => session.value?.commands.filter((c) => c.code !== null).pop();
  const recording = () => session.value !== null && session.value.state.recording !== null;

  const list: Action[] = [
    {
      key: 'tab.new',
      label: 'Nova aba',
      group: 'Terminal',
      icon: Plus,
      run: () => cli.open(),
      words: 'terminal abrir',
    },
    {
      key: 'tab.here',
      label: 'Nova aba nesta pasta',
      group: 'Terminal',
      icon: Folder,
      run: () => cli.open({ folder: session.value?.state.folder }),
      words: 'duplicar',
    },
    {
      key: 'tab.rename',
      label: 'Renomear a aba',
      group: 'Terminal',
      icon: Pencil,
      run: () => (ui.renaming = tab.value?.id ?? null),
    },
    {
      key: 'tab.next',
      label: 'Próxima aba',
      group: 'Terminal',
      icon: ArrowRight,
      run: () => cli.step(1),
      when: () => cli.layout.tabs.length > 1,
    },
    {
      key: 'tab.previous',
      label: 'Aba anterior',
      group: 'Terminal',
      icon: ArrowLeft,
      run: () => cli.step(-1),
      when: () => cli.layout.tabs.length > 1,
    },
    {
      key: 'pane.close',
      label: 'Fechar o terminal',
      group: 'Terminal',
      icon: X,
      run: () => session.value && cli.close([session.value.id]),
    },

    {
      key: 'pane.right',
      label: 'Dividir à direita',
      group: 'Painéis',
      icon: SplitRight,
      run: () => cli.open({ where: 'row' }),
      words: 'split vertical lado',
    },
    {
      key: 'pane.down',
      label: 'Dividir abaixo',
      group: 'Painéis',
      icon: SplitDown,
      run: () => cli.open({ where: 'column' }),
      words: 'split horizontal',
    },
    {
      key: 'pane.zoom',
      group: 'Painéis',
      icon: Maximize,
      when: isDivided,
      on: () => !!tab.value?.zoomed,
      label: 'Ampliar este painel',
      run: () => tab.value && (tab.value.zoomed = !tab.value.zoomed),
    },
    {
      key: 'pane.together',
      label: 'Digitar em todos os painéis',
      group: 'Painéis',
      icon: Users,
      when: isDivided,
      on: () => !!tab.value?.together,
      run: () => tab.value && (tab.value.together = !tab.value.together),
      words: 'transmitir broadcast juntos',
    },

    {
      key: 'text.copy',
      label: 'Copiar',
      group: 'Texto',
      icon: Copy,
      run: () => void cli.copy(term()?.getSelection() ?? ''),
    },
    {
      key: 'text.paste',
      label: 'Colar',
      group: 'Texto',
      icon: Clipboard,
      run: () => void cli.pasteClipboard(),
    },
    { key: 'text.all', label: 'Selecionar tudo', group: 'Texto', icon: List, run: () => term()?.selectAll() },
    {
      key: 'text.search',
      label: 'Buscar no terminal',
      group: 'Texto',
      icon: Search,
      run: () => (ui.searching = true),
      words: 'localizar procurar',
    },
    {
      key: 'text.clear',
      label: 'Limpar o terminal',
      group: 'Texto',
      icon: Eraser,
      run: () => term()?.clear(),
    },
    {
      key: 'text.save',
      label: 'Salvar a saída em texto',
      group: 'Texto',
      icon: Download,
      run: () => cli.exportText(),
      words: 'exportar baixar txt',
    },
    {
      key: 'text.html',
      label: 'Salvar a saída em HTML, com as cores',
      group: 'Texto',
      icon: Download,
      run: () => cli.exportText(true),
      words: 'exportar baixar',
    },
    {
      key: 'text.record',
      group: 'Texto',
      icon: Record,
      label: 'Gravar o terminal',
      on: recording,
      run: cli.record,
      words: 'asciinema cast gravação parar',
    },
    {
      key: 'scroll.top',
      label: 'Ir para o começo',
      group: 'Texto',
      icon: ArrowUp,
      run: () => term()?.scrollToTop(),
    },
    {
      key: 'scroll.bottom',
      label: 'Ir para o fim',
      group: 'Texto',
      icon: ArrowDown,
      run: () => term()?.scrollToBottom(),
    },

    {
      key: 'command.previous',
      label: 'Comando anterior',
      group: 'Comandos',
      icon: ArrowUp,
      run: () => session.value?.jump(-1),
      when: () => !!last(),
    },
    {
      key: 'command.next',
      label: 'Próximo comando',
      group: 'Comandos',
      icon: ArrowDown,
      run: () => session.value?.jump(1),
      when: () => !!last(),
    },
    {
      key: 'command.output',
      label: 'Copiar a saída do último comando',
      group: 'Comandos',
      icon: Copy,
      run: () => void cli.copy(session.value!.outputOf(last()!), 'Saída copiada'),
      when: () => !!last(),
    },
    {
      key: 'command.again',
      label: 'Executar de novo o último comando',
      group: 'Comandos',
      icon: RotateCcw,
      run: () => cli.run(last()!.text),
      when: () => !!last(),
    },

    {
      key: 'signal.int',
      label: 'Interromper o programa (Ctrl+C)',
      group: 'Programa em uso',
      icon: StopCircle,
      run: () => cli.signal('INT'),
      words: 'sigint sinal',
    },
    {
      key: 'signal.term',
      label: 'Encerrar o programa',
      group: 'Programa em uso',
      icon: Power,
      run: () => cli.signal('TERM', 'Encerrar o programa?'),
      words: 'sigterm sinal matar',
    },
    {
      key: 'signal.kill',
      label: 'Forçar o fim do programa',
      group: 'Programa em uso',
      icon: X,
      run: () => cli.signal('KILL', 'Forçar o fim do programa?'),
      words: 'sigkill sinal matar',
    },
    {
      key: 'signal.stop',
      label: 'Pausar o programa',
      group: 'Programa em uso',
      icon: Pause,
      run: () => cli.signal('STOP'),
      words: 'sigstop sinal suspender',
    },
    {
      key: 'signal.cont',
      label: 'Continuar o programa pausado',
      group: 'Programa em uso',
      icon: Play,
      run: () => cli.signal('CONT'),
      words: 'sigcont sinal',
    },
    {
      key: 'signal.hup',
      label: 'Pedir ao programa que releia a configuração',
      group: 'Programa em uso',
      icon: RefreshCw,
      run: () => cli.signal('HUP'),
      words: 'sighup sinal recarregar',
    },

    {
      key: 'panel.files',
      label: 'Arquivos',
      group: 'Painel lateral',
      icon: Folder,
      on: () => ui.panel === 'files',
      run: panel('files'),
      words: 'enviar baixar upload download pasta',
    },
    {
      key: 'panel.commands',
      label: 'Comandos guardados',
      group: 'Painel lateral',
      icon: Terminal,
      on: () => ui.panel === 'commands',
      run: panel('commands'),
      words: 'favoritos snippets prontos',
    },
    {
      key: 'panel.history',
      label: 'Histórico',
      group: 'Painel lateral',
      icon: History,
      on: () => ui.panel === 'history',
      run: panel('history'),
    },

    {
      key: 'view.bigger',
      label: 'Aumentar a letra',
      group: 'Exibição',
      icon: TextIncrease,
      run: () => cli.bigger(1),
      words: 'zoom fonte',
    },
    {
      key: 'view.smaller',
      label: 'Diminuir a letra',
      group: 'Exibição',
      icon: TextDecrease,
      run: () => cli.bigger(-1),
      words: 'zoom fonte',
    },
    {
      key: 'view.usual',
      label: 'Letra no tamanho padrão',
      group: 'Exibição',
      icon: RotateCcw,
      run: () => (preferences.size = SIZES.usual),
      words: 'zoom fonte',
    },
    {
      key: 'view.fullscreen',
      group: 'Exibição',
      when: () => cli.canFullscreen,
      run: () => void cli.fullscreen(),
      get label() {
        return state.fullscreen ? 'Sair da tela cheia' : 'Tela cheia';
      },
      get icon() {
        return state.fullscreen ? FullscreenExit : Fullscreen;
      },
    },

    {
      key: 'app.palette',
      label: 'Todas as ações',
      group: 'CLI',
      icon: Keyboard,
      run: () => (ui.palette = true),
      words: 'paleta comandos',
    },
    {
      key: 'app.preferences',
      label: 'Preferências',
      group: 'CLI',
      icon: Settings,
      run: () => (ui.preferences = true),
      words: 'tema cores fonte cursor configurações',
    },
    {
      key: 'app.shortcuts',
      label: 'Atalhos do teclado',
      group: 'CLI',
      icon: Keyboard,
      run: () => (ui.shortcuts = true),
      words: 'teclas',
    },
    {
      key: 'app.bar',
      label: 'Levar o teclado à barra de abas',
      group: 'CLI',
      icon: Info,
      run: () => document.querySelector<HTMLElement>('.ods-cli-tab[aria-selected="true"]')?.focus(),
      words: 'foco acessibilidade',
    },
    { key: 'app.lock', label: 'Bloquear', group: 'CLI', icon: Lock, run: cli.lock, words: 'trancar senha' },
    {
      key: 'app.leave',
      label: 'Sair da CLI',
      group: 'CLI',
      icon: LogOut,
      run: cli.leave,
      words: 'fechar encerrar',
    },
  ];
  function isDivided() {
    return divided.value;
  }

  const shown = computed(() => list.filter((action) => action.when?.() ?? true));
  const byKey = new Map(list.map((action) => [action.key, action]));

  /** O foco vai ao terminal antes: a janela que a ação abrir o devolve a ele, e a próxima tecla nunca se perde num botão. */
  function start(action?: Action): void {
    cli.focus();
    action?.run();
  }

  /** A ação como item de menu, com o atalho dela. */
  function item(key: string, over: Partial<MenuItem> = {}): MenuItem {
    const action = byKey.get(key)!;
    return {
      label: action.label,
      action: () => start(action),
      hint: hintOf(key),
      hidden: !(action.when?.() ?? true),
      ...(action.on ? { checked: action.on() } : {}),
      ...over,
    };
  }

  const themes = computed<Action[]>(() =>
    SCHEMES.map((scheme) => ({
      key: `theme.${scheme.key}`,
      label: `Tema: ${scheme.label}`,
      group: 'Temas',
      icon: Palette,
      on: () => preferences.scheme === scheme.key,
      run: () => (preferences.scheme = scheme.key),
      words: scheme.dark ? 'escuro cores' : 'claro cores',
    })),
  );
  const tabs = computed<Action[]>(() =>
    cli.layout.tabs
      .filter((t) => t !== tab.value)
      .map((t) => ({
        key: `go.${t.id}`,
        label: `Ir para a aba ${cli.labelOf(t)}`,
        group: 'Abas',
        icon: Terminal,
        run: () => cli.activate(t.id),
      })),
  );

  const SIDES: Record<string, Side> = { Left: 'left', Right: 'right', Up: 'up', Down: 'down' };

  /** Os atalhos, antes do terminal. Com uma janela aberta por cima, o teclado é dela. */
  function onKey(e: KeyboardEvent): void {
    const combination = pressed(e);
    if (!combination || document.querySelectorAll('[role="dialog"][aria-modal="true"]').length > 1) return;
    const [, alt, key] = /^(Alt|Ctrl)\+(\w+)$/.exec(combination) ?? [];
    let run: (() => void) | undefined;
    if (alt === (isMac ? 'Ctrl' : 'Alt') && /^[1-9]$/.test(key)) {
      const target =
        key === '9' ? cli.layout.tabs[cli.layout.tabs.length - 1] : cli.layout.tabs[Number(key) - 1];
      run = () => target && cli.activate(target.id);
    } else if (alt === 'Alt' && SIDES[key] && divided.value) run = () => cli.toward(SIDES[key]);
    else {
      const name = actionOf(
        combination,
        shown.value.map((action) => action.key),
      );
      const field = (e.target as HTMLElement).closest('input, textarea');
      // Num campo do painel, copiar e colar são os do próprio campo. O Ctrl+Shift+V e o F11 do navegador fazem melhor.
      if (name?.startsWith('text.') && name !== 'text.search' && field && !field.closest('.ods-cli-terminal'))
        return;
      if (combination === 'Ctrl+Shift+V' || (combination === 'F11' && !cli.ownsKeys)) return;
      run = name ? byKey.get(name)!.run : undefined;
    }
    if (!run) return;
    e.preventDefault();
    e.stopPropagation();
    if (!e.repeat || /^(view|scroll|command)\./.test(actionOf(combination, byKey.keys()) ?? '')) run();
  }
  window.addEventListener('keydown', onKey, true);

  return {
    dispose: () => window.removeEventListener('keydown', onKey, true),
    list,
    shown,
    themes,
    tabs,
    item,
    start,
    run: (key: string) => start(byKey.get(key)),
  };
}

export type Actions = ReturnType<typeof createActions>;
