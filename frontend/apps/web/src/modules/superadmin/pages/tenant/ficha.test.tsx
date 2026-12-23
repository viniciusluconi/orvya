import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import type { TenantDetail } from '../../components/TenantActionModal';
import OfficeDetailPage from '../accounts/OfficeDetailPage';

vi.mock('@/lib/auth', () => ({
  useMe: () => ({
    user: {
      id: 'operator',
      platformRole: 'SUPER_ADMIN',
      platformAreas: ['CLIENTS', 'BILLING', 'PLATFORM'],
      isPrimarySuperAdmin: false,
    },
    memberships: [],
  }),
}));
const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
});

const office = (id: string, over: Partial<TenantDetail> = {}) =>
  ({
    id,
    name: `Escritório ${id}`,
    slug: id.toLowerCase(),
    document: null,
    oabNumber: null,
    ccm: null,
    email: null,
    phone: null,
    website: null,
    address: null,
    timezone: 'America/Sao_Paulo',
    status: 'ACTIVE',
    trialEndsAt: null,
    suspendedAt: null,
    suspendedReason: null,
    internalNotes: null,
    customLimits: null,
    deletedAt: null,
    createdAt: '2026-11-01T00:00:00Z',
    owner: null,
    subscription: null,
    planLimits: null,
    limits: {},
    usage: {},
    limitSources: {},
    recentAudit: [],
    activeMembers: 1,
    recentExport: null,
    ...over,
  }) as unknown as TenantDetail;

/** Abre a ficha com os escritórios dados; `saved` troca o que a API devolve na próxima leitura. */
function open(...offices: TenantDetail[]) {
  const stored = new Map(offices.map((t) => [t.id, t]));
  const get = vi.spyOn(api, 'get').mockImplementation(async (path: string) => {
    const id = /^\/superadmin\/tenants\/([^/]+)$/.exec(path)?.[1];
    return (id ? stored.get(id) : { attribution: null, howHeard: null, data: [], total: 0 }) as never;
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  clients.push(client);
  function Shortcuts() {
    const navigate = useNavigate();
    return (
      <>
        <button onClick={() => navigate('/o/B')}>ir ao B</button>
        <button onClick={() => navigate(-1)}>voltar</button>
      </>
    );
  }
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[`/o/${offices[0].id}`]}>
        <FeedbackProvider>
          <Shortcuts />
          <Routes>
            <Route path="/o/:id" element={<OfficeDetailPage />} />
          </Routes>
        </FeedbackProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return {
    get,
    client,
    store: (t: TenantDetail) => stored.set(t.id, t),
    reload: (id: string) => client.refetchQueries({ queryKey: ['sa', 'tenant', id], exact: true }),
  };
}

const notes = async () =>
  (await screen.findByRole('textbox', { name: 'Observações internas' })) as HTMLTextAreaElement;
const saveNotes = () => screen.getByRole('button', { name: 'Salvar' }) as HTMLButtonElement;

it('as observações de um escritório não aparecem na ficha de outro', async () => {
  open(office('A', { internalNotes: 'Nota do A' }), office('B', { internalNotes: 'Nota do B' }));
  expect((await notes()).value).toBe('Nota do A');
  fireEvent.click(screen.getByText('ir ao B'));
  await screen.findByRole('heading', { level: 1, name: 'Escritório B' });
  expect((await notes()).value).toBe('Nota do B');
  fireEvent.click(screen.getByText('voltar'));
  await screen.findByRole('heading', { level: 1, name: 'Escritório A' });
  expect((await notes()).value).toBe('Nota do A');
  expect(saveNotes().disabled).toBe(true);
});

it('a observação gravada por outra pessoa entra no campo, e Salvar não a apaga', async () => {
  const { store, reload } = open(office('A', { internalNotes: 'Antiga' }));
  await notes();
  store(office('A', { internalNotes: 'Gravada por outra pessoa' }));
  await reload('A');
  await waitFor(async () => expect((await notes()).value).toBe('Gravada por outra pessoa'));
  expect(saveNotes().disabled).toBe(true);
  fireEvent.change(await notes(), { target: { value: 'Meu texto' } });
  expect(saveNotes().disabled).toBe(false);
  store(office('A', { internalNotes: 'Outra mudança' }));
  await reload('A');
  await screen.findByText(/Os dados salvos foram atualizados durante sua edição/);
  expect((await notes()).value).toBe('Meu texto');
});

it('salvar as observações manda só elas e volta a ficar sem mudança', async () => {
  const { store } = open(office('A', { internalNotes: 'Antiga' }));
  const patch = vi.spyOn(api, 'patch').mockImplementation(async () => {
    const saved = office('A', { internalNotes: 'Nova' });
    store(saved);
    return saved as never;
  });
  fireEvent.change(await notes(), { target: { value: 'Nova ' } });
  fireEvent.click(saveNotes());
  await waitFor(() => expect(patch).toHaveBeenCalledWith('/superadmin/tenants/A', { internalNotes: 'Nova ' }));
  await waitFor(async () => expect((await notes()).value).toBe('Nova'));
  expect(saveNotes().disabled).toBe(true);
  expect(screen.queryByText(/Os dados salvos foram atualizados durante sua edição/)).toBeNull();
  fireEvent.change(await notes(), { target: { value: 'Mais uma' } });
  expect(saveNotes().disabled).toBe(false);
});

it('mostra o CEP que o escritório cadastrou e o devolve ao salvar o cadastro', async () => {
  const address = { zipCode: '01310-100', street: 'Avenida Paulista', city: 'São Paulo', state: 'SP' };
  open(office('A', { address }));
  const patch = vi.spyOn(api, 'patch').mockResolvedValue({} as never);
  await screen.findByText(/01310-100/);
  fireEvent.click(screen.getByRole('button', { name: 'Editar' }));
  const drawer = await screen.findByRole('dialog', { name: 'Editar escritório' });
  expect((within(drawer).getByLabelText('CEP') as HTMLInputElement).value).toBe('01310-100');
  fireEvent.click(within(drawer).getByRole('button', { name: 'Salvar alterações' }));
  await waitFor(() => expect(patch).toHaveBeenCalled());
  expect(patch.mock.calls[0][1]).toMatchObject({ address });
  // As observações ficam em outro cartão: esta gaveta não as manda.
  expect(patch.mock.calls[0][1]).not.toHaveProperty('internalNotes');
});

it('lê também o CEP gravado com o nome antigo e o manda no campo certo', async () => {
  open(office('A', { address: { postalCode: '80010-000', city: 'Curitiba' } }));
  const patch = vi.spyOn(api, 'patch').mockResolvedValue({} as never);
  await screen.findByText(/80010-000/);
  fireEvent.click(screen.getByRole('button', { name: 'Editar' }));
  const drawer = await screen.findByRole('dialog', { name: 'Editar escritório' });
  fireEvent.click(within(drawer).getByRole('button', { name: 'Salvar alterações' }));
  await waitFor(() => expect(patch).toHaveBeenCalled());
  expect((patch.mock.calls[0][1] as { address: unknown }).address).toEqual({
    zipCode: '80010-000',
    city: 'Curitiba',
  });
});
