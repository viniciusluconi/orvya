import { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, MatchCase, MatchWord, Regex, X } from '../icons';
import { Tip } from '../kit/Tip';
import { observer } from '../lib/reactive';
import type { SearchOptions, Session } from '../lib/session';
import { useCli } from './context';

const TOGGLES = [
  { key: 'caseSensitive', label: 'Diferenciar maiúsculas', icon: MatchCase },
  { key: 'wholeWord', label: 'Palavra inteira', icon: MatchWord },
  { key: 'regex', label: 'Expressão regular', icon: Regex },
] as const;

/** Busca na saída do terminal: Enter vai ao anterior (o mais novo primeiro), Shift+Enter ao seguinte e Esc fecha. */
export const CliSearch = observer(function CliSearch({ session }: { session: Session }) {
  const { ui, focus } = useCli();
  const [text, setText] = useState(() => session.term.getSelection().split('\n')[0].trim());
  const [options, setOptions] = useState<SearchOptions>({
    caseSensitive: false,
    wholeWord: false,
    regex: false,
  });
  const field = useRef<HTMLInputElement>(null);
  const go = (back: boolean) => session.search(text, options, back);
  const { found } = session.state;

  const close = () => {
    ui.searching = false;
    focus();
  };
  useEffect(() => {
    session.search(text, options, true, true);
  }, [session, text, options]);
  useEffect(() => {
    field.current?.select();
    field.current?.focus();
    return () => session.calm();
  }, [session]);

  return (
    <div
      className="ods-cli-search"
      role="search"
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        e.preventDefault();
        close();
      }}
      onContextMenu={(e) => e.stopPropagation()}
    >
      <input
        ref={field}
        value={text}
        onChange={(e) => setText(e.target.value)}
        type="text"
        className="ods-cli-search-input"
        aria-label="Buscar no terminal"
        placeholder="Buscar no terminal"
        autoComplete="off"
        spellCheck={false}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return;
          e.preventDefault();
          go(!e.shiftKey);
        }}
      />
      <span className="ods-cli-search-count" role="status">
        {!text || !found ? '' : found.count ? `${found.index + 1} de ${found.count}` : 'Nada'}
      </span>
      {TOGGLES.map(({ key, label, icon: Icon }) => (
        <Tip key={key} text={label} side="bottom">
          <button
            type="button"
            className="ods-icon-button"
            aria-label={label}
            aria-pressed={options[key]}
            onClick={() => setOptions({ ...options, [key]: !options[key] })}
          >
            <Icon size={20} />
          </button>
        </Tip>
      ))}
      <Tip text="Anterior" side="bottom">
        <button type="button" className="ods-icon-button" aria-label="Anterior" onClick={() => go(true)}>
          <ArrowUp size={20} />
        </button>
      </Tip>
      <Tip text="Seguinte" side="bottom">
        <button type="button" className="ods-icon-button" aria-label="Seguinte" onClick={() => go(false)}>
          <ArrowDown size={20} />
        </button>
      </Tip>
      <button type="button" className="ods-icon-button" aria-label="Fechar a busca" onClick={close}>
        <X size={20} />
      </button>
    </div>
  );
});
