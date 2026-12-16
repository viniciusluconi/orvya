import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api, ApiError } from '@/lib/api';
import { ImportModal } from './ImportModal';
import { MatterImportModal } from '../matters/MatterImportModal';

const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
});

function renderModal(ui: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <FeedbackProvider>{ui}</FeedbackProvider>
    </QueryClientProvider>,
  );
}

async function pick(name: string, content = 'Nome;Doc\nMaria;123\n') {
  const input = (await screen.findByRole('dialog')).querySelector<HTMLInputElement>(
    'input[data-slot="file-drop-input"]',
  )!;
  fireEvent.change(input, { target: { files: [new File([content], name)] } });
}

it('mostra o motivo quando a planilha inteira é recusada', async () => {
  const message = 'A planilha está vazia.';
  const upload = vi.spyOn(api, 'upload').mockRejectedValue(
    new ApiError(422, 'VALIDATION_ERROR', 'Revise os campos indicados', {
      fieldErrors: [{ path: 'file', message }],
    }),
  );
  renderModal(<ImportModal onClose={vi.fn()} />);
  await pick('contatos.csv');
  fireEvent.click(await screen.findByRole('button', { name: 'Continuar' }));
  await waitFor(() => expect(upload).toHaveBeenCalledWith('/contacts/import/preview', expect.any(FormData)));
  expect(await screen.findByText(message)).toBeTruthy();
  expect(screen.queryByText('Revise os campos indicados')).toBeNull();
});

it('mapeia as colunas com prévia e envia o mapeamento escolhido', async () => {
  const upload = vi.spyOn(api, 'upload').mockImplementation((async (path: string, form: FormData) =>
    path.endsWith('/preview')
      ? {
          header: ['Nome Completo', 'Documento', 'Celular'],
          rows: [['Ana Souza', '529.982.247-25', '(11) 98765-4321']],
          total: 2,
          mapping: { name: 0, document: 1 },
        }
      : {
          created: 1,
          rejectedCsv: 'Nome Completo;Documento;Celular\n;111;\n',
          errors: [{ line: 3, message: 'Nome obrigatório' }],
          mapping: form.get('mapping'),
        }) as typeof api.upload);
  renderModal(<ImportModal onClose={vi.fn()} />);
  await pick('clientes.xlsx');
  fireEvent.click(await screen.findByRole('button', { name: 'Continuar' }));
  // Sugestão vinda do cabeçalho; o telefone a pessoa escolhe.
  expect(((await screen.findByLabelText(/^Nome/)) as HTMLSelectElement).value).toBe('0');
  fireEvent.change(screen.getByLabelText('Telefone'), { target: { value: '2' } });
  const table = screen.getByRole('table', { name: 'Prévia da importação' });
  expect(within(table).getByText('(11) 98765-4321')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Importar 2 linhas' }));
  await waitFor(() => expect(upload).toHaveBeenLastCalledWith('/contacts/import', expect.any(FormData)));
  const form = upload.mock.calls.at(-1)![1] as FormData;
  expect(JSON.parse(String(form.get('mapping')))).toEqual({ name: 0, document: 1, phone: 2 });
  expect(await screen.findByText('Linha 3: Nome obrigatório')).toBeTruthy();
  expect((screen.getByLabelText(/Corrigir linhas rejeitadas/) as HTMLTextAreaElement).value).toContain(
    ';111;',
  );
});

it('sem a coluna do número CNJ, não deixa importar processos', async () => {
  vi.spyOn(api, 'upload').mockResolvedValue({
    header: ['Cliente'],
    rows: [['Maria']],
    total: 1,
    mapping: { client: 0 },
  } as never);
  renderModal(<MatterImportModal onClose={vi.fn()} />);
  await pick('processos.csv', 'Cliente\nMaria\n');
  fireEvent.click(await screen.findByRole('button', { name: 'Continuar' }));
  expect(
    ((await screen.findByRole('button', { name: 'Importar 1 linha' })) as HTMLButtonElement).disabled,
  ).toBe(true);
});

it('na reimportação das rejeitadas, soma os vinculados ao tribunal e mantém os avisos anteriores', async () => {
  let round = 0;
  vi.spyOn(api, 'upload').mockImplementation((async (path: string) => {
    if (path.endsWith('/preview')) return { header: ['CNJ'], rows: [['x']], total: 2, mapping: { cnj: 0 } };
    round++;
    return round === 1
      ? {
          created: 1,
          monitored: 1,
          rejectedCsv: 'CNJ\n123\n',
          errors: [{ line: 3, message: 'Número inválido' }],
          warnings: [{ line: 2, message: 'Salvo sem vínculo com o tribunal' }],
        }
      : { created: 1, monitored: 1, rejectedCsv: '', errors: [], warnings: [] };
  }) as typeof api.upload);
  renderModal(<MatterImportModal onClose={vi.fn()} />);
  await pick('processos.csv', 'CNJ\nx\n');
  fireEvent.click(await screen.findByRole('button', { name: 'Continuar' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Importar 2 linhas' }));
  expect(await screen.findByText(/1 vinculado ao tribunal/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Reimportar' }));
  expect(await screen.findByText(/2 vinculados ao tribunal/)).toBeTruthy();
  expect(screen.getByText(/Salvo sem vínculo com o tribunal/)).toBeTruthy();
});

it('importa o mesmo arquivo da prévia, mesmo se outro for escolhido enquanto ela carrega', async () => {
  let release: (v: unknown) => void = () => {};
  const upload = vi.spyOn(api, 'upload').mockImplementation(((path: string) =>
    path.endsWith('/preview')
      ? new Promise<unknown>((resolve) => {
          release = () => resolve({ header: ['Nome'], rows: [['Ana']], total: 1, mapping: { name: 0 } });
        })
      : Promise.resolve({ created: 1, rejectedCsv: '', errors: [] })) as unknown as typeof api.upload);
  renderModal(<ImportModal onClose={vi.fn()} />);
  await pick('a.csv', 'Nome\nAna\n');
  fireEvent.click(await screen.findByRole('button', { name: 'Continuar' }));
  await pick('b.csv', 'Documento;Nome\n1;Bia\n');
  release(null);
  fireEvent.click(await screen.findByRole('button', { name: 'Importar 1 linha' }));
  await waitFor(() => expect(upload).toHaveBeenLastCalledWith('/contacts/import', expect.any(FormData)));
  const form = upload.mock.calls.at(-1)![1] as FormData;
  expect((form.get('file') as File).name).toBe('a.csv');
});

it('avisa os possíveis repetidos depois de importar', async () => {
  vi.spyOn(api, 'upload').mockImplementation((async (path: string) =>
    path.endsWith('/preview')
      ? { header: ['nome', 'email'], rows: [['Ana', 'ana@x.test']], total: 1, mapping: { name: 0, email: 1 } }
      : {
          created: 1,
          rejectedCsv: '',
          errors: [],
          duplicates: [{ line: 2, contactId: 'c9', name: 'Ana Lima', matches: ['email'] }],
        }) as typeof api.upload);
  renderModal(
    <MemoryRouter>
      <ImportModal onClose={vi.fn()} />
    </MemoryRouter>,
  );
  await pick('contatos.csv');
  fireEvent.click(await screen.findByRole('button', { name: 'Continuar' }));
  fireEvent.click(await screen.findByRole('button', { name: /^Importar/ }));
  expect(await screen.findByText('Possíveis repetidos')).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Ana Lima' }).getAttribute('href')).toBe('/app/contacts/c9/data');
});
