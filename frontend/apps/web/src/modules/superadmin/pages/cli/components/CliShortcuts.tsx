import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { RotateCcw } from '../icons';
import { Tip } from '../kit/Tip';
import { UiButton } from '../kit/UiButton';
import { UiModal } from '../kit/UiModal';
import { UiSearchInput } from '../kit/UiSearchInput';
import { isMac, preferences } from '../lib/preferences';
import { observer } from '../lib/reactive';
import { actionOf, keysOf, pressed, usable, written } from '../lib/shortcuts';
import { matches } from '../lib/text';
import { useCli } from './context';

/** Os atalhos do teclado, que cada pessoa troca neste navegador: escolher a ação e apertar as teclas novas. */
export const CliShortcuts = observer(function CliShortcuts() {
  const { ui } = useCli();
  const close = () => (ui.shortcuts = false);
  return (
    <UiModal
      open={ui.shortcuts}
      onClose={close}
      title="Atalhos do teclado"
      size="lg"
      footer={
        <>
          <UiButton
            variant="ghost"
            disabled={!Object.keys(preferences.keys).length}
            onClick={() => (preferences.keys = {})}
          >
            Voltar todos ao padrão
          </UiButton>
          <UiButton variant="primary" onClick={close}>
            Concluir
          </UiButton>
        </>
      }
    >
      <Shortcuts />
    </UiModal>
  );
});

const Shortcuts = observer(function Shortcuts() {
  const { actions, ownsKeys } = useCli();
  const [text, setText] = useState('');
  const [catching, setCatching] = useState<string | null>(null);
  const [problem, setProblem] = useState('');
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (catching) button.current?.focus();
  }, [catching]);
  const list = actions.list.filter((a) =>
    matches(`${a.label} ${a.group} ${keysOf(a.key).map(written).join(' ')}`, text),
  );

  const set = (action: string, keys?: string) => {
    const { [action]: _, ...rest } = preferences.keys;
    preferences.keys = keys === undefined ? rest : { ...rest, [action]: keys };
    setCatching(null);
    setProblem('');
  };
  const onKey = (e: KeyboardEvent) => {
    if (!catching) return;
    e.preventDefault();
    e.stopPropagation();
    const combination = pressed(e.nativeEvent);
    if (!combination) return;
    if (combination === 'Esc') return setCatching(null);
    if (combination === 'Backspace') return set(catching, '');
    const other = actionOf(
      combination,
      actions.list.map((a) => a.key).filter((key) => key !== catching),
    );
    if (!usable(combination))
      setProblem(
        `${written(combination)} faz falta no terminal. Junte Ctrl, Alt${isMac ? ', ⌘' : ''} ou use uma tecla de função.`,
      );
    else if (other)
      setProblem(
        `${written(combination)} já é de “${actions.list.find((a) => a.key === other)!.label}”. Troque o de lá primeiro.`,
      );
    else set(catching, combination);
  };
  return (
    <div onKeyDownCapture={onKey}>
      <p className="ods-modal-text">
        Escolha uma ação e aperte as teclas novas; Backspace deixa a ação sem atalho e Esc desiste.{' '}
        {isMac ? '⌃1 a ⌃9' : 'Alt+1 a Alt+9'} vai a cada aba, e Alt com as setas, a cada painel.{' '}
        {ownsKeys ? 'Fora da tela cheia, o' : 'O'} {isMac ? '⌘T, o ⌘W e o ⌘N' : 'Ctrl+T, o Ctrl+W e o Ctrl+N'}{' '}
        são do navegador.
      </p>
      <UiSearchInput
        value={text}
        onChange={setText}
        className="my-4"
        placeholder="Pesquisar"
        label="Pesquisar nos atalhos"
      />
      {problem && (
        <p role="alert" className="ods-error mb-2">
          {problem}
        </p>
      )}
      <ul className="ods-cli-shortcuts">
        {list.map((a) => {
          const Icon = a.icon;
          const keys = keysOf(a.key);
          return (
            <li key={a.key} className="ods-list-item">
              <Icon size={20} aria-hidden="true" />
              <span className="ods-list-text">{a.label}</span>
              {catching === a.key ? (
                <button
                  key="catching"
                  ref={button}
                  type="button"
                  className="ods-cli-keys ods-cli-keys--catching"
                  onClick={() => {
                    setProblem('');
                    setCatching(null);
                  }}
                  onBlur={() => setCatching(null)}
                >
                  Aperte as teclas…
                </button>
              ) : (
                <button
                  key="keys"
                  type="button"
                  className="ods-cli-keys"
                  aria-label={`Trocar o atalho de ${a.label}: ${keys.map(written).join(' ou ') || 'nenhum'}`}
                  onClick={() => {
                    setProblem('');
                    setCatching(a.key);
                  }}
                >
                  {keys.map((k) => (
                    <kbd key={k}>{written(k)}</kbd>
                  ))}
                  {!keys.length && <span>Sem atalho</span>}
                </button>
              )}
              {preferences.keys[a.key] !== undefined && (
                <Tip text="Voltar ao padrão" side="left">
                  <button
                    type="button"
                    className="ods-icon-button"
                    aria-label={`Voltar ao padrão: ${a.label}`}
                    onClick={() => set(a.key)}
                  >
                    <RotateCcw size={20} />
                  </button>
                </Tip>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
});
