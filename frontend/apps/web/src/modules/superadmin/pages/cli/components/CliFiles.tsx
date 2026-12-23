import { useCallback, useEffect, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import {
  ArrowUp,
  Download,
  File as FileIcon,
  Folder as FolderIcon,
  FolderPlus,
  RefreshCw,
  Trash2,
  Upload,
  X,
} from '../icons';
import { UiCheckbox } from '../kit/fields';
import { Tip } from '../kit/Tip';
import { UiButton } from '../kit/UiButton';
import type { MenuItem } from '../kit/UiDropdown';
import { UiProgress } from '../kit/UiProgress';
import { UiRowMenu } from '../kit/UiRowMenu';
import { UiSearchInput } from '../kit/UiSearchInput';
import { UiSpinner } from '../kit/UiSpinner';
import type { FileEntry, Folder } from '../lib/protocol';
import { observer } from '../lib/reactive';
import { dateAndTime, join, matches, parentOf, quoted, sizeOf } from '../lib/text';
import { droppedOf, hasFiles, type Transfer } from '../lib/transfers';
import { useCli } from './context';

/** Quantos aparecem: uma pasta com milhares de arquivos travaria a página. */
const PAGE = 300;
const LINE: MenuItem = { divider: true, label: '' };
type Sort = 'name' | 'size' | 'at';
const ORDER: Record<Sort, (a: FileEntry, b: FileEntry) => number> = {
  name: () => 0,
  size: (a, b) => b.size - a.size,
  at: (a, b) => b.at - a.at,
};
const leads = (e: FileEntry) => (e.kind === 'l' ? e.leads : e.kind) === 'd';

/** Os arquivos do servidor: a pasta do terminal em uso (ou outra), com envio, download, nova pasta, renomear e excluir. */
export const CliFiles = observer(function CliFiles() {
  const cli = useCli();
  const { ui, connection, transfers, fail } = cli;
  const { files } = ui;
  const [folder, setFolder] = useState<Folder>();
  const [problem, setProblem] = useState('');
  const [loading, setLoading] = useState(false);
  const [filter, setFilter] = useState('');
  const [sort, setSort] = useState<Sort>('name');
  const [chosen, setChosen] = useState<string[]>([]);
  const [shown, setShown] = useState(PAGE);
  const [over, setOver] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const turn = useRef(0);
  const back = useRef<() => void>(() => undefined);
  /** A pasta à vista, para o que termina depois de ela mudar. */
  const seen = useRef<string | null>(null);

  const entries = (folder?.entries ?? [])
    .filter((e) => (files.hidden || !e.name.startsWith('.')) && matches(e.name, filter))
    .sort(
      (a, b) =>
        Number(leads(b)) - Number(leads(a)) ||
        ORDER[sort](a, b) ||
        a.name.localeCompare(b.name, 'pt-BR', { numeric: true }),
    );
  const where = folder?.path ?? files.path;
  const pathOf = (e: FileEntry) => join(where, e.name);

  const load = useCallback(
    async (path = seen.current ?? files.path) => {
      const mine = ++turn.current;
      setLoading(true);
      try {
        const found = await connection.request<Folder>('list', { path });
        if (mine !== turn.current) return;
        if (found.path !== seen.current) {
          setFilter('');
          setShown(PAGE);
          setChosen([]);
        } else setChosen((names) => names.filter((name) => found.entries.some((e) => e.name === name)));
        seen.current = found.path;
        setFolder(found);
        files.path = found.path;
        setProblem('');
      } catch (e) {
        if (mine === turn.current) setProblem((e as Error).message);
      } finally {
        if (mine === turn.current) setLoading(false);
      }
    },
    [connection, files],
  );
  /** Ir a outra pasta solta a lista do terminal; voltar a acompanhar é no ⋮. */
  const go = (path: string) => {
    files.follow = false;
    void load(path);
  };
  // Acompanha a pasta do terminal; sem ela, abre a última que se viu.
  const followed = files.follow ? cli.session.value?.state.folder || null : null;
  useEffect(() => {
    if (followed ? followed !== seen.current : seen.current === null) void load(followed ?? undefined);
  }, [followed, load]);
  // Um envio que terminou nesta pasta, ou a conexão que voltou: a lista se atualiza.
  const landed = transfers.list.filter(
    (t) => t.kind === 'up' && t.state === 'done' && t.path === where,
  ).length;
  const { online } = connection.state;
  const last = useRef({ landed, online, where });
  useEffect(() => {
    const before = last.current;
    last.current = { landed, online, where };
    if ((before.where === where && before.landed !== landed) || (online && !before.online)) void load();
  }, [landed, online, where, load]);

  // ---------------------------------------------------------------- ações
  const create = () =>
    cli.ask({
      title: 'Nova pasta',
      field: { label: 'Nome da pasta', value: '' },
      answers: [
        {
          label: 'Criar',
          run: (name) => connection.request('mkdir', { path: where, name }).then(() => load()),
        },
      ],
    });
  const rename = (e: FileEntry) =>
    cli.ask({
      title: leads(e) ? 'Renomear a pasta' : 'Renomear o arquivo',
      field: { label: 'Nome', value: e.name },
      answers: [
        {
          label: 'Salvar',
          run: (name) => connection.request('rename', { path: pathOf(e), name }).then(() => load()),
        },
      ],
    });
  const erase = (names: string[]) => {
    const paths = names.map((name) => join(where, name));
    cli.ask({
      title: names.length === 1 ? `Excluir ${names[0]}?` : `Excluir ${names.length} itens?`,
      body: ['Excluir é definitivo: não há lixeira no servidor. As pastas saem com tudo o que têm.'],
      quote: paths.slice(0, 20).join('\n') + (paths.length > 20 ? `\ne mais ${paths.length - 20}` : ''),
      answers: [
        {
          label: 'Excluir',
          danger: true,
          run: () => connection.request('delete', { paths }).finally(() => load()),
        },
      ],
    });
  };
  const download = (e: FileEntry) =>
    transfers.download(pathOf(e), e.kind === 'f' ? e.size : null, leads(e)).catch(fail);
  const downloadAll = async () => {
    // Um por vez: cada um grande pede ao navegador onde gravar.
    for (const e of entries.filter((item) => chosen.includes(item.name))) await download(e);
    setChosen([]);
  };
  const choose = () => {
    back.current = cli.chooser();
    picker.current?.click();
  };
  const pick = (e: ChangeEvent<HTMLInputElement>) => {
    transfers.upload([...(e.target.files ?? [])], where);
    e.target.value = '';
    back.current();
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setOver(false);
    void transfers
      .drop(droppedOf(e.dataTransfer), where)
      .catch(fail)
      .then(() => load());
  };
  const mark = (name: string, on: boolean) =>
    setChosen((names) => (on ? [...names, name] : names.filter((n) => n !== name)));

  const items = (e: FileEntry): MenuItem[] => [
    { label: leads(e) ? 'Baixar em .tar.gz' : 'Baixar', action: () => void download(e) },
    { label: 'Abrir o terminal aqui', action: () => cli.open({ folder: pathOf(e) }), hidden: !leads(e) },
    { label: 'Editar no terminal', action: () => cli.edit(pathOf(e)), hidden: leads(e) },
    {
      label: 'Acompanhar no terminal',
      action: () => cli.open({ run: `tail -n 100 -f ${quoted(pathOf(e))}` }),
      hidden: leads(e),
    },
    LINE,
    { label: 'Escrever o caminho no terminal', action: () => cli.type(quoted(pathOf(e))) },
    { label: 'Copiar o caminho', action: () => void cli.copy(pathOf(e), 'Caminho copiado') },
    LINE,
    { label: 'Renomear', action: () => rename(e) },
    { label: 'Excluir', action: () => erase([e.name]), danger: true },
  ];
  const more: MenuItem[] = [
    {
      label: 'Acompanhar a pasta do terminal',
      checked: files.follow,
      action: () => (files.follow = !files.follow),
    },
    { label: 'Mostrar os ocultos', checked: files.hidden, action: () => (files.hidden = !files.hidden) },
    LINE,
    { label: 'Ordenar pelo nome', checked: sort === 'name', action: () => setSort('name') },
    { label: 'Ordenar pelo tamanho', checked: sort === 'size', action: () => setSort('size') },
    { label: 'Ordenar pela data', checked: sort === 'at', action: () => setSort('at') },
    LINE,
    { label: 'Abrir o terminal aqui', action: () => cli.open({ folder: where }) },
    {
      label: 'Baixar esta pasta',
      action: () => void transfers.download(where, null, true).catch(fail),
      hidden: where === '/',
    },
  ];

  return (
    <>
      <div className="ods-cli-tray">
        <form
          className="ods-cli-path"
          onSubmit={(e) => {
            e.preventDefault();
            go(files.path);
          }}
        >
          <Tip text="Pasta acima" side="bottom">
            <button
              type="button"
              className="ods-icon-button"
              aria-label="Pasta acima"
              disabled={where === '/'}
              onClick={() => go(parentOf(where))}
            >
              <ArrowUp size={20} />
            </button>
          </Tip>
          <input
            value={files.path}
            onChange={(e) => (files.path = e.target.value)}
            type="text"
            className="ods-field ods-field--sm min-w-0 flex-1"
            aria-label="Pasta"
            autoComplete="off"
            spellCheck={false}
          />
          <Tip text="Atualizar" side="bottom">
            <button
              type="button"
              className="ods-icon-button"
              aria-label="Atualizar"
              onClick={() => void load()}
            >
              <RefreshCw size={20} />
            </button>
          </Tip>
          <UiRowMenu items={more} label="Opções da lista" />
        </form>
        {!chosen.length ? (
          <div className="ods-cli-tray-row">
            <UiSearchInput
              value={filter}
              onChange={setFilter}
              className="min-w-0 flex-1"
              placeholder="Filtrar"
              label="Filtrar os arquivos"
            />
            <UiButton size="sm" variant="tonal" onClick={choose}>
              <Upload size={18} />
              Enviar
            </UiButton>
            <Tip text="Nova pasta" side="bottom">
              <button type="button" className="ods-icon-button" aria-label="Nova pasta" onClick={create}>
                <FolderPlus size={20} />
              </button>
            </Tip>
            <input
              ref={(el) => {
                picker.current = el;
                if (el) el.oncancel = () => back.current();
              }}
              type="file"
              multiple
              hidden
              onChange={pick}
            />
          </div>
        ) : (
          <div className="ods-cli-tray-row" role="status">
            <button
              type="button"
              className="ods-icon-button"
              aria-label="Limpar a seleção"
              onClick={() => setChosen([])}
            >
              <X size={20} />
            </button>
            <span className="min-w-0 flex-1">
              {chosen.length === 1 ? '1 selecionado' : `${chosen.length} selecionados`}
            </span>
            <UiButton size="sm" variant="text" onClick={() => void downloadAll()}>
              <Download size={18} />
              Baixar
            </UiButton>
            <UiButton size="sm" variant="secondary-danger" onClick={() => erase(chosen)}>
              <Trash2 size={18} />
              Excluir
            </UiButton>
          </div>
        )}
      </div>
      <div
        className="ods-cli-list"
        data-over={over || undefined}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(hasFiles(e.dataTransfer));
        }}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
      >
        {problem ? (
          <p role="alert" className="ods-menu-note">
            {problem}
          </p>
        ) : !folder ? (
          <p className="ods-menu-note">
            <UiSpinner size="sm" decorative />
            Abrindo a pasta…
          </p>
        ) : (
          !entries.length &&
          !loading && (
            <p className="ods-menu-note">
              {filter
                ? 'Nada com este nome nesta pasta.'
                : folder.entries.length
                  ? 'Só arquivos ocultos.'
                  : 'Pasta vazia. Solte arquivos aqui para enviar.'}
            </p>
          )
        )}
        {folder && !problem && (
          <ul>
            {entries.slice(0, shown).map((e) => {
              const picked = chosen.includes(e.name);
              const Icon = leads(e) ? FolderIcon : FileIcon;
              return (
                <li key={e.name} className="ods-cli-file" data-selected={picked || undefined}>
                  <UiCheckbox
                    checked={picked}
                    onChange={(on) => mark(e.name, on)}
                    aria-label={`Selecionar ${e.name}`}
                  />
                  <button
                    type="button"
                    className="ods-cli-file-main"
                    onClick={() => (leads(e) ? go(pathOf(e)) : mark(e.name, !picked))}
                  >
                    <Icon size={20} aria-hidden="true" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">
                        {e.name}
                        {e.to && ` → ${e.to}`}
                      </span>
                      <span className="ods-list-detail truncate">
                        {leads(e) ? '' : `${sizeOf(e.size)} · `}
                        {dateAndTime(e.at)} · {e.owner} · {e.mode}
                      </span>
                    </span>
                  </button>
                  <UiRowMenu items={items(e)} label={`Ações para ${e.name}`} />
                </li>
              );
            })}
          </ul>
        )}
        {entries.length > shown && (
          <UiButton size="sm" variant="text" className="m-2" onClick={() => setShown(shown + PAGE)}>
            Mostrar mais ({entries.length - shown})
          </UiButton>
        )}
        {folder && folder.total > folder.entries.length && (
          <p className="ods-menu-note">
            A pasta tem {folder.total.toLocaleString('pt-BR')} itens: aqui estão os primeiros{' '}
            {folder.entries.length.toLocaleString('pt-BR')}. Use o terminal para os demais.
          </p>
        )}
      </div>
      {transfers.list.length > 0 && <Transfers />}
    </>
  );
});

// ---------------------------------------------------------------- transferências
const STATES: Record<Transfer['state'], string> = {
  waiting: 'Na fila',
  running: '',
  done: 'Pronto',
  failed: 'Falhou',
  canceled: 'Cancelado',
};
function detail(t: Transfer): string {
  if (t.error) return t.error;
  if (t.state === 'running') return `${sizeOf(t.done)}${t.size === null ? '' : ` de ${sizeOf(t.size)}`}`;
  return `${STATES[t.state]}${t.state === 'done' ? ` · ${sizeOf(t.done || t.size || 0)}` : ''}`;
}
const moving = (t: Transfer) => t.state === 'running' || t.state === 'waiting';
/** O que está a caminho vem antes, e o que falhou logo depois; de uma pasta grande, só o começo da fila aparece. */
const RANK: Record<Transfer['state'], number> = { running: 0, failed: 1, waiting: 2, done: 3, canceled: 3 };
const MOST = 100;

const Transfers = observer(function Transfers() {
  const { transfers } = useCli();
  const queue = [...transfers.list].sort((a, b) => RANK[a.state] - RANK[b.state]);
  return (
    <section className="ods-cli-transfers" aria-label="Transferências">
      <header className="ods-menu-label">
        Transferências
        {transfers.list.some((t) => !moving(t)) && (
          <UiButton size="sm" variant="text" onClick={() => transfers.clear()}>
            Limpar
          </UiButton>
        )}
      </header>
      <ul>
        {queue.slice(0, MOST).map((t) => {
          const Icon = t.kind === 'up' ? Upload : Download;
          return (
            <li key={t.id} className="ods-cli-transfer">
              <Icon size={20} aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <span className="block truncate">{t.name}</span>
                {moving(t) && (
                  <UiProgress
                    className="my-1"
                    value={t.size ? (100 * t.done) / t.size : 0}
                    indeterminate={t.state === 'running' && t.size === null}
                    label={`Progresso de ${t.name}`}
                  />
                )}
                <span className={`ods-list-detail${t.state === 'failed' ? ' text-danger-600' : ''}`}>
                  {detail(t)}
                </span>
              </div>
              {moving(t) ? (
                <button
                  type="button"
                  className="ods-icon-button"
                  aria-label={`Cancelar ${t.name}`}
                  onClick={() => transfers.cancel(t.id)}
                >
                  <X size={20} />
                </button>
              ) : (
                t.state !== 'done' && (
                  <Tip text="Tentar de novo" side="left">
                    <button
                      type="button"
                      className="ods-icon-button"
                      aria-label={`Tentar de novo: ${t.name}`}
                      onClick={() => transfers.retry(t.id)}
                    >
                      <RefreshCw size={20} />
                    </button>
                  </Tip>
                )
              )}
            </li>
          );
        })}
      </ul>
      {queue.length > MOST && (
        <p className="ods-menu-note">E mais {(queue.length - MOST).toLocaleString('pt-BR')}.</p>
      )}
    </section>
  );
});
