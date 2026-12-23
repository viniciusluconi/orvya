import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api, ApiError } from '@/lib/api';
import TrashPage from './TrashPage';
import { DuplicateWarning } from '../contacts/DuplicateWarning';
import ContactDuplicatesPage from '../contacts/ContactDuplicatesPage';

const permissions = vi.hoisted(() => ({ readOnly: false, can: () => true }));
vi.mock('@/lib/auth', () => ({ usePerms: () => permissions }));

const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function Where() {
  const loc = useLocation();
  return <output data-testid="where">{loc.pathname + loc.search}</output>;
}

function renderAt(ui: React.ReactNode, path = '/app/trash') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <FeedbackProvider>
        <MemoryRouter initialEntries={[path]}>
          {ui}
          <Where />
        </MemoryRouter>
      </FeedbackProvider>
    </QueryClientProvider>,
  );
}

it('lixeira lista por tipo e restaura', async () => {
  const get = vi.spyOn(api, 'get').mockImplementation((async (_url: string, params?: { type: string }) =>
    params?.type === 'MATTER'
      ? [
          {
            id: 'm1',
            type: 'MATTER',
            title: 'Ação de cobrança',
            subtitle: '0001234-56.2026.8.26.0100',
            deletedAt: '2026-12-10T12:00:00.000Z',
            purgeAt: '2027-01-09T12:00:00.000Z',
            deletedByName: 'Ana',
          },
        ]
      : []) as typeof api.get);
  const post = vi.spyOn(api, 'post').mockResolvedValue({ wasMonitored: true } as never);
  renderAt(<TrashPage />, '/app/trash?type=MATTER');
  const list = await screen.findByRole('list', { name: 'Itens na lixeira' });
  expect(within(list).getByText('Ação de cobrança')).toBeTruthy();
  expect(list.textContent).toContain('por Ana');
  expect(list.textContent).toContain('apagado de vez em 09/01/2027');
  fireEvent.click(screen.getByRole('button', { name: 'Restaurar Ação de cobrança' }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/trash/MATTER/m1/restore'));
  expect(await screen.findByText(/Vincule de novo ao tribunal/)).toBeTruthy();
  // O tipo de registro fica numa lista suspensa (antes, abas).
  fireEvent.click(screen.getByRole('button', { name: 'Tipo de registro: Processos' }));
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Contatos' }));
  await waitFor(() =>
    expect(get).toHaveBeenCalledWith('/trash', { type: 'CONTACT', limit: 30 }, expect.anything()),
  );
  expect(await screen.findByText('Nada na lixeira.')).toBeTruthy();
});

it('lixeira pagina e mostra o total', async () => {
  const get = vi.spyOn(api, 'get').mockImplementation((async (
    _url: string,
    params?: { cursor?: string },
  ) => ({
    items: [
      {
        id: params?.cursor ? 'm31' : 'm1',
        type: 'MATTER',
        title: params?.cursor ? 'Processo antigo' : 'Processo recente',
        subtitle: null,
        deletedAt: '2026-12-10T12:00:00.000Z',
        purgeAt: '2027-01-09T12:00:00.000Z',
        deletedByName: null,
      },
    ],
    nextCursor: params?.cursor ? null : 'x',
    total: 526,
  })) as typeof api.get);
  renderAt(<TrashPage />, '/app/trash?type=MATTER');
  expect(await screen.findByText('Processo recente')).toBeTruthy();
  expect(document.body.textContent).toContain('526');
  fireEvent.click(screen.getByRole('button', { name: 'Próxima página' }));
  expect(await screen.findByText('Processo antigo')).toBeTruthy();
  expect(get).toHaveBeenLastCalledWith(
    '/trash',
    { type: 'MATTER', limit: 30, cursor: expect.any(String) },
    expect.anything(),
  );
});

it('documento excluído aparece na lixeira e volta para a lista de documentos', async () => {
  vi.spyOn(api, 'get').mockResolvedValue([
    {
      id: 'd1',
      type: 'DOCUMENT',
      title: 'Procuração',
      subtitle: 'procuracao.pdf',
      deletedAt: '2026-12-10T12:00:00.000Z',
      purgeAt: '2027-01-09T12:00:00.000Z',
      deletedByName: 'Ana',
    },
  ] as never);
  const post = vi.spyOn(api, 'post').mockResolvedValue({} as never);
  renderAt(<TrashPage />, '/app/trash?type=DOCUMENT');
  expect(await screen.findByRole('button', { name: 'Tipo de registro: Documentos' })).toBeTruthy();
  fireEvent.click(await screen.findByRole('button', { name: 'Restaurar Procuração' }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/trash/DOCUMENT/d1/restore'));
});

it('documento excluído antes da lixeira não promete a data em que será apagado', async () => {
  vi.spyOn(api, 'get').mockResolvedValue([
    {
      id: 'd1',
      type: 'DOCUMENT',
      title: 'Procuração',
      subtitle: null,
      deletedAt: '2026-12-10T12:00:00.000Z',
      purgeAt: null,
      deletedByName: null,
    },
  ] as never);
  renderAt(<TrashPage />, '/app/trash?type=DOCUMENT');
  const list = await screen.findByRole('list', { name: 'Itens na lixeira' });
  expect(list.textContent).toContain('Excluído em');
  expect(list.textContent).not.toContain('apagado de vez');
});

it('com a API ainda sem a lixeira de documentos, explica em vez de mostrar erro', async () => {
  vi.spyOn(api, 'get').mockRejectedValue(new ApiError(422, 'VALIDATION_ERROR', 'Verifique os campos.'));
  renderAt(<TrashPage />, '/app/trash?type=DOCUMENT');
  expect(await screen.findByText('A lixeira de documentos ainda não está disponível')).toBeTruthy();
  expect(screen.queryByText('Verifique os campos.')).toBeNull();
});

it('aviso de contato repetido com o link para o existente', async () => {
  const get = vi
    .spyOn(api, 'get')
    .mockResolvedValue([{ id: 'c9', name: 'Ana Souza', matches: ['document', 'email'] }] as never);
  renderAt(<DuplicateWarning document="52998224725" email="ana@exemplo.com.br" excludeId="c1" />);
  expect(await screen.findByText('Pode ser um contato repetido', {}, { timeout: 2000 })).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Ana Souza' }).getAttribute('href')).toBe('/app/contacts/c9/data');
  expect(screen.getByText(/já tem o mesmo CPF\/CNPJ e o mesmo e-mail/)).toBeTruthy();
  expect(get).toHaveBeenCalledWith(
    '/contacts/duplicates',
    { document: '52998224725', email: 'ana@exemplo.com.br', excludeId: 'c1' },
    expect.anything(),
  );
});

it('possíveis duplicados abre a mesclagem com o par', async () => {
  const card = (id: string, name: string) => ({
    id,
    name,
    kind: 'PERSON',
    isClient: true,
    document: '52998224725',
    email: null,
    phone: null,
    createdAt: '2026-12-01T12:00:00.000Z',
  });
  vi.spyOn(api, 'get').mockResolvedValue({
    items: [{ a: card('a', 'José da Silva'), b: card('b', 'Jose da Silva'), matches: ['document', 'name'] }],
    total: 1232,
  } as never);
  renderAt(<ContactDuplicatesPage />, '/app/contacts/duplicates');
  expect(await screen.findByText('Mesmo CPF/CNPJ')).toBeTruthy();
  expect(screen.getByText('Mesmo nome')).toBeTruthy();
  expect(document.body.textContent).toContain('de 1.232. Mescle estes para ver os próximos.');
  fireEvent.click(screen.getByRole('button', { name: 'Mesclar' }));
  await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/app/contacts/merge?ids=a,b'));
});
