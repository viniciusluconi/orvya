import { useCallback, useEffect, useId, useState, type FormEvent } from 'react';
import { Play, Plus } from '../icons';
import { UiInput, UiTextarea } from '../kit/fields';
import { Tip } from '../kit/Tip';
import { UiButton } from '../kit/UiButton';
import type { MenuItem } from '../kit/UiDropdown';
import { UiModal } from '../kit/UiModal';
import { UiRowMenu } from '../kit/UiRowMenu';
import { UiSearchInput } from '../kit/UiSearchInput';
import type { SavedCommand } from '../lib/protocol';
import { observer } from '../lib/reactive';
import { READY } from '../lib/ready';
import { matches } from '../lib/text';
import { useCli } from './context';

/** Os comandos guardados no servidor e os prontos do Orvya: um clique escreve no terminal, sem executar; o ▶ executa. */
export const CliCommands = observer(function CliCommands() {
  const cli = useCli();
  const { connection, keeping, fail } = cli;
  const formId = useId();
  const [own, setOwn] = useState<SavedCommand[]>([]);
  const [text, setText] = useState('');
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    connection
      .request<SavedCommand[]>('commands')
      .then((items) => {
        setOwn(items);
        setLoaded(true);
      })
      .catch(fail);
  }, [connection, fail]);
  const save = (items: SavedCommand[]) =>
    connection.request<SavedCommand[]>('commands', { items }).then(setOwn);

  const groups = [{ group: 'Guardados', items: own }, ...READY].map((g) => ({
    ...g,
    items: g.items.filter((c) => matches(`${c.name} ${c.command}`, text)),
  }));

  // ---------------------------------------------------------------- guardar e editar
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState<SavedCommand>({ name: '', command: '' });
  const [editing, setEditing] = useState<SavedCommand | null>(null);
  const edit = useCallback((command: Partial<SavedCommand>, old: SavedCommand | null = null) => {
    setForm({ name: command.name ?? '', command: command.command ?? '' });
    setEditing(old);
    setOpen(true);
  }, []);
  const kept = keeping.value;
  useEffect(() => {
    if (kept === null) return;
    edit({ command: kept });
    keeping.value = null;
  }, [kept, keeping, edit]);
  const complete = !!form.name.trim() && !!form.command.trim();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!complete || busy) return;
    setBusy(true);
    try {
      await save(editing ? own.map((c) => (c === editing ? form : c)) : [form, ...own]);
      setOpen(false);
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
    }
  };
  const raised = (c: SavedCommand) => {
    const list = own.filter((other) => other !== c);
    list.splice(own.indexOf(c) - 1, 0, c);
    return list;
  };
  const items = (c: SavedCommand): MenuItem[] => {
    const mine = own.includes(c);
    return [
      { label: 'Executar', action: () => cli.launch(c.command) },
      { label: 'Escrever no terminal', action: () => cli.write(c.command) },
      { label: 'Copiar', action: () => void cli.copy(c.command, 'Comando copiado') },
      { divider: true, label: '' },
      { label: 'Guardar nos meus', action: () => edit(c), hidden: mine },
      { label: 'Editar', action: () => edit(c, c), hidden: !mine },
      { label: 'Subir', action: () => void save(raised(c)).catch(fail), hidden: !mine || own[0] === c },
      {
        label: 'Excluir',
        danger: true,
        hidden: !mine,
        action: () =>
          cli.ask({
            title: `Excluir ${c.name}?`,
            body: ['O comando sai da lista de todos os que usam a CLI deste servidor.'],
            quote: c.command,
            answers: [
              { label: 'Excluir', danger: true, run: () => save(own.filter((other) => other !== c)) },
            ],
          }),
      },
    ];
  };

  return (
    <>
      <div className="ods-cli-tray">
        <div className="ods-cli-tray-row">
          <UiSearchInput
            value={text}
            onChange={setText}
            className="min-w-0 flex-1"
            placeholder="Pesquisar"
            label="Pesquisar nos comandos"
          />
          <UiButton size="sm" variant="tonal" onClick={() => edit({})}>
            <Plus size={18} />
            Novo
          </UiButton>
        </div>
      </div>
      <div className="ods-cli-list">
        {groups.map((g) => (
          <section
            key={g.group}
            hidden={!(g.items.length || (g.group === 'Guardados' && !text && loaded))}
            aria-label={g.group}
          >
            <h3 className="ods-menu-label">{g.group}</h3>
            {!g.items.length && <p className="ods-menu-note">Guarde aqui os comandos que você mais usa.</p>}
            <ul>
              {g.items.map((c, i) => (
                <li key={i} className="ods-cli-file">
                  <button type="button" className="ods-cli-file-main" onClick={() => cli.write(c.command)}>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{c.name}</span>
                      <code className="ods-list-detail truncate">{c.command}</code>
                    </span>
                  </button>
                  <Tip text="Executar" side="left">
                    <button
                      type="button"
                      className="ods-icon-button"
                      aria-label={`Executar ${c.name}`}
                      onClick={() => cli.launch(c.command)}
                    >
                      <Play size={20} />
                    </button>
                  </Tip>
                  <UiRowMenu items={items(c)} label={`Ações para ${c.name}`} />
                </li>
              ))}
            </ul>
          </section>
        ))}
        {text && !groups.some((g) => g.items.length) && (
          <p className="ods-menu-note" role="status">
            Nada encontrado para “{text.trim()}”.
          </p>
        )}
      </div>
      <UiModal
        open={open}
        onClose={() => setOpen(false)}
        title={editing ? 'Editar o comando' : 'Guardar um comando'}
        dismissible={!busy}
        footer={
          <>
            <UiButton variant="ghost" disabled={busy} onClick={() => setOpen(false)}>
              Cancelar
            </UiButton>
            <UiButton variant="primary" type="submit" form={formId} loading={busy} disabled={!complete}>
              Salvar
            </UiButton>
          </>
        }
      >
        <form id={formId} className="space-y-6" onSubmit={submit}>
          <UiInput
            value={form.name}
            onChange={(name) => setForm({ ...form, name })}
            label="Nome"
            maxLength={120}
            required
            autofocus
            autoComplete="off"
          />
          <UiTextarea
            value={form.command}
            onChange={(command) => setForm({ ...form, command })}
            label="Comando"
            help="Onde ele muda a cada vez, escreva [[nome]]: a CLI pergunta o valor antes. Não guarde senhas aqui."
            rows={4}
            maxLength={8000}
            required
            spellCheck={false}
            className="font-mono"
          />
        </form>
      </UiModal>
    </>
  );
});
