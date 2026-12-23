import '../styles/kit.css';
import '../styles/cli.css';
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { trapTabWithin } from '../kit/dialog';
import { scopeRoot } from '../kit/scope';
import { UiAlert } from '../kit/UiAlert';
import { UiButton } from '../kit/UiButton';
import { UiDropdown } from '../kit/UiDropdown';
import { UiSpinner } from '../kit/UiSpinner';
import type { Connection } from '../lib/connection';
import { isTouch, preferences } from '../lib/preferences';
import type { Reason } from '../lib/protocol';
import { observer } from '../lib/reactive';
import { lockScroll } from '../lib/scrollLock';
import { schemeOf } from '../lib/themes';
import { createCli, type Cli } from '../lib/workspace';
import { CliBar } from './CliBar';
import { CliKeys } from './CliKeys';
import { CliLayout } from './CliLayout';
import { CliPalette } from './CliPalette';
import { CliPreferences } from './CliPreferences';
import { CliQuestion } from './CliQuestion';
import { CliShortcuts } from './CliShortcuts';
import { CliSide } from './CliSide';
import { CliStatus } from './CliStatus';
import { CliContext, useCli } from './context';

/** Cria a CLI com a conexão já aceita e a encerra ao sair. */
export default function CliWorkspace({
  connection,
  onClosed,
}: {
  connection: Connection;
  onClosed: (reason: Reason) => void;
}) {
  const [cli, setCli] = useState<Cli | null>(null);
  const held = useRef<{ cli: Cli; ending?: ReturnType<typeof setTimeout> } | null>(null);
  const closed = useRef(onClosed);
  useEffect(() => {
    closed.current = onClosed;
  });
  useEffect(() => {
    // O StrictMode desmonta e monta de novo na hora: a conexão entrega o começo uma vez só, e a CLI tem de ser a mesma.
    if (held.current) clearTimeout(held.current.ending);
    else held.current = { cli: createCli(connection, (reason) => closed.current(reason)) };
    const mine = held.current;
    setCli(mine.cli);
    return () => {
      mine.ending = setTimeout(() => {
        mine.cli.dispose();
        held.current = null;
      });
    };
  }, [connection]);
  return (
    cli && (
      <CliContext.Provider value={cli}>
        <CliScreen />
      </CliContext.Provider>
    )
  );
}

/**
 * A CLI aberta, na tela toda: a barra com as abas, os terminais (que se dividem em painéis), o painel lateral (arquivos, comandos e
 * histórico) e a barra de situação. Fica por cima do Console Admin: as janelas e os menus dela abrem acima.
 */
const CliScreen = observer(function CliScreen() {
  const cli = useCli();
  const { state, ui, connection } = cli;
  const root = useRef<HTMLDivElement>(null);
  const pointer = useRef<{ show: () => void }>(null);
  const [touch] = useState(isTouch);
  const [now, setNow] = useState(Date.now);
  /** No celular, o teclado cobre a página: a CLI fica só com a parte que se vê. */
  const [view, setView] = useState<CSSProperties>({});

  const scheme = schemeOf(preferences.scheme);
  const left =
    connection.state.next === null ? 0 : Math.max(0, Math.ceil((connection.state.next - now) / 1000));
  const tab = cli.tab.value;
  const menu = cli.menu.value;
  const dark = cli.dark.value;

  // A moldura acompanha o tema do terminal, escuro ou claro, e a página volta ao dela ao sair.
  useLayoutEffect(() => {
    document.documentElement.dataset.odsWorkspace = dark ? 'dark' : 'light';
  }, [dark]);
  useLayoutEffect(() => {
    const unlock = lockScroll();
    const clock = setInterval(() => setNow(Date.now()), 1000);
    const visual = window.visualViewport;
    const fit = () =>
      setView(
        visual && visual.height < window.innerHeight - 1
          ? { top: `${visual.offsetTop}px`, height: `${visual.height}px` }
          : {},
      );
    fit();
    root.current?.focus({ preventScroll: true });
    visual?.addEventListener('resize', fit);
    visual?.addEventListener('scroll', fit);
    return () => {
      clearInterval(clock);
      unlock();
      visual?.removeEventListener('resize', fit);
      visual?.removeEventListener('scroll', fit);
      delete document.documentElement.dataset.odsWorkspace;
    };
  }, []);

  // Rolar também é usar; o que se solta fora dos terminais não abre no navegador.
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const options = { capture: true, passive: true };
    const events = ['wheel', 'touchmove', 'keydown', 'pointerdown'];
    events.forEach((name) => el.addEventListener(name, cli.touch, options));
    return () => events.forEach((name) => el.removeEventListener(name, cli.touch, options));
  }, [cli]);

  // O menu do botão direito e o das marcas dos comandos: o mesmo menu do kit, no lugar do clique.
  useEffect(() => {
    if (menu) pointer.current?.show();
  }, [menu]);

  return createPortal(
    <div
      ref={root}
      className="ods-cli"
      role="dialog"
      aria-modal="true"
      aria-label="CLI do servidor"
      tabIndex={-1}
      style={{ '--term': scheme.background, '--term-ink': scheme.foreground, ...view } as CSSProperties}
      // As janelas da CLI abrem fora daqui e cuidam do Tab delas.
      onKeyDown={(e) => root.current?.contains(e.target as Node) && trapTabWithin(root.current, e)}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => e.preventDefault()}
    >
      <CliBar />
      <div className="ods-cli-body">
        <div className="ods-cli-stage">
          <div className="ods-cli-notices">
            {!connection.state.online ? (
              <UiAlert
                tone="warning"
                title="A conexão com o servidor caiu"
                action={
                  <UiButton
                    variant="text"
                    onClick={() => {
                      connection.hurry();
                      cli.focus();
                    }}
                  >
                    Tentar agora
                  </UiButton>
                }
              >
                Os terminais continuam lá. {left > 1 ? `Nova tentativa em ${left} s.` : 'Tentando de novo…'}
              </UiAlert>
            ) : (
              state.idle !== null && (
                <UiAlert
                  tone="warning"
                  title={`A CLI será bloqueada em ${state.idle} s por falta de uso`}
                  action={
                    <UiButton variant="text" onClick={() => cli.stay()}>
                      Continuar
                    </UiButton>
                  }
                >
                  Os terminais continuam abertos no servidor.
                </UiAlert>
              )
            )}
          </div>
          {state.ready && tab ? (
            <CliLayout key={tab.id} pane={tab.zoomed ? { id: tab.active } : tab.root} />
          ) : (
            <div className="ods-cli-wait">
              <UiSpinner />
              Abrindo o terminal…
            </div>
          )}
        </div>
        {ui.panel && <CliSide />}
      </div>
      {touch && <CliKeys />}
      <CliStatus />

      {menu && (
        <UiDropdown
          ref={pointer}
          items={menu.items}
          label="Ações"
          align="left"
          style={{ position: 'fixed', left: `${menu.x}px`, top: `${menu.y}px` }}
        >
          {/* O foco que volta ao gatilho ao fechar segue para o terminal. */}
          <button type="button" tabIndex={-1} className="sr-only" onFocus={() => cli.focus()}>
            Ações
          </button>
        </UiDropdown>
      )}
      {ui.hint && (
        <span
          className="ods-tooltip-bubble"
          style={{ left: `${ui.hint.x + 12}px`, top: `${ui.hint.y + 16}px` }}
        >
          {ui.hint.text}
        </span>
      )}
      <CliPalette />
      <CliPreferences />
      <CliShortcuts />
      <CliQuestion />
    </div>,
    scopeRoot(),
  );
});
