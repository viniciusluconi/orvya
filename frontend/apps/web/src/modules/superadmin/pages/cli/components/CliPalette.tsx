import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Check } from '../icons';
import { UiModal } from '../kit/UiModal';
import { UiSearchInput } from '../kit/UiSearchInput';
import type { Action } from '../lib/actions';
import { nextTick, observer } from '../lib/reactive';
import { hintOf } from '../lib/shortcuts';
import { matches } from '../lib/text';
import { useCli } from './context';

/** Todas as ações da CLI numa busca só (Ctrl+Shift+P), com o atalho de cada uma. */
export const CliPalette = observer(function CliPalette() {
  const { ui } = useCli();
  return (
    <UiModal open={ui.palette} onClose={() => (ui.palette = false)} title="Todas as ações">
      <Finder />
    </UiModal>
  );
});

const Finder = observer(function Finder() {
  const { ui, actions } = useCli();
  const [text, setText] = useState('');
  const [active, setActive] = useState(0);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => field.current?.focus(), []);

  const found = [
    ...actions.tabs.value,
    ...actions.shown.value.filter((a) => a.key !== 'app.palette'),
    ...(text.trim() ? actions.themes.value : []),
  ].filter((a) => matches(`${a.label} ${a.group} ${a.words ?? ''}`, text));
  const groups = [...new Set(found.map((a) => a.group))].map((group) => ({
    group,
    list: found.filter((a) => a.group === group),
  }));
  const order = groups.flatMap((g) => g.list);

  const run = (action?: Action) => {
    if (!action) return;
    ui.palette = false;
    void nextTick(() => actions.start(action));
  };
  const onKey = (e: KeyboardEvent) => {
    const steps: { [key: string]: number } = { ArrowDown: 1, ArrowUp: -1, PageDown: 8, PageUp: -8 };
    const step = steps[e.key];
    if (e.key === 'Enter') run(order[active]);
    else if (step && order.length) {
      const to = active + step;
      const next =
        Math.abs(step) > 1 ? Math.max(0, Math.min(order.length - 1, to)) : (to + order.length) % order.length;
      setActive(next);
      void nextTick(() => document.getElementById(`cli-acao-${next}`)?.scrollIntoView({ block: 'nearest' }));
    } else return;
    e.preventDefault();
  };
  return (
    <>
      <UiSearchInput
        ref={field}
        value={text}
        onChange={(value) => {
          setText(value);
          setActive(0);
        }}
        placeholder="O que você quer fazer?"
        label="Buscar uma ação"
        role="combobox"
        autoComplete="off"
        aria-controls="cli-acoes"
        aria-expanded="true"
        aria-autocomplete="list"
        aria-activedescendant={order.length ? `cli-acao-${active}` : undefined}
        onKeyDown={onKey}
      />
      <div id="cli-acoes" role="listbox" aria-label="Ações" className="ods-cli-palette">
        {!order.length && (
          <p role="status" className="ods-menu-note">
            Nada encontrado para “{text.trim()}”.
          </p>
        )}
        {groups.map((g) => (
          <div key={g.group} role="group" aria-label={g.group}>
            <p className="ods-menu-label">{g.group}</p>
            {g.list.map((a) => {
              const index = order.indexOf(a);
              const Icon = a.icon;
              return (
                <div
                  key={a.key}
                  id={`cli-acao-${index}`}
                  role="option"
                  className="ods-menu-item"
                  aria-selected={index === active}
                  data-active={index === active ? 'true' : undefined}
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseMove={() => setActive(index)}
                  onClick={() => run(a)}
                >
                  <Icon size={20} aria-hidden="true" />
                  <span className="min-w-0 truncate">{a.label}</span>
                  <span className="ods-menu-secondary">
                    {a.on?.() && (
                      <>
                        <Check size={16} className="inline" aria-hidden="true" /> Ligado{' '}
                      </>
                    )}
                    {hintOf(a.key)}
                  </span>
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </>
  );
});
