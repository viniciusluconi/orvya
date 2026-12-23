import { useEffect, useRef } from 'react';
import { Clipboard, Search } from '../icons';
import { observer } from '../lib/reactive';
import { useCli } from './context';

const ARROWS = [
  ['←', 'D', 'Seta para a esquerda'],
  ['↓', 'B', 'Seta para baixo'],
  ['↑', 'A', 'Seta para cima'],
  ['→', 'C', 'Seta para a direita'],
];
const KEYS = [
  ['|'],
  ['/'],
  ['-'],
  ['~'],
  ['*'],
  ['$'],
  ['Home', '\x1b[H'],
  ['End', '\x1b[F'],
  ['PgUp', '\x1b[5~'],
  ['PgDn', '\x1b[6~'],
];

/** As teclas que faltam no teclado do celular. O toque não tira o foco do terminal, para o teclado não fechar. */
export const CliKeys = observer(function CliKeys() {
  const cli = useCli();
  const { ui, session } = cli;
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = root.current!;
    const keep = (e: Event) => e.preventDefault();
    el.addEventListener('pointerdown', keep);
    el.addEventListener('mousedown', keep);
    return () => {
      el.removeEventListener('pointerdown', keep);
      el.removeEventListener('mousedown', keep);
    };
  }, []);

  const send = (data: string) => session.value && cli.input(session.value, data);
  /** O programa escolhe como quer receber as setas (o bash e o vim pedem formas diferentes). */
  const arrow = (letter: string) =>
    send((session.value?.term.modes.applicationCursorKeysMode ? '\x1bO' : '\x1b[') + letter);
  return (
    <div ref={root} className="ods-cli-touch scrollbar-none" role="toolbar" aria-label="Teclas do terminal">
      <button type="button" onClick={() => send('\x1b')}>
        Esc
      </button>
      <button type="button" onClick={() => send('\t')}>
        Tab
      </button>
      <button type="button" aria-pressed={ui.ctrl} onClick={() => (ui.ctrl = !ui.ctrl)}>
        Ctrl
      </button>
      <button type="button" aria-pressed={ui.alt} onClick={() => (ui.alt = !ui.alt)}>
        Alt
      </button>
      {ARROWS.map(([sign, letter, label]) => (
        <button key={letter} type="button" aria-label={label} onClick={() => arrow(letter)}>
          {sign}
        </button>
      ))}
      <button type="button" aria-label="Colar" onClick={() => void cli.pasteClipboard()}>
        <Clipboard size={20} />
      </button>
      {KEYS.map(([label, data]) => (
        <button key={label} type="button" onClick={() => send(data ?? label)}>
          {label}
        </button>
      ))}
      <button type="button" aria-label="Buscar no terminal" onClick={() => (ui.searching = true)}>
        <Search size={20} />
      </button>
    </div>
  );
});
