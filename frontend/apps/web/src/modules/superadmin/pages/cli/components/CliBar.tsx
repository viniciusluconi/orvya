import { useEffect, useRef, useState, type DragEvent, type KeyboardEvent } from 'react';
import {
  ArrowDropDown,
  Bell,
  CircleX,
  Fullscreen,
  FullscreenExit,
  Lock,
  LogOut,
  MoreVertical,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  Record,
  Search,
  Settings,
  Terminal,
  Users,
  X,
} from '../icons';
import { Tip } from '../kit/Tip';
import { UiButton } from '../kit/UiButton';
import { UiDropdown, type MenuItem } from '../kit/UiDropdown';
import { terminals, type Tab } from '../lib/layout';
import { nextTick, observer } from '../lib/reactive';
import { shortcutOf } from '../lib/shortcuts';
import { useCli } from './context';

const LINE: MenuItem = { divider: true, label: '' };
const hint = (label: string, key: string) => (shortcutOf(key) ? `${label} (${shortcutOf(key)})` : label);

/**
 * A barra da CLI: as abas (arrastar muda a ordem, dois cliques renomeiam, o botão do meio fecha) e, à direita, a busca, o painel, as
 * preferências, a tela cheia, o bloqueio e a saída. Tudo o que a CLI faz está no ⋮.
 */
export const CliBar = observer(function CliBar() {
  const cli = useCli();
  const { layout, ui, state, sessions, actions } = cli;
  const strip = useRef<HTMLDivElement>(null);
  const [dragged, setDragged] = useState<number | null>(null);

  const search = () => {
    if (ui.searching) cli.focus();
    ui.searching = !ui.searching;
  };
  const adding = ['tab.new', 'tab.here', 'pane.right', 'pane.down'].map((key) => actions.item(key));
  const everything = [
    actions.item('app.palette'),
    LINE,
    ...['text.search', 'panel.files', 'panel.commands', 'panel.history'].map((key) => actions.item(key)),
    LINE,
    ...['pane.zoom', 'pane.together', 'text.record', 'text.save'].map((key) => actions.item(key)),
    LINE,
    ...['view.bigger', 'view.smaller', 'view.fullscreen'].map((key) => actions.item(key)),
    LINE,
    ...['app.shortcuts', 'app.preferences', 'app.lock'].map((key) => actions.item(key)),
  ];

  // ---------------------------------------------------------------- abas
  const look = (t: Tab) => {
    const all = terminals(t.root).flatMap((id) => sessions.get(id)?.state ?? []);
    const active = t.id === layout.active;
    if (all.some((s) => s.recording !== null)) return { icon: Record, note: 'gravando', tone: 'danger' };
    if (t.together) return { icon: Users, note: 'digitando em todos os painéis', tone: 'warning' };
    if (!active && all.some((s) => s.rang)) return { icon: Bell, note: 'chamou a atenção', tone: 'warning' };
    if (all.some((s) => s.ended)) return { icon: CircleX, note: 'terminou', tone: 'danger' };
    return { icon: Terminal, note: !active && all.some((s) => s.news) ? 'com saída nova' : '', tone: '' };
  };
  const items = (t: Tab): MenuItem[] => {
    const index = layout.tabs.indexOf(t);
    const rest = layout.tabs.filter((other) => other !== t);
    return [
      { label: 'Renomear', action: () => (ui.renaming = t.id), hint: 'F2' },
      {
        label: 'Nova aba nesta pasta',
        action: () => cli.open({ folder: sessions.get(t.active)?.state.folder }),
      },
      { label: 'Mover para a esquerda', action: () => cli.moveTab(t.id, index - 1), hidden: index === 0 },
      {
        label: 'Mover para a direita',
        action: () => cli.moveTab(t.id, index + 1),
        hidden: index === layout.tabs.length - 1,
      },
      LINE,
      { label: 'Fechar', action: () => cli.closeTab(t), danger: true },
      {
        label: 'Fechar as outras',
        action: () => cli.close(rest.flatMap((other) => terminals(other.root))),
        hidden: !rest.length,
        danger: true,
      },
    ];
  };
  const onKey = (e: KeyboardEvent, t: Tab) => {
    const index = layout.tabs.indexOf(t);
    const keys: { [key: string]: number } = {
      ArrowLeft: index - 1,
      ArrowRight: index + 1,
      Home: 0,
      End: layout.tabs.length - 1,
    };
    const to = keys[e.key];
    if (to !== undefined && layout.tabs[to]) {
      e.preventDefault();
      layout.active = layout.tabs[to].id;
      void nextTick(() => strip.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus());
    } else if (e.key === 'Delete') cli.closeTab(t);
    else if (e.key === 'F2') ui.renaming = t.id;
  };

  const active = layout.active;
  const count = layout.tabs.length;
  useEffect(() => {
    strip.current
      ?.querySelector('[aria-selected="true"]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [active, count]);

  const onOver = (e: DragEvent, t: Tab) => {
    if (dragged === null) return;
    e.preventDefault();
    if (dragged !== t.id) cli.moveTab(dragged, layout.tabs.indexOf(t));
  };

  // ---------------------------------------------------------------- nome da aba
  const rename = (t: Tab, field: HTMLInputElement, keep = true) => {
    if (ui.renaming !== t.id) return;
    if (keep) t.name = field.value.trim() || null;
    ui.renaming = null;
    void nextTick(cli.focus);
  };

  const full = state.fullscreen ? 'Sair da tela cheia' : 'Tela cheia';
  return (
    <header className="ods-cli-bar">
      <div ref={strip} className="ods-cli-tabs scrollbar-none" role="tablist" aria-label="Abas">
        {layout.tabs.map((t) => {
          const { icon: Icon, note, tone } = look(t);
          return (
            <div
              key={t.id}
              role="presentation"
              className="ods-cli-tab-box"
              data-active={t.id === active || undefined}
              draggable
              onDragStart={() => setDragged(t.id)}
              onDragOver={(e) => onOver(e, t)}
              onDragEnd={() => setDragged(null)}
              onMouseDown={(e) => e.button === 1 && e.preventDefault()}
              onAuxClick={(e) => e.button === 1 && cli.closeTab(t)}
              onContextMenu={(e) => {
                e.preventDefault();
                cli.popup(e.clientX, e.clientY, items(t));
              }}
            >
              {ui.renaming === t.id ? (
                <input
                  ref={(el) => {
                    if (el && document.activeElement !== el) {
                      el.focus();
                      el.select();
                    }
                  }}
                  className="ods-cli-tab-name"
                  aria-label="Nome da aba"
                  maxLength={60}
                  defaultValue={t.name ?? cli.labelOf(t)}
                  onBlur={(e) => rename(t, e.currentTarget)}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key !== 'Enter' && e.key !== 'Escape') return;
                    e.preventDefault();
                    rename(t, e.currentTarget, e.key === 'Enter');
                  }}
                />
              ) : (
                <button
                  type="button"
                  role="tab"
                  className="ods-cli-tab"
                  aria-selected={t.id === active}
                  tabIndex={t.id === active ? 0 : -1}
                  aria-keyshortcuts="Delete F2"
                  onClick={() => cli.activate(t.id)}
                  onDoubleClick={() => (ui.renaming = t.id)}
                  onKeyDown={(e) => onKey(e, t)}
                >
                  <Icon size={20} data-tone={tone || undefined} aria-hidden="true" />
                  <span className="truncate">{cli.labelOf(t)}</span>
                  {note && <span className="sr-only">, {note}</span>}
                  {note === 'com saída nova' && <span className="ods-cli-news" aria-hidden="true" />}
                </button>
              )}
              {/* Só para o mouse: no teclado, Delete fecha a aba em foco. */}
              <button
                type="button"
                tabIndex={-1}
                aria-hidden="true"
                className="ods-icon-button ods-cli-tab-close"
                onClick={() => cli.closeTab(t)}
              >
                <X size={16} />
              </button>
            </div>
          );
        })}
      </div>
      <Tip text={hint('Nova aba', 'tab.new')} side="bottom">
        <button type="button" className="ods-icon-button" aria-label="Nova aba" onClick={() => cli.open()}>
          <Plus size={20} />
        </button>
      </Tip>
      <UiDropdown items={adding} label="Abrir outro terminal" align="left">
        <button type="button" className="ods-icon-button" aria-label="Abrir outro terminal">
          <ArrowDropDown size={20} />
        </button>
      </UiDropdown>
      <div className="ods-cli-tools">
        <div className="ods-cli-wide">
          <Tip text={hint('Buscar', 'text.search')} side="bottom">
            <button
              type="button"
              className="ods-icon-button"
              aria-label="Buscar no terminal"
              aria-pressed={ui.searching}
              onClick={search}
            >
              <Search size={20} />
            </button>
          </Tip>
          <Tip text={hint('Preferências', 'app.preferences')} side="bottom">
            <button
              type="button"
              className="ods-icon-button"
              aria-label="Preferências"
              onClick={() => actions.run('app.preferences')}
            >
              <Settings size={20} />
            </button>
          </Tip>
          {cli.canFullscreen && (
            <Tip text={hint(full, 'view.fullscreen')} side="bottom">
              <button
                type="button"
                className="ods-icon-button"
                aria-label={full}
                onClick={() => actions.run('view.fullscreen')}
              >
                {state.fullscreen ? <FullscreenExit size={20} /> : <Fullscreen size={20} />}
              </button>
            </Tip>
          )}
          <Tip text={hint('Bloquear', 'app.lock')} side="bottom">
            <button
              type="button"
              className="ods-icon-button"
              aria-label="Bloquear a CLI"
              onClick={() => cli.lock()}
            >
              <Lock size={20} />
            </button>
          </Tip>
        </div>
        <Tip text="Arquivos, comandos e histórico" side="bottom">
          <button
            type="button"
            className="ods-icon-button"
            aria-label="Painel lateral"
            aria-pressed={!!ui.panel}
            onClick={() => actions.run(`panel.${ui.panel ?? 'files'}`)}
          >
            {ui.panel ? <PanelRightClose size={20} /> : <PanelRightOpen size={20} />}
          </button>
        </Tip>
        <UiDropdown items={everything} label="Mais ações">
          <button type="button" className="ods-icon-button" aria-label="Mais ações">
            <MoreVertical size={20} />
          </button>
        </UiDropdown>
        <UiButton
          size="sm"
          variant="tonal"
          className="ods-cli-leave"
          aria-label="Sair da CLI"
          onClick={() => cli.leave()}
        >
          <LogOut size={18} />
          <span>Sair</span>
        </UiButton>
      </div>
    </header>
  );
});
