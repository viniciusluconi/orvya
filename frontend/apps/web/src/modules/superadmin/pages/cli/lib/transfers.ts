import { computed, reactive } from './reactive';
import type { Connection } from './connection';
import { FILE, PIECE, Refused, type Message } from './protocol';
import { join, nameOf, save } from './text';

/** Um arquivo a caminho: do computador para o servidor (`up`) ou o contrário (`down`). */
export interface Transfer {
  id: number;
  kind: 'up' | 'down';
  name: string;
  /** A pasta de destino (envio) ou o caminho no servidor (download). */
  path: string;
  /** Em bytes; null na pasta, que é empacotada enquanto desce. */
  size: number | null;
  done: number;
  state: 'waiting' | 'running' | 'done' | 'failed' | 'canceled';
  error: string | null;
}

/** O que fazer quando já existe um arquivo com o nome: trocar, deixar como está ou trocar todos os deste envio. */
export type Choice = 'replace' | 'skip' | 'all';
type Clash = (name: string, more: boolean) => Promise<Choice>;

/** Para onde vai o que desce: a memória da página ou, nos grandes, direto o arquivo que a pessoa escolheu. */
interface Sink {
  write: (bytes: Uint8Array) => Promise<void> | void;
  finish: (name: string) => Promise<void> | void;
  drop: () => void;
}

const AT_ONCE = 2;
/** O que pode seguir sem o servidor confirmar que gravou. */
const AHEAD = 1024 * 1024;
const CONFIRM = 128 * 1024;
/** Acima disto, e nas pastas, o navegador que sabe gravar direto no disco pergunta onde. */
const BIG = 64 * 1024 * 1024;
/** Mais do que isto não cabe na memória da página. */
const MOST_IN_MEMORY = 2 * 1024 ** 3;
/** Arquivos de uma pasta solta na página: com mais do que isto, um .tar.gz chega antes. */
const MOST_DROPPED = 2000;

type Picker = (options: { suggestedName: string }) => Promise<{
  createWritable: () => Promise<{
    write: (data: Uint8Array) => Promise<void>;
    close: () => Promise<void>;
    abort: () => Promise<void>;
  }>;
}>;
const picker = (): Picker | undefined =>
  (window as unknown as { showSaveFilePicker?: Picker }).showSaveFilePicker;

function memory(): Sink {
  let pieces: BlobPart[] = [];
  return {
    write: (bytes) => void pieces.push(bytes as BlobPart),
    finish: (name) => save(new Blob(pieces), name),
    drop: () => (pieces = []),
  };
}

/** Um arquivo ou uma pasta soltos na página; o que não veio do disco (a imagem de outro site) chega só como arquivo. */
export type Dropped = FileSystemEntry | File;
export const hasFiles = (data: DataTransfer | null): boolean => !!data?.types.includes('Files');
/** Só dá para ler na hora em que a pessoa solta. */
export const droppedOf = (data: DataTransfer | null): Dropped[] =>
  [...(data?.items ?? [])].flatMap((item) => item.webkitGetAsEntry() ?? item.getAsFile() ?? []);

/**
 * Os envios e downloads da CLI: dois por vez, no ritmo em que o outro lado confirma, com o erro e a chance de tentar de novo.
 * `chooser` é chamado antes de o navegador perguntar onde gravar, e o que ele devolve, depois.
 */
export function createTransfers(connection: Connection, clash: Clash, chooser: () => () => void) {
  const list = reactive<Transfer[]>([]);
  const jobs = new Map<number, () => Promise<void>>();
  const sinks = new Map<number, { sink: Sink; chain: Promise<void>; end: (error: string | null) => void }>();
  const wakes = new Map<number, () => void>();
  let count = 0;

  const find = (id: number) => list.find((item) => item.id === id);
  const running = computed(() => list.filter((item) => item.state === 'running' || item.state === 'waiting'));

  function add(
    kind: Transfer['kind'],
    name: string,
    path: string,
    size: number | null,
    job: (item: Transfer) => Promise<void>,
  ): void {
    const id = ++count;
    list.unshift({ id, kind, name, path, size, done: 0, state: 'waiting', error: null });
    jobs.set(id, () => job(find(id)!));
    pump();
  }

  function pump(): void {
    if (!connection.state.online) return;
    const next = [...list].reverse().find((item) => item.state === 'waiting');
    if (!next || list.filter((item) => item.state === 'running').length >= AT_ONCE) return;
    Object.assign(next, { state: 'running', done: 0, error: null });
    void jobs.get(next.id)!()
      .then(() => next.state === 'running' && (next.state = 'done'))
      .catch(
        (e: unknown) =>
          next.state === 'running' &&
          Object.assign(next, {
            state: 'failed',
            error: e instanceof Refused ? e.message : 'O navegador não conseguiu ler ou gravar o arquivo.',
          }),
      )
      .finally(() => {
        wakes.delete(next.id);
        sinks.delete(next.id);
        pump();
      });
    pump();
  }

  /** Espera a próxima notícia do servidor sobre esta transferência. */
  const news = (id: number) => new Promise<void>((resolve) => wakes.set(id, resolve));

  // ---------------------------------------------------------------- envio
  interface Batch {
    all: boolean;
    left: number;
  }

  function send(
    file: File,
    folder: string,
    batch: Batch,
    name = file.name,
    sent?: (path: string) => void,
  ): void {
    add('up', name, folder, file.size, async (item) => {
      const ask = (replace: boolean) =>
        connection.request('upload', {
          id: item.id,
          path: folder,
          name,
          size: file.size,
          replace,
        });
      batch.left--;
      try {
        await ask(batch.all);
      } catch (e) {
        if (!(e instanceof Refused) || e.code !== 'exists') throw e;
        const choice = await clash(name, batch.left > 0);
        if (choice === 'skip') return void (item.state = 'canceled');
        batch.all ||= choice === 'all';
        await ask(true);
      }
      for (let at = 0; at < file.size; at += PIECE) {
        const piece = new Uint8Array(await file.slice(at, at + PIECE).arrayBuffer());
        while (item.state === 'running' && at - item.done > AHEAD) await news(item.id);
        if (item.state !== 'running') return;
        connection.data(FILE, item.id, piece);
      }
      const { path } = await connection.request<{ path: string }>('done', { id: item.id });
      sent?.(path);
    });
  }

  function upload(files: File[], folder: string): void {
    const batch = { all: false, left: files.length };
    files.forEach((file) => send(file, folder, batch));
  }

  /** Um arquivo só, com o nome dado; `sent` recebe o caminho quando ele chega inteiro, também depois de tentar de novo. */
  const put = (file: File, folder: string, name: string, sent: (path: string) => void): void =>
    send(file, folder, { all: false, left: 1 }, name, sent);

  /** O que foi solto na página: arquivos e pastas, com tudo o que elas têm. */
  async function drop(dropped: Dropped[], folder: string): Promise<void> {
    const files: [File, string][] = [];
    const folders: [string, string][] = [];
    const walk = async (item: Dropped, into: string): Promise<void> => {
      if (files.length + folders.length >= MOST_DROPPED)
        throw new Refused(
          `São mais de ${MOST_DROPPED.toLocaleString('pt-BR')} itens. Junte tudo num arquivo só (.tar.gz ou .zip), envie e abra pelo terminal.`,
        );
      if (item instanceof File) return void files.push([item, into]);
      if (item.isFile)
        return void files.push([
          await new Promise<File>((resolve, reject) => (item as FileSystemFileEntry).file(resolve, reject)),
          into,
        ]);
      folders.push([into, item.name]);
      const reader = (item as FileSystemDirectoryEntry).createReader();
      for (;;) {
        // O navegador entrega a pasta aos poucos, até a lista vazia.
        const some = await new Promise<FileSystemEntry[]>((resolve, reject) =>
          reader.readEntries(resolve, reject),
        );
        if (!some.length) return;
        for (const inner of some) await walk(inner, join(into, item.name));
      }
    };
    for (const item of dropped) await walk(item, folder);
    for (const [path, name] of folders) {
      await connection.request('mkdir', { path, name }).catch((e: Refused) => {
        if (e.code !== 'exists') throw e;
      });
    }
    const batch = { all: false, left: files.length };
    files.forEach(([file, into]) => send(file, into, batch));
  }

  // ---------------------------------------------------------------- download
  /** Chamado no clique: é só nele que o navegador deixa escolher onde gravar. */
  async function download(path: string, size: number | null, folder = false): Promise<void> {
    let sink = memory;
    const name = nameOf(path) + (folder ? '.tar.gz' : '');
    const pick = picker();
    if (pick && (folder || (size ?? 0) > BIG)) {
      const back = chooser();
      try {
        const file = await pick({ suggestedName: name });
        sink = () => {
          const stream = file.createWritable();
          return {
            write: async (bytes) => (await stream).write(bytes),
            finish: async () => (await stream).close(),
            drop: () => void stream.then((s) => s.abort()).catch(() => undefined),
          };
        };
      } catch {
        return; // desistiu na janela do navegador
      } finally {
        back();
      }
    } else if ((size ?? 0) > MOST_IN_MEMORY) {
      throw new Refused(
        'Este navegador não recebe um arquivo tão grande. Use o Chrome ou o Edge, ou divida o arquivo com o comando split.',
      );
    }
    add('down', name, path, size, async (item) => {
      const target = sink();
      const end = new Promise<void>((resolve, reject) =>
        sinks.set(item.id, {
          sink: target,
          chain: Promise.resolve(),
          end: (error) => (error ? reject(new Refused(error)) : resolve()),
        }),
      );
      end.catch(() => undefined);
      try {
        const { size: real } = await connection.request<{ size: number | null }>('download', {
          id: item.id,
          path,
        });
        item.size = real;
        await end;
        await sinks.get(item.id)?.chain;
        if (item.state === 'running') await target.finish(name);
      } catch (e) {
        target.drop();
        throw e;
      }
    });
  }

  function receive(id: number, bytes: Uint8Array): void {
    const job = sinks.get(id);
    const item = find(id);
    if (!job || !item) return;
    job.chain = job.chain
      .then(() => job.sink.write(bytes))
      .then(() => {
        const before = item.done;
        item.done += bytes.length;
        if (Math.floor(before / CONFIRM) !== Math.floor(item.done / CONFIRM))
          connection.send({ t: 'got', id, position: item.done });
      });
    job.chain.catch(() => {
      job.end('O navegador não conseguiu gravar o arquivo.');
      connection.send({ t: 'cancel', id });
    });
  }

  // ---------------------------------------------------------------- notícias do servidor
  function message(news: Message): void {
    const id = news.id as number;
    const item = find(id);
    if (!item) return;
    if (news.t === 'got') item.done = news.position as number;
    else if (item.kind === 'down') sinks.get(id)?.end(news.error as string | null);
    else if (news.error && item.state === 'running')
      Object.assign(item, { state: 'failed', error: news.error });
    wakes.get(id)?.();
  }

  function stop(item: Transfer, state: 'canceled' | 'failed', error: string | null = null): void {
    Object.assign(item, { state, error });
    wakes.get(item.id)?.();
    sinks.get(item.id)?.end(error ?? 'Cancelado.');
  }

  function cancel(id: number): void {
    const item = find(id);
    if (!item || !['running', 'waiting'].includes(item.state)) return;
    if (item.state === 'running') connection.send({ t: 'cancel', id });
    stop(item, 'canceled');
  }

  /** De novo, do começo: o servidor não guarda a metade que chegou. */
  function retry(id: number): void {
    const item = find(id);
    if (item) item.state = 'waiting';
    pump();
  }

  /** A conexão caiu: o servidor para o que estava a caminho. */
  function lost(): void {
    list
      .filter((item) => item.state === 'running')
      .forEach((item) => stop(item, 'failed', 'A conexão caiu no meio.'));
  }

  function clear(): void {
    for (let i = list.length - 1; i >= 0; i--) {
      if (['running', 'waiting'].includes(list[i].state)) continue;
      jobs.delete(list[i].id);
      list.splice(i, 1);
    }
  }

  return {
    list,
    running,
    upload,
    put,
    drop,
    download,
    receive,
    message,
    cancel,
    retry,
    lost,
    clear,
    resume: pump,
  };
}
