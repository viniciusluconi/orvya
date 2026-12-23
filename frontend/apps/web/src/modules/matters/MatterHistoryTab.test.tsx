import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import {
  createMemoryRouter,
  MemoryRouter,
  Outlet,
  RouterProvider,
  ScrollRestoration,
  useLocation,
} from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { api, ApiError } from '@/lib/api';
import { MatterEvents } from './MatterHistoryTab';
import type { MatterDetail } from './types';

const features = vi.hoisted(() => ({ lawsuitSearch: true }));
vi.mock('@/lib/auth', () => ({
  usePerms: () => ({
    readOnly: false,
    canCreateActivity: () => false,
    can: () => true,
    feature: () => features.lawsuitSearch,
  }),
}));
vi.mock('@/app/quickAdd', () => ({ useQuickAdd: () => vi.fn() }));

const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
  features.lawsuitSearch = true;
});

const row = (id: string) => ({
  id,
  matterId: 'matter',
  instanceId: null,
  source: 'AUTOMATIC',
  contentHtml: `<p>Andamento ${id}</p>`,
  occurredAt: '2026-11-06T18:40:00.000Z',
  responsibleName: null,
  createdByName: null,
  permissions: { canEdit: false, canDelete: false },
});
const page = (ids: string[], total = ids.length) => ({ items: ids.map(row), nextCursor: null, total });

function Url() {
  return <output data-testid="url">{useLocation().search}</output>;
}
function open(search: string, matter: Record<string, unknown> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <FeedbackProvider>
        <MemoryRouter initialEntries={[`/app/matters/matter${search}`]}>
          <MatterEvents
            matter={{ id: 'matter', instances: [], ...matter } as unknown as MatterDetail}
            onChanged={() => {}}
          />
          <Url />
        </MemoryRouter>
      </FeedbackProvider>
    </QueryClientProvider>,
  );
}
const rowOf = (text: string) => screen.getByText(text).closest('tr')!;
const focused = (text: string) => rowOf(text).hasAttribute('data-focused');

it('abre a lista completa na página do andamento da notificação, rola até ele e realça por cerca de 2 segundos', async () => {
  const scroll = vi.spyOn(Element.prototype, 'scrollIntoView');
  const get = vi.spyOn(api, 'get').mockImplementation(async (url, params) => {
    if (url.endsWith('/position')) return { position: 31 } as never;
    return page((params as { cursor?: string }).cursor ? ['alvo', 'vizinho'] : ['primeiro'], 32) as never;
  });
  open('?tab=events&movementId=alvo');

  await waitFor(() => expect(focused('Andamento alvo')).toBe(true));
  expect(focused('Andamento vizinho')).toBe(false);
  expect(scroll.mock.contexts).toEqual([rowOf('Andamento alvo')]);
  expect(scroll.mock.calls[0][0]).toMatchObject({ block: 'nearest' });
  expect(screen.queryByText('Andamento indicado pela notificação.')).toBeNull();
  screen.getByText('32 andamentos');
  expect(get).toHaveBeenCalledWith(
    '/matters/matter/movements/alvo/position',
    expect.anything(),
    expect.anything(),
  );
  for (const [url, params] of get.mock.calls)
    if (url.endsWith('/movements')) expect(params).not.toHaveProperty('movementId');
  await waitFor(() => expect(screen.getByTestId('url').textContent).toBe('?tab=events&matters.page=2'));

  await waitFor(() => expect(focused('Andamento alvo')).toBe(false), { timeout: 2500 });
  screen.getByText('Andamento vizinho');
});

it('fica na primeira página quando o andamento já está nela', async () => {
  const get = vi
    .spyOn(api, 'get')
    .mockImplementation(
      async (url) => (url.endsWith('/position') ? { position: 1 } : page(['outro', 'alvo'])) as never,
    );
  open('?tab=events&movementId=alvo');
  await waitFor(() => expect(focused('Andamento alvo')).toBe(true));
  screen.getByText('Andamento outro');
  expect(get.mock.calls.filter(([url]) => url.endsWith('/movements'))).toHaveLength(1);
});

it('avisa e mostra a lista quando o andamento da notificação não existe mais', async () => {
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url.endsWith('/position')) throw new ApiError(404, 'NOT_FOUND', 'Andamento não encontrado.');
    return page(['outro']) as never;
  });
  open('?tab=events&movementId=excluido');
  await screen.findByText('Andamento não encontrado.');
  await waitFor(() => expect(screen.getByTestId('url').textContent).toBe('?tab=events'));
  expect(focused('Andamento outro')).toBe(false);
});

it('não realça nada quando o andamento saiu da página entre a localização e a lista', async () => {
  vi.spyOn(api, 'get').mockImplementation(
    async (url) => (url.endsWith('/position') ? { position: 0 } : page(['novo'])) as never,
  );
  open('?tab=events&movementId=alvo');
  await waitFor(() => expect(screen.getByTestId('url').textContent).toBe('?tab=events'));
  expect(focused('Andamento novo')).toBe(false);
});

it('limpar o parâmetro da notificação não devolve a tela ao topo, o que interromperia a rolagem até o andamento', async () => {
  const toTop = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  vi.spyOn(api, 'get').mockImplementation(
    async (url) => (url.endsWith('/position') ? { position: 0 } : page(['alvo'])) as never,
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  const router = createMemoryRouter(
    [
      {
        path: '/app/matters/matter',
        element: (
          <>
            <Outlet />
            <ScrollRestoration />
          </>
        ),
        children: [
          {
            index: true,
            element: (
              <MatterEvents
                matter={{ id: 'matter', instances: [] } as unknown as MatterDetail}
                onChanged={() => {}}
              />
            ),
          },
        ],
      },
    ],
    { initialEntries: ['/app/matters/matter?tab=events&movementId=alvo'] },
  );
  render(
    <QueryClientProvider client={client}>
      <FeedbackProvider>
        <RouterProvider router={router} />
      </FeedbackProvider>
    </QueryClientProvider>,
  );
  await waitFor(() => expect(focused('Andamento alvo')).toBe(true));
  await waitFor(() => expect(router.state.location.search).toBe('?tab=events'));
  toTop.mockClear();
  await router.navigate('/app/matters/matter?tab=events&movementId=alvo', { preventScrollReset: true });
  await waitFor(() => expect(router.state.location.search).toBe('?tab=events'));
  expect(toTop).not.toHaveBeenCalled();
});

it('mostra a sugestão de audiência só no andamento dela e a oculta depois do voto negativo', async () => {
  let items = [
    {
      event: 'SCHEDULED',
      action: 'CREATE',
      title: 'Audiência de conciliação',
      movementId: 'com-sugestao',
      date: '2026-12-18',
      time: '14:30',
      previousDate: null,
      modality: 'VIRTUAL',
      activities: [],
      canApply: true,
      rule: 'SCHEDULED/AGENDADA_PARA',
      confidence: 0.9,
      feedback: null,
    },
  ];
  vi.spyOn(api, 'get').mockImplementation(
    async (url) =>
      (url.endsWith('/hearing-suggestions') ? { items } : page(['com-sugestao', 'sem-sugestao'])) as never,
  );
  vi.spyOn(api, 'post').mockImplementation(async () => {
    items = [];
    return {} as never;
  });
  open('?tab=events');

  const badge = await screen.findByRole('group', {
    name: 'Sugestão de audiência: Criar audiência · 18/12/2026 · 14:30 · Virtual',
  });
  expect(badge.closest('tr')).toBe(rowOf('Andamento com-sugestao'));
  expect(rowOf('Andamento sem-sugestao').querySelector('[role=group]')).toBeNull();

  fireEvent.click(within(badge).getByRole('button', { name: 'Sugestão incorreta' }));
  await waitFor(() =>
    expect(api.post).toHaveBeenCalledWith('/matters/matter/hearing-suggestions/com-sugestao/feedback', {
      vote: 'DOWN',
    }),
  );
  await waitFor(() => expect(screen.queryByRole('group', { name: /Sugestão de audiência/ })).toBeNull());
  screen.getByText('Andamento com-sugestao');
});

it('liga o andamento à audiência criada com link que abre a atividade na própria aba', async () => {
  vi.spyOn(api, 'get').mockImplementation(
    async (url) =>
      (url.endsWith('/hearing-suggestions')
        ? { items: [] }
        : {
            items: [
              {
                ...row('com-audiencia'),
                linkedActivities: [
                  {
                    id: 'hearing',
                    title: 'Conciliação',
                    status: 'OPEN',
                    startAt: '2026-12-18T17:30:00.000Z',
                  },
                ],
              },
              {
                ...row('cancelada'),
                linkedActivities: [{ id: 'canceled', title: 'Instrução', status: 'CANCELED', startAt: null }],
              },
              row('sem-vinculo'),
            ],
            nextCursor: null,
            total: 3,
          }) as never,
  );
  open('?tab=events');

  const link = await screen.findByRole('link', { name: /^Conciliação · / });
  expect(link.closest('tr')).toBe(rowOf('Andamento com-audiencia'));
  expect(link.getAttribute('href')).toBe('/app/matters/matter?tab=events&activity=hearing');
  screen.getByRole('link', { name: 'Instrução · Cancelada' });
  expect(rowOf('Andamento sem-vinculo').querySelector('a')).toBeNull();
});

const monitored = {
  type: 'LAWSUIT',
  status: 'ACTIVE',
  cnjNumber: '10001236420268260100',
  isMonitored: true,
  monitorStatus: null,
  permissions: { canEdit: true, canDelete: true },
};
it.each([
  ['processo monitorado', {}, true],
  ['só o recurso monitorado', { isMonitored: false, instances: [{ id: 'i', isMonitored: true }] }, true],
  ['sem monitoramento', { isMonitored: false }, false],
  ['monitoramento suspenso pela cota', { monitorStatus: 'SUSPENDED' }, false],
  ['processo encerrado', { status: 'CLOSED' }, false],
  ['quem só vê o processo', { permissions: { canEdit: false, canDelete: false } }, false],
])('"Sincronizar com o tribunal" só aparece quando o servidor aceita: %s', async (_name, over, shown) => {
  vi.spyOn(api, 'get').mockResolvedValue(page(['a']) as never);
  open('?tab=events', { ...monitored, ...over });
  await screen.findByText('Andamento a');
  expect(!!screen.queryByRole('button', { name: 'Sincronizar com o tribunal' })).toBe(shown);
});

it('sem o monitoramento liberado no escritório, não oferece sincronizar', async () => {
  features.lawsuitSearch = false;
  vi.spyOn(api, 'get').mockResolvedValue(page(['a']) as never);
  open('?tab=events', monitored);
  await screen.findByText('Andamento a');
  expect(screen.queryByRole('button', { name: 'Sincronizar com o tribunal' })).toBeNull();
});
