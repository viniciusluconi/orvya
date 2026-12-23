import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import type { PublicationSuggestion } from '@orvya/shared';
import { api, ApiError } from '@/lib/api';
import { AssignModal } from './AssignModal';
import type { Publication } from './types';

vi.mock('@/lib/auth', () => ({
  useMe: () => ({ user: { id: 'u1', name: 'Ana' } }),
  usePerms: () => ({ can: () => true, canCreateActivity: () => true, feature: () => false, readOnly: false }),
}));
vi.mock('@/lib/lookups', async (original) => ({
  ...(await original<object>()),
  useMembers: () => ({ members: [{ userId: 'u1', name: 'Ana', status: 'ACTIVE' }] }),
  suggest: () => async () => [{ id: 'm2', label: 'Justiça Pública x João', sublabel: null }],
}));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const deadline = (days: number, dueDate: string, title: string): PublicationSuggestion => ({
  type: 'DEADLINE',
  title,
  dueDate,
  reason: `Publicação menciona "prazo de ${days} dias".`,
});
const CIVIL = [
  deadline(15, '2026-11-12', 'Prazo para contestação'),
  deadline(5, '2026-10-28', 'Prazo para pagamento'),
];
const CRIMINAL = [
  deadline(15, '2026-11-05', 'Prazo para contestação'),
  deadline(5, '2026-10-26', 'Prazo para pagamento'),
];

function setup(chosen: () => Promise<{ suggestions: PublicationSuggestion[] }>) {
  vi.spyOn(api, 'get').mockImplementation((async (_path: string, query?: { matterId?: string }) =>
    query?.matterId === 'm2' ? chosen() : { suggestions: CIVIL }) as typeof api.get);
  const post = vi.spyOn(api, 'post').mockResolvedValue({ createdActivities: [] } as never);
  const publication = {
    id: 'p1',
    source: 'DJEN',
    publishedAt: '2026-10-20T15:00:00.000Z',
    content: 'Intimação',
    status: 'RECEIVED',
    matterId: 'm1',
    matter: { id: 'm1', recordNumber: '0001', label: 'Maria x Banco', sublabel: null },
    matterSuggestion: null,
  } as Publication;
  const onClose = vi.fn();
  const router = createMemoryRouter([
    { path: '/', element: <AssignModal publication={publication} onClose={onClose} onDone={vi.fn()} /> },
  ]);
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <FeedbackProvider>
        <RouterProvider router={router} />
      </FeedbackProvider>
    </QueryClientProvider>,
  );
  return { post, onClose };
}
const dates = () => screen.getAllByLabelText('Data fatal').map((field) => (field as HTMLInputElement).value);
async function chooseOther() {
  const field = screen.getByLabelText(/^Processo/);
  fireEvent.focus(field);
  fireEvent.change(field, { target: { value: 'João' } });
  fireEvent.click(await screen.findByRole('option', { name: /Justiça Pública/ }));
}

it('trocar o processo recalcula as datas sugeridas e mantém o que a pessoa mudou', async () => {
  let answer = (_: { suggestions: PublicationSuggestion[] }) => {};
  const { post } = setup(() => new Promise((resolve) => (answer = resolve)));
  await screen.findByRole('checkbox', { name: 'Criar atividade 2' });
  expect(dates()).toEqual(['12/11/2026', '28/10/2026']);
  const [, second] = screen.getAllByLabelText('Data fatal');
  fireEvent.change(second, { target: { value: '27/10/2026' } });
  fireEvent.blur(second);
  fireEvent.click(screen.getByRole('button', { name: 'Adicionar atividade' }));
  fireEvent.change(screen.getAllByLabelText('Título')[2], { target: { value: 'Ligar para o cliente' } });

  await chooseOther();
  // Até a resposta, não dá para salvar com as datas do processo anterior.
  await screen.findByText('Recalculando as datas para o processo escolhido…');
  expect((screen.getByRole('button', { name: 'Salvar e concluir' }) as HTMLButtonElement).disabled).toBe(
    true,
  );
  answer({ suggestions: CRIMINAL });
  await waitFor(() => expect(dates().slice(0, 2)).toEqual(['05/11/2026', '27/10/2026']));
  screen.getByText(
    /Para o processo escolhido, a data calculada é 26\/10\/2026; a que você informou foi mantida\./,
  );
  expect((screen.getAllByLabelText('Título')[2] as HTMLInputElement).value).toBe('Ligar para o cliente');
  fireEvent.click(screen.getByRole('checkbox', { name: 'Criar atividade 3' }));
  fireEvent.click(screen.getByRole('button', { name: 'Salvar e concluir' }));
  await waitFor(() => expect(post).toHaveBeenCalled());
  expect(post.mock.calls[0][1]).toMatchObject({
    matterId: 'm2',
    createActivities: [{ dueDate: '2026-11-05' }, { dueDate: '2026-10-27' }],
  });
});

it('mudar e voltar ao que era não pede confirmação ao fechar', async () => {
  const { onClose } = setup(() => Promise.resolve({ suggestions: CRIMINAL }));
  const box = await screen.findByRole('checkbox', { name: 'Criar atividade 1' });
  fireEvent.click(box);
  fireEvent.click(box);
  fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
});

it('se não der para recalcular, avisa que as datas são do processo anterior', async () => {
  setup(() => Promise.reject(new ApiError(503, 'UNAVAILABLE', 'Tente de novo.')));
  await screen.findByRole('checkbox', { name: 'Criar atividade 2' });
  await chooseOther();
  await screen.findByText('Não foi possível recalcular: as datas abaixo são do processo anterior');
  expect(dates()).toEqual(['12/11/2026', '28/10/2026']);
});
