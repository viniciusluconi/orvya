import { useCallback, useEffect, useState } from 'react';
import { Play, RefreshCw } from '../icons';
import { Tip } from '../kit/Tip';
import { UiButton } from '../kit/UiButton';
import type { MenuItem } from '../kit/UiDropdown';
import { UiRowMenu } from '../kit/UiRowMenu';
import { UiSearchInput } from '../kit/UiSearchInput';
import { UiSpinner } from '../kit/UiSpinner';
import type { PastCommand } from '../lib/protocol';
import { observer } from '../lib/reactive';
import { dateAndTime, matches } from '../lib/text';
import { useCli } from './context';

const PAGE = 200;

/** O histórico do root no servidor, do mais novo para o mais antigo: um clique escreve o comando no terminal; o ▶ executa. */
export const CliHistory = observer(function CliHistory() {
  const cli = useCli();
  const { connection, fail } = cli;
  const [items, setItems] = useState<PastCommand[]>();
  const [text, setText] = useState('');
  const [shown, setShown] = useState(PAGE);
  const found = (items ?? []).filter((c) => matches(c.command, text));
  const load = useCallback(() => {
    connection.request<PastCommand[]>('history').then(setItems).catch(fail);
  }, [connection, fail]);
  useEffect(load, [load]);

  const menu = (c: PastCommand): MenuItem[] => [
    { label: 'Executar', action: () => cli.run(c.command) },
    { label: 'Escrever no terminal', action: () => cli.type(c.command) },
    { label: 'Copiar', action: () => void cli.copy(c.command, 'Comando copiado') },
    { label: 'Guardar nos comandos', action: () => cli.keep(c.command) },
  ];
  return (
    <>
      <div className="ods-cli-tray">
        <div className="ods-cli-tray-row">
          <UiSearchInput
            value={text}
            onChange={(value) => {
              setText(value);
              setShown(PAGE);
            }}
            className="min-w-0 flex-1"
            placeholder="Pesquisar"
            label="Pesquisar no histórico"
          />
          <Tip text="Atualizar" side="bottom">
            <button
              type="button"
              className="ods-icon-button"
              aria-label="Atualizar o histórico"
              onClick={load}
            >
              <RefreshCw size={20} />
            </button>
          </Tip>
        </div>
      </div>
      <div className="ods-cli-list">
        {!items ? (
          <p className="ods-menu-note">
            <UiSpinner size="sm" decorative />
            Lendo o histórico…
          </p>
        ) : (
          !found.length && (
            <p className="ods-menu-note" role="status">
              {text ? `Nada encontrado para “${text.trim()}”.` : 'O histórico do root está vazio.'}
            </p>
          )
        )}
        <ul>
          {found.slice(0, shown).map((c) => (
            <li key={c.command} className="ods-cli-file">
              <button type="button" className="ods-cli-file-main" onClick={() => cli.type(c.command)}>
                <span className="min-w-0 flex-1">
                  <code className="block truncate">{c.command}</code>
                  {c.at && <span className="ods-list-detail">{dateAndTime(c.at)}</span>}
                </span>
              </button>
              <Tip text="Executar" side="left">
                <button
                  type="button"
                  className="ods-icon-button"
                  aria-label={`Executar ${c.command.slice(0, 60)}`}
                  onClick={() => cli.run(c.command)}
                >
                  <Play size={20} />
                </button>
              </Tip>
              <UiRowMenu items={menu(c)} label={`Ações para ${c.command.slice(0, 60)}`} />
            </li>
          ))}
        </ul>
        {found.length > shown && (
          <UiButton size="sm" variant="text" className="m-2" onClick={() => setShown(shown + PAGE)}>
            Mostrar mais ({found.length - shown})
          </UiButton>
        )}
      </div>
    </>
  );
});
