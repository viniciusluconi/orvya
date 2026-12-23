import { useEffect, useRef, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import { X } from '../icons';
import { UiTabs } from '../kit/UiTabs';
import { isTouch, preferences } from '../lib/preferences';
import { observer } from '../lib/reactive';
import type { PanelName } from '../lib/workspace';
import { CliCommands } from './CliCommands';
import { CliFiles } from './CliFiles';
import { CliHistory } from './CliHistory';
import { useCli } from './context';

const TABS = [
  { key: 'files', label: 'Arquivos' },
  { key: 'commands', label: 'Comandos' },
  { key: 'history', label: 'Histórico' },
];
const width = (value: number) => (preferences.panel = Math.round(Math.max(280, Math.min(720, value))));

/** O painel lateral: arquivos do servidor, comandos guardados e histórico. A largura se ajusta pela borda; no celular, ocupa a tela. */
export const CliSide = observer(function CliSide() {
  const { ui, focus } = useCli();
  const root = useRef<HTMLElement>(null);
  const { panel } = ui;

  /** Os comandos e o histórico já abrem prontos para procurar; trocando de aba dentro do painel, o foco fica na aba. */
  useEffect(() => {
    if (panel !== 'files' && !isTouch() && !root.current?.contains(document.activeElement))
      root.current?.querySelector<HTMLElement>('input[type="search"]')?.focus();
  }, [panel]);

  const pull = (e: PointerEvent<HTMLElement>) => {
    e.preventDefault();
    const handle = e.currentTarget;
    const start = preferences.panel + e.clientX;
    const move = (m: globalThis.PointerEvent) => width(start - m.clientX);
    handle.setPointerCapture(e.pointerId);
    handle.addEventListener('pointermove', move);
    handle.addEventListener('lostpointercapture', () => handle.removeEventListener('pointermove', move), {
      once: true,
    });
  };
  const onEdgeKey = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    width(preferences.panel + (e.key === 'ArrowLeft' ? 20 : -20));
  };
  const close = () => {
    ui.panel = null;
    focus();
  };
  return (
    <aside
      ref={root}
      className="ods-cli-side"
      aria-label="Painel lateral"
      style={{ '--side': `${preferences.panel}px` } as CSSProperties}
      // O Esc das janelas que o painel abre, fora dele, é só delas.
      onKeyDown={(e) => e.key === 'Escape' && e.currentTarget.contains(e.target as Node) && close()}
    >
      <div
        role="separator"
        tabIndex={0}
        className="ods-cli-divider ods-cli-side-edge"
        data-row=""
        aria-orientation="vertical"
        aria-label="Largura do painel"
        aria-valuemin={280}
        aria-valuemax={720}
        aria-valuenow={preferences.panel}
        onPointerDown={pull}
        onDoubleClick={() => width(380)}
        onKeyDown={onEdgeKey}
      />
      <header className="ods-cli-side-head">
        <UiTabs
          className="min-w-0 flex-1"
          value={panel ?? 'files'}
          tabs={TABS}
          label="Painel lateral"
          onChange={(key) => (ui.panel = key as PanelName)}
        />
        <button type="button" className="ods-icon-button" aria-label="Fechar o painel" onClick={close}>
          <X size={20} />
        </button>
      </header>
      {panel === 'files' ? <CliFiles /> : panel === 'commands' ? <CliCommands /> : <CliHistory />}
    </aside>
  );
});
