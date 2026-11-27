import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api, ApiError } from '@/lib/api';
import { AuthCtx } from '@/lib/authContext';
import PublicationDetailPage from './PublicationDetailPage';
import type { PublicationDetail, PublicationNeighbors } from './types';

vi.mock('@/lib/auth', async (original) => ({
  ...(await original<typeof import('@/lib/auth')>()),
  usePerms: () => ({ can: () => true, canCreateActivity: () => true, feature: () => true, readOnly: false }),
}));
// O formulário de atividades tem os próprios testes; aqui importa o que a página entrega a ele e o que faz ao salvar.
vi.mock('./AssignModal', () => ({
  AssignModal: ({ title, publication, onDone }: { title: string; publication: PublicationDetail; onDone: () => void }) => (
    <div role="dialog" aria-label={title}>
      <p>Formulário de {publication.id}</p>
      <button onClick={onDone}>Salvar e concluir</button>
    </div>
  ),
}));

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const MATTER = { id: 'm1', recordNumber: '12', label: 'Maria Souza x Banco Fictício', sublabel: '1000123-45.2026.8.26.0100' };
const publication = (extra: Partial<PublicationDetail> = {}): PublicationDetail => ({
  id: 'p1', searchId: 's1', source: 'DJEN', publishedAt: '2026-11-20T03:00:00.000Z', journal: 'DJE-SP',
  content: 'Intimação: manifeste-se a parte autora no prazo de 15 (quinze) dias úteis. Audiência designada para 10/12/2026 às 14h30.',
  cnjNumber: '10001234520268260100', cnjFormatted: '1000123-45.2026.8.26.0100', status: 'RECEIVED', matterId: null, matter: null,
  matterSuggestion: MATTER, treatedByName: null, treatedAt: null, activitiesCount: 0, createdAt: '2026-11-20T10:00:00.000Z',
  search: { id: 's1', name: 'Ana Ribeiro Prado', oabNumber: '123456', oabUf: 'SP' }, activities: [], ...extra,
});
const DEADLINE = { type: 'DEADLINE' as const, title: 'Prazo para manifestação', dueDate: '2026-12-11', reason: 'Publicação menciona "prazo de 15 dias", contados em dias úteis.' };

function setup({ detail = publication(), neighbors = { previousId: null, nextId: 'p2', position: 1, total: 3 }, suggestions = [DEADLINE], url = '/app/publications/p1?status=RECEIVED', ai = false, state }: { detail?: PublicationDetail | Error; neighbors?: PublicationNeighbors; suggestions?: typeof DEADLINE[]; url?: string; ai?: boolean; state?: unknown } = {}) {
  const get = vi.spyOn(api, 'get').mockImplementation((async (path: string) => {
    if (path === '/publications/p1') { if (detail instanceof Error) throw detail; return detail; }
    if (path === '/publications/p2') return publication({ id: 'p2', content: 'Segunda publicação.', matterSuggestion: null, cnjNumber: null, cnjFormatted: null });
    if (path.endsWith('/neighbors')) return path.includes('p2') ? { previousId: 'p1', nextId: null, position: 2, total: 3 } : neighbors;
    if (path.endsWith('/suggestions')) return { suggestions };
    if (path === '/ai-analyses/latest') return { analysis: null };
    throw new Error(`GET inesperado: ${path}`);
  }) as typeof api.get);
  const post = vi.spyOn(api, 'post');
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(
    [
      { path: '/app/publications/:id', element: <PublicationDetailPage /> },
      { path: '/app/publications', element: <h1>Lista de publicações</h1> },
    ],
    { initialEntries: [{ pathname: url.split('?')[0], search: url.includes('?') ? `?${url.split('?')[1]}` : '', state }] },
  );
  render(
    <AuthCtx.Provider value={ai ? ({ features: { aiAnalysis: true } } as never) : null}>
      <QueryClientProvider client={client}><FeedbackProvider><RouterProvider router={router} /></FeedbackProvider></QueryClientProvider>
    </AuthCtx.Provider>,
  );
  return { get, post, router };
}

it('mostra o texto completo com prazos e datas em destaque e a pesquisa, e vincula ao processo sem concluir', async () => {
  const { post, get } = setup();
  expect(await screen.findByRole('heading', { level: 1, name: 'Publicação de 20/11/2026' })).toBeTruthy();
  // Recebida é a situação de chegada: sem selo, como na lista.
  expect(screen.queryByText('Recebida')).toBeNull();
  expect(document.querySelector('[data-mark="deadline"]')?.textContent).toBe('prazo de 15 (quinze) dias úteis');
  expect(document.querySelector('[data-mark="date"]')?.textContent).toBe('10/12/2026 às 14h30');
  expect(screen.getByText('Ana Ribeiro Prado · OAB/SP 123456')).toBeTruthy();
  // A próxima da lista (para o aviso depois do tratamento) segue a aba de onde a página foi aberta.
  await waitFor(() => expect(get).toHaveBeenCalledWith('/publications/p1/neighbors', { status: 'RECEIVED', q: '', period: 'all' }, expect.anything()));
  // Sugestão de prazo das regras, com a revisão no formulário de sempre.
  expect(await screen.findByText('Prazo para manifestação')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Revisar e criar a atividade' })).toBeTruthy();

  // Os destaques podem ser desligados sem mudar o texto.
  fireEvent.click(screen.getByRole('switch', { name: 'Destacar prazos e datas' }));
  expect(document.querySelector('[data-mark]')).toBeNull();
  expect(document.querySelector('[data-slot="publication-text"]')?.textContent).toContain('no prazo de 15 (quinze) dias úteis.');

  post.mockResolvedValueOnce(publication({ matterId: 'm1', matter: MATTER, matterSuggestion: null }));
  fireEvent.click(screen.getByRole('button', { name: 'Vincular a este processo' }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/publications/p1/link', { matterId: 'm1' }));
  expect(await screen.findByText('Ao concluir, a publicação entra nos andamentos deste processo.')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Trocar' })).toBeTruthy();
  // Vincular não conclui: os botões de tratamento continuam, e o título mostra o processo vinculado.
  expect(screen.getByRole('button', { name: 'Concluir' })).toBeTruthy();
  expect(screen.getAllByRole('link', { name: 'Ficha 12 - 1000123-45.2026.8.26.0100 - Maria Souza x Banco Fictício' }).length).toBeGreaterThan(0);
});

it('ao concluir com prazo indicado e nenhuma atividade, pede confirmação; depois oferece a próxima da lista', async () => {
  const { post, get, router } = setup();
  await screen.findByText('Prazo para manifestação');
  fireEvent.click(screen.getByRole('button', { name: 'Concluir' }));
  // O diálogo de confirmação do design system tem o papel "dialog".
  const dialog = await screen.findByRole('dialog', { name: 'Concluir sem criar atividades?' });
  expect(within(dialog).getByText(/um prazo \(vence em 11\/12\/2026\)/)).toBeTruthy();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Voltar' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(post).not.toHaveBeenCalled();

  post.mockResolvedValue({});
  fireEvent.click(screen.getByRole('button', { name: 'Concluir' }));
  fireEvent.click(within(await screen.findByRole('dialog', { name: 'Concluir sem criar atividades?' })).getByRole('button', { name: 'Concluir sem atividades' }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/publications/p1/complete'));
  expect(await screen.findByText('Publicação concluída.')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Ir para a próxima' }));
  await waitFor(() => expect(router.state.location.pathname).toBe('/app/publications/p2'));
  expect(router.state.location.search).toBe('?status=RECEIVED');
  expect(await screen.findByText('Segunda publicação.')).toBeTruthy();
  expect(get).toHaveBeenCalledWith('/publications/p2/neighbors', { status: 'RECEIVED', q: '', period: 'all' }, expect.anything());
});

it('revisar e criar atividades abre o formulário de sempre e, ao salvar, mostra a publicação como concluída', async () => {
  setup({ suggestions: [] });
  // Habilitado quando as sugestões do texto terminam de carregar (aqui, nenhuma).
  const create = await screen.findByRole('button', { name: 'Criar atividades' });
  await waitFor(() => expect((create as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(create);
  const form = await screen.findByRole('dialog', { name: 'Criar atividades e concluir' });
  expect(within(form).getByText('Formulário de p1')).toBeTruthy();
  fireEvent.click(within(form).getByRole('button', { name: 'Salvar e concluir' }));
  expect(await screen.findByText('Publicação concluída.')).toBeTruthy();
});

it('excluir do aplicativo ("não é do escritório") abre a próxima da lista', async () => {
  const { post, get, router } = setup();
  await waitFor(() => expect(get).toHaveBeenCalledWith('/publications/p1/neighbors', expect.anything(), expect.anything()));
  post.mockResolvedValue({ id: 'p1', excluded: true });
  fireEvent.click(await screen.findByRole('button', { name: 'Não é do escritório' }));
  fireEvent.click(within(await screen.findByRole('dialog', { name: 'Esta publicação não é do escritório?' })).getByRole('button', { name: 'Excluir do aplicativo' }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/publications/p1/exclude'));
  await waitFor(() => expect(router.state.location.pathname).toBe('/app/publications/p2'));
});

it('concluída: mostra quem tratou, as atividades criadas e o processo, sem ações de tratamento', async () => {
  setup({
    detail: publication({
      status: 'ASSIGNED', matterId: 'm1', matter: MATTER, matterSuggestion: null, treatedByName: 'Ana Ribeiro', treatedAt: '2026-11-21T13:00:00.000Z', activitiesCount: 2,
      activities: [{ id: 'a1', type: 'DEADLINE', title: 'Prazo para manifestação', status: 'OPEN', dueDate: '2026-12-11', startAt: null, allDay: false, responsibleName: 'Ana Ribeiro' }],
    }),
    url: '/app/publications/p1',
  });
  expect((await screen.findAllByText('Concluída')).length).toBeGreaterThan(0);
  expect(screen.getByText(/^Ana Ribeiro em 21\/11\/2026,? 10:00$/)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Prazo: Prazo para manifestação' })).toBeTruthy();
  expect(screen.getByText('Mais 1 atividade que você não tem acesso para ver.')).toBeTruthy();
  expect(screen.getByText('A publicação está nos andamentos do processo.', { exact: false })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Concluir' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Trocar' })).toBeNull();
  expect(screen.getByRole('link', { name: 'Ver no processo' }).getAttribute('href')).toBe('/app/matters/m1?tab=events');
});

it('sem processo com o número: busca o processo ou leva ao cadastro já com o número, voltando para a publicação', async () => {
  setup({ detail: publication({ matterSuggestion: null }) });
  expect(await screen.findByText('Vincule a publicação ao processo dela', { exact: false })).toBeTruthy();
  expect((screen.getByRole('button', { name: 'Vincular' }) as HTMLButtonElement).disabled).toBe(true);
  const register = new URL(screen.getByRole('link', { name: 'Cadastrar processo' }).getAttribute('href')!, 'http://x');
  expect(register.pathname).toBe('/app/matters/new');
  expect(register.searchParams.get('cnj')).toBe('10001234520268260100');
  expect(register.searchParams.get('returnTo')).toBe('/app/publications/p1?status=RECEIVED');
});

it('publicação excluída ou de outro escritório: avisa e volta para a lista', async () => {
  const { router } = setup({ detail: new ApiError(404, 'NOT_FOUND', 'Publicação não encontrada.') });
  expect(await screen.findByText('Publicação não encontrada')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Voltar para publicações' }));
  await waitFor(() => expect(router.state.location.pathname).toBe('/app/publications'));
});

it('a análise com IA só é pedida ao chegar pelo "Analisar com IA" da lista, e só para aquela publicação', async () => {
  const queued = { id: 'a1', kind: 'PUBLICATION', status: 'QUEUED', result: null, errorMessage: null, model: 'm', modelLabel: 'IA', stale: false, feedback: null, requestedByName: null, createdAt: '2026-11-27T12:00:00.000Z', finishedAt: null };
  const { post, get } = setup({ ai: true, suggestions: [], state: { fromList: true, runAi: 'p1' } });
  post.mockImplementation((async (path: string) => (path === '/ai-analyses' ? queued : {})) as typeof api.post);
  await waitFor(() => expect(post).toHaveBeenCalledWith('/ai-analyses', { kind: 'PUBLICATION', id: 'p1', refresh: false }));
  expect(await screen.findByText('Analisando a publicação com IA', { exact: false })).toBeTruthy();

  // A próxima herda o estado da navegação, mas o pedido era só da publicação aberta pela lista.
  fireEvent.click(await screen.findByRole('button', { name: 'Criar atividades' }));
  fireEvent.click(within(await screen.findByRole('dialog', { name: 'Criar atividades e concluir' })).getByRole('button', { name: 'Salvar e concluir' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Ir para a próxima' }));
  await waitFor(() => expect(get).toHaveBeenCalledWith('/ai-analyses/latest', { kind: 'PUBLICATION', id: 'p2' }, expect.anything()));
  expect(await screen.findByRole('button', { name: 'Analisar com IA' })).toBeTruthy();
  expect(post.mock.calls.filter(([path]) => path === '/ai-analyses')).toHaveLength(1);
});

it('aberta sem o pedido da lista, a página não gasta créditos: a análise espera o botão', async () => {
  const { post } = setup({ ai: true, suggestions: [] });
  const analyze = await screen.findByRole('button', { name: 'Analisar com IA' });
  expect(post).not.toHaveBeenCalled();
  post.mockResolvedValue({ id: 'a1', kind: 'PUBLICATION', status: 'QUEUED', result: null, stale: false, feedback: null, createdAt: '2026-11-27T12:00:00.000Z', finishedAt: null });
  fireEvent.click(analyze);
  await waitFor(() => expect(post).toHaveBeenCalledWith('/ai-analyses', { kind: 'PUBLICATION', id: 'p1', refresh: false }));
});
