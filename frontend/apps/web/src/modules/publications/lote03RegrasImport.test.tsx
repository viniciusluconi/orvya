import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError } from '@/lib/api';
import * as importModal from './ImportModal';

const { ImportModal } = importModal;
const clients: QueryClient[] = [];

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  clients.splice(0).forEach((client) => client.clear());
});

const CSV = 'data;diario;conteudo;cnj\n20/10/2026;DJE;Publicação válida para importar.;';

function open() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  const onClose = vi.fn();
  const onDone = vi.fn();
  const { container } = render(
    <QueryClientProvider client={client}>
      <FeedbackProvider>
        <ImportModal onClose={onClose} onDone={onDone} />
      </FeedbackProvider>
    </QueryClientProvider>,
  );
  return { onClose, onDone, container };
}

function paste(value = CSV) {
  fireEvent.click(screen.getByText('Colar conteúdo'));
  fireEvent.change(screen.getByLabelText('Conteúdo (CSV ou JSON)'), { target: { value } });
  fireEvent.click(screen.getByRole('button', { name: /^(Importar|Reimportar)/ }));
}

const result = (imported: number, rejected: number) => ({
  imported,
  rejected,
  errors: Array.from({ length: rejected }, (_, i) => ({
    line: i + 1,
    message: 'content: Conteúdo muito curto',
  })),
  rejectedItems: Array.from({ length: rejected }, () => ({ publishedAt: '20/10/2026', content: 'curto' })),
});

describe('arquivo salvo pelo Excel', () => {
  // "Intimação: 15 dias úteis" como o Excel em português grava no CSV comum (Windows-1252).
  const excel = Uint8Array.from(
    'data;conte\u00fado\n20/10/2026;Intima\u00e7\u00e3o: 15 dias \u00fateis',
    (c) => c.charCodeAt(0),
  );

  it('lê os acentos do CSV comum do Excel e continua lendo o CSV em UTF-8', () => {
    const { importText } = importModal;
    expect(importText(excel.buffer)).toBe('data;conteúdo\n20/10/2026;Intimação: 15 dias úteis');
    // Aspas curvas e travessão só existem no Windows-1252, não no ISO-8859-1.
    expect(importText(Uint8Array.from([0x93, 0xe9, 0x94, 0x96]).buffer)).toBe('“é”–');
    expect(importText(new TextEncoder().encode('Intimação').buffer as ArrayBuffer)).toBe('Intimação');
    expect(importText(new TextEncoder().encode('\ufeffdata;conteudo').buffer as ArrayBuffer)).toBe(
      'data;conteudo',
    );
  });

  it('o arquivo escolhido segue para a importação com os acentos', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue(result(1, 0));
    open();
    const file = new File([excel], 'publicacoes.csv', { type: 'text/csv' });
    // O jsdom não lê o arquivo: só o que o navegador entregaria.
    Object.assign(file, {
      arrayBuffer: async () => excel.buffer,
      text: async () => new TextDecoder().decode(excel),
    });
    fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: [file] } });
    fireEvent.click(screen.getByRole('button', { name: 'Importar' }));
    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(post.mock.calls[0][1]).toEqual({ csv: 'data;conteúdo\n20/10/2026;Intimação: 15 dias úteis' });
  });
});

describe('importação recusada inteira', () => {
  it.each([
    ['csv', 'Máximo de 500 publicações por importação.'],
    ['csv', 'Nenhuma publicação encontrada no arquivo.'],
    ['csv', 'Campo entre aspas não foi fechado (linha 3).'],
    ['items', 'Máximo de 500 publicações por importação'],
  ])('mostra o motivo que veio em %s: %s', async (path, message) => {
    vi.spyOn(api, 'post').mockRejectedValue(
      new ApiError(422, 'VALIDATION_ERROR', 'Revise os campos indicados', {
        fieldErrors: [{ path, message }],
      }),
    );
    open();
    paste();
    expect(await screen.findByText(message)).toBeTruthy();
    expect(screen.queryByText('Revise os campos indicados')).toBeNull();
  });

  it('a tela informa os limites e recusa o arquivo maior antes de enviar', async () => {
    const post = vi.spyOn(api, 'post');
    open();
    expect(screen.getByText(/Até 500 publicações e 2 MB por importação\./)).toBeTruthy();
    const file = new File(['x'], 'grande.csv', { type: 'text/csv' });
    Object.defineProperty(file, 'size', { value: 2 * 1024 * 1024 + 1 });
    fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: [file] } });
    expect(await screen.findByText(/grande\.csv: excede o limite de 2 MB\./)).toBeTruthy();
    expect(post).not.toHaveBeenCalled();
  });
});

describe('importação parcial', () => {
  it('ao fechar, a lista é atualizada com o que já entrou', async () => {
    vi.spyOn(api, 'post').mockResolvedValue(result(48, 2));
    const { onClose, onDone } = open();
    paste();
    fireEvent.click(await screen.findByRole('button', { name: 'Fechar' }));
    // As linhas rejeitadas ainda estão no campo: a confirmação de sempre.
    fireEvent.click(await screen.findByRole('button', { name: /Descartar/ }));
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(onClose).not.toHaveBeenCalled();
  });

  it('sem nada importado, fechar não mexe na lista', async () => {
    const { onClose, onDone } = open();
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(onDone).not.toHaveBeenCalled();
  });
});

describe('publicações que já estavam no escritório', () => {
  it.each([
    [3, 1, 0, '3 publicações importadas; 1 já existia ou estava repetida no arquivo.'],
    [1, 2, 0, '1 publicação importada; 2 já existiam ou estavam repetidas no arquivo.'],
    [2, 1, 1, '2 publicações importadas; 1 já existia ou estava repetida no arquivo; 1 linha ignorada.'],
    [
      0,
      2,
      1,
      'Nenhuma publicação foi importada; 2 já existiam ou estavam repetidas no arquivo; 1 linha ignorada.',
    ],
  ])('%i importadas, %i repetidas e %i rejeitadas', async (imported, duplicated, rejected, text) => {
    vi.spyOn(api, 'post').mockResolvedValue({ ...result(imported, rejected), duplicated });
    const { onDone } = open();
    paste();
    expect(await screen.findByText(text)).toBeTruthy();
    expect(onDone).toHaveBeenCalledTimes(rejected ? 0 : 1);
  });

  it('tudo repetido: a recusa diz o motivo', async () => {
    vi.spyOn(api, 'post').mockRejectedValue(
      new ApiError(422, 'IMPORT_DUPLICATED', 'Estas publicações já foram importadas.', {
        duplicated: 2,
      } as never),
    );
    open();
    paste();
    expect(await screen.findByText('Estas publicações já foram importadas.')).toBeTruthy();
  });
});

describe('singular e plural', () => {
  it.each([
    [1, 0, '1 publicação importada.'],
    [2, 0, '2 publicações importadas.'],
    [1, 1, '1 publicação importada; 1 linha ignorada.'],
    [48, 2, '48 publicações importadas; 2 linhas ignoradas.'],
    [0, 1, 'Nenhuma publicação foi importada; 1 linha ignorada.'],
  ])('%i importadas e %i rejeitadas', async (imported, rejected, text) => {
    vi.spyOn(api, 'post').mockResolvedValue(result(imported, rejected));
    open();
    paste();
    expect(await screen.findByText(text)).toBeTruthy();
  });

  it.each([
    [1, 'Nenhuma publicação foi importada; 1 linha com erro.'],
    [2, 'Nenhuma publicação foi importada; 2 linhas com erro.'],
  ])('%i linhas com erro na recusa', async (count, text) => {
    vi.spyOn(api, 'post').mockRejectedValue(
      new ApiError(422, 'IMPORT_INVALID', 'Nenhuma publicação válida para importar.', {
        errors: result(0, count).errors,
      }),
    );
    open();
    paste();
    expect(await screen.findByText(text)).toBeTruthy();
  });
});
