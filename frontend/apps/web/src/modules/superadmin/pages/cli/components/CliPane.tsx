import { useEffect, useRef, useState, type DragEvent, type MouseEvent } from 'react';
import { ArrowDown, Maximize, Minimize, Users, X } from '../icons';
import { UiButton } from '../kit/UiButton';
import { UiProgress } from '../kit/UiProgress';
import { preferences } from '../lib/preferences';
import { observer } from '../lib/reactive';
import type { Session } from '../lib/session';
import { droppedOf, hasFiles } from '../lib/transfers';
import { CliSearch } from './CliSearch';
import { useCli } from './context';

/** Um terminal na tela, com o cabeçalho quando a aba está dividida, a busca, o aviso de que terminou e o menu do botão direito. */
export const CliPane = observer(function CliPane({ id }: { id: number }) {
  const cli = useCli();
  // A do momento em que o painel apareceu: fechado, o terminal sai da lista antes de o painel sair da tela.
  const [session] = useState(() => cli.sessions.get(id));
  return session ? <PaneOf session={session} /> : null;
});

const PaneOf = observer(function PaneOf({ session }: { session: Session }) {
  const cli = useCli();
  const { ui, actions } = cli;
  const { id, state } = session;
  const box = useRef<HTMLDivElement>(null);
  const [over, setOver] = useState(false);
  const tab = cli.tab.value;
  const divided = cli.divided.value;
  const active = tab?.active === id;
  const name = state.busy && state.process ? state.process : state.folder || 'Terminal';
  const code = state.ended?.code ?? 0;

  useEffect(() => {
    const el = box.current!;
    let settle: ReturnType<typeof setTimeout> | undefined;
    const observer = new ResizeObserver(() => {
      clearTimeout(settle);
      settle = setTimeout(() => session.fit(), 60); // o programa redesenha a cada tamanho novo: só o final conta
    });
    void cli.place(session.id, el);
    observer.observe(el);
    return () => {
      clearTimeout(settle);
      observer.disconnect();
      session.unmount(el);
    };
  }, [cli, session]);

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setOver(false);
    cli.select(id);
    cli.drop(session, droppedOf(e.dataTransfer));
  };
  const onMenu = (e: MouseEvent) => {
    if (e.shiftKey) return; // com Shift, o menu do navegador
    e.preventDefault();
    cli.select(id);
    const { term } = session;
    if (term.modes.mouseTrackingMode !== 'none') return; // o programa em uso cuida do mouse
    if (preferences.rightClick === 'paste') {
      if (!term.hasSelection()) return void cli.pasteClipboard();
      void cli.copy(term.getSelection());
      return term.clearSelection();
    }
    const line = { divider: true, label: '' };
    cli.popup(e.clientX, e.clientY, [
      actions.item('text.copy', { disabled: !term.hasSelection() }),
      actions.item('text.paste'),
      actions.item('text.all'),
      actions.item('text.search'),
      line,
      actions.item('pane.right'),
      actions.item('pane.down'),
      actions.item('pane.zoom', {
        checked: undefined,
        label: cli.tab.value?.zoomed ? 'Voltar aos painéis' : 'Ampliar este painel',
      }),
      line,
      actions.item('text.clear'),
      actions.item('text.save'),
      line,
      actions.item('pane.close', { danger: true }),
    ]);
  };

  return (
    <section
      className="ods-cli-pane"
      aria-label={`Terminal: ${name}`}
      data-active={(divided && active) || undefined}
      onFocus={() => cli.select(id)}
      onContextMenu={onMenu}
    >
      {divided && (
        <header
          className="ods-cli-pane-head"
          onMouseDown={(e) => {
            e.preventDefault();
            cli.select(id);
            cli.focus();
          }}
        >
          {tab?.together && <Users size={16} className="mr-2" data-tone="warning" aria-hidden="true" />}
          <span className="min-w-0 flex-1 truncate">{name}</span>
          <button
            type="button"
            className="ods-icon-button"
            aria-label={tab?.zoomed ? 'Voltar aos painéis' : 'Ampliar este painel'}
            onClick={() => {
              cli.select(id);
              actions.run('pane.zoom');
            }}
          >
            {tab?.zoomed ? <Minimize size={16} /> : <Maximize size={16} />}
          </button>
          <button
            type="button"
            className="ods-icon-button"
            aria-label="Fechar este painel"
            onClick={() => cli.close([id])}
          >
            <X size={16} />
          </button>
        </header>
      )}
      <div
        className="ods-cli-screen"
        data-flash={state.flash || undefined}
        onMouseDown={(e) => {
          if (e.target !== e.currentTarget) return;
          e.preventDefault();
          cli.select(id);
          session.focus();
        }}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(hasFiles(e.dataTransfer));
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
        }}
        onDrop={onDrop}
      >
        {state.progress && (
          <UiProgress
            className="ods-cli-progress"
            value={state.progress.value}
            tone={state.progress.tone}
            indeterminate={state.progress.value === null}
            label="Progresso do programa"
          />
        )}
        <div ref={box} className="ods-cli-box" />
        {state.away && (
          <button
            type="button"
            className="ods-icon-button ods-cli-end"
            aria-label="Ir para o fim"
            onClick={() => {
              session.term.scrollToBottom();
              session.focus();
            }}
          >
            <ArrowDown size={20} />
          </button>
        )}
        {ui.searching && active && <CliSearch session={session} />}
        {over && <p className="ods-cli-drop">Solte para enviar a {state.folder || '/'}</p>}
      </div>
      {state.ended && (
        <footer className="ods-cli-over" role="status">
          <span className="min-w-0 flex-1">
            {code < 0
              ? `O servidor derrubou este terminal (sinal ${-code}).`
              : `Este terminal terminou${code ? `, com o código ${code}` : ''}.`}
          </span>
          <UiButton size="sm" variant="ghost" onClick={() => cli.discard(id)}>
            Fechar
          </UiButton>
          <UiButton size="sm" variant="tonal" onClick={() => cli.reopen(id)}>
            Abrir outro
          </UiButton>
        </footer>
      )}
    </section>
  );
});
