import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
  usePerms: () => ({ can: () => true, canCreateActivity: () => true, feature: () => true, readOnly: false }),
}));
vi.mock('@/lib/lookups', async (original) => ({
  ...(await original<object>()),
  useMembers: () => ({ members: [{ userId: 'u1', name: 'Ana', status: 'ACTIVE' }] }),
}));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const deadline = (
  dueDate: string,
  title = 'Prazo para manifestação',
  reason: string | null = null,
): PublicationSuggestion => ({ type: 'DEADLINE', title, dueDate, reason });
// Os motivos como o servidor os escreve (OfficeTasks::suggestions e PublicationRules::deadlineReason).
const byCaptain = (days: number) => `Sugerido pelo Assistente: prazo de ${days} dias úteis (CPC).`;
const byRules = (days: number) =>
  `Publicação menciona "prazo de ${days} dias", contados em dias corridos. Contagem a partir de 21/10/2026.`;
const HEARING: PublicationSuggestion = {
  type: 'HEARING',
  title: 'Audiência',
  startAt: '2027-03-10T17:00:00.000Z',
  reason: null,
};

function setup({
  rules = [],
  captain,
  content = 'Intimação',
}: {
  rules?: PublicationSuggestion[];
  captain?: PublicationSuggestion[];
  content?: string;
} = {}) {
  vi.spyOn(api, 'get').mockImplementation((async (path: string) =>
    path.endsWith('/suggestions')
      ? { suggestions: rules }
      : path === '/workflows'
        ? [
            { id: 'w1', title: 'Contestação', stepCount: 1 },
            { id: 'w2', title: 'Recurso', stepCount: 2 },
          ]
        : []) as typeof api.get);
  const post = vi.spyOn(api, 'post').mockResolvedValue({ createdActivities: [] } as never);
  const publication: Publication = {
    id: 'p1',
    searchId: null,
    source: 'DJEN',
    publishedAt: '2026-10-20T15:00:00.000Z',
    journal: 'TJSP',
    content,
    cnjNumber: null,
    cnjFormatted: null,
    status: 'RECEIVED',
    matterId: 'm1',
    matter: { id: 'm1', recordNumber: '0001', label: 'Maria x Banco', sublabel: null },
    matterSuggestion: null,
    treatedByName: null,
    treatedAt: null,
    activitiesCount: 0,
  };
  const onClose = vi.fn();
  const onDone = vi.fn();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter([
    {
      path: '/',
      element: (
        <AssignModal
          publication={publication}
          captainSuggestions={captain}
          onClose={onClose}
          onDone={onDone}
        />
      ),
    },
  ]);
  render(
    <QueryClientProvider client={client}>
      <FeedbackProvider>
        <RouterProvider router={router} />
      </FeedbackProvider>
    </QueryClientProvider>,
  );
  return { post, onClose, onDone };
}
const checked = () =>
  screen
    .getAllByRole('checkbox', { name: /^Criar atividade/ })
    .map((box) => box.getAttribute('aria-checked') === 'true');
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Salvar e concluir' }));

it('mostra o texto da publicação sem as etiquetas HTML', async () => {
  setup({ content: '<p style="text-align:justify"><b>Intimação</b> de SILVA &amp; CIA.</p>' });
  expect(await screen.findByText('Intimação de SILVA & CIA.')).toBeTruthy();
  expect(document.body.textContent).not.toContain('<p');
});

it('abrir e fechar sem mexer em nada não pede confirmação', async () => {
  const { onClose } = setup({ rules: [deadline('2026-11-05')] });
  await screen.findByRole('checkbox', { name: 'Criar atividade 1' });
  fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
});

it('o mesmo prazo com datas diferentes no Assistente e nas regras vem marcado uma vez, na data mais próxima', async () => {
  setup({ captain: [deadline('2026-11-05', 'Manifestação')], rules: [deadline('2026-11-03')] });
  await screen.findByRole('checkbox', { name: 'Criar atividade 2' });
  expect(checked()).toEqual([false, true]);
  expect(
    screen.getAllByText(
      /O Assistente e as regras chegaram a datas diferentes para este prazo: 05\/11\/2026 e 03\/11\/2026/,
    ),
  ).toHaveLength(2);
});

it('o par é o prazo com o mesmo número de dias, não o primeiro da lista', async () => {
  setup({
    captain: [deadline('2026-10-27', 'Juntar custas', byCaptain(5))],
    rules: [
      deadline('2026-11-12', 'Prazo para contestação', byRules(15)),
      deadline('2026-10-29', 'Prazo para pagamento', byRules(5)),
    ],
  });
  await screen.findByRole('checkbox', { name: 'Criar atividade 3' });
  expect(checked()).toEqual([true, true, false]);
  expect(screen.getAllByText(/para este prazo: 27\/10\/2026 e 29\/10\/2026/)).toHaveLength(2);
});

it('sem o número de dias, o par é o prazo do mesmo ato', async () => {
  setup({
    captain: [deadline('2026-11-12', 'Contestação', 'Sugerida pelo Assistente.')],
    rules: [
      deadline('2026-11-10', 'Prazo para pagamento', byRules(13)),
      deadline('2026-11-16', 'Prazo para contestação', byRules(15)),
    ],
  });
  await screen.findByRole('checkbox', { name: 'Criar atividade 3' });
  expect(checked()).toEqual([true, true, false]);
});

it.each([
  ['atos sem relação', 'Interpor apelação', null, 'Prazo para juntada de documentos', null],
  ['quantidades de dias diferentes', 'Contestação', byCaptain(15), 'Prazo para contestação', byRules(5)],
  ['um ato que cita o outro', 'Réplica à contestação', null, 'Prazo para contestação', null],
  ['mesmos dias para atos diferentes', 'Contestação', byCaptain(5), 'Prazo para pagamento', byRules(5)],
])('na dúvida, os dois prazos ficam marcados, com o aviso: %s', async (_case, theirs, why, ours, rule) => {
  setup({ captain: [deadline('2026-11-12', theirs, why)], rules: [deadline('2026-10-29', ours, rule)] });
  await screen.findByRole('checkbox', { name: 'Criar atividade 2' });
  expect(checked()).toEqual([true, true]);
  expect(
    screen.getAllByText(
      /O Assistente indicou 12\/11\/2026 e as regras, 29\/10\/2026: podem ser prazos distintos/,
    ),
  ).toHaveLength(2);
});

it('prazos que não disputam a mesma leitura continuam marcados', async () => {
  // O de 05/11 coincide; o de 10/11 só as regras viram: é outro prazo.
  setup({ captain: [deadline('2026-11-05')], rules: [deadline('2026-11-05'), deadline('2026-11-10')] });
  await screen.findByRole('checkbox', { name: 'Criar atividade 2' });
  expect(checked()).toEqual([true, true]);
  expect(screen.queryByText(/datas diferentes/)).toBeNull();
});

it('audiência sem a hora não é salva', async () => {
  const { post } = setup({ rules: [HEARING] });
  const field = await screen.findByLabelText('Data e hora');
  fireEvent.change(field, { target: { value: '10/03/2027' } });
  fireEvent.blur(field);
  save();
  await screen.findByText('Informe a hora das audiências e dos eventos selecionados');
  expect(screen.getByLabelText('Data e hora').getAttribute('aria-invalid')).toBe('true');
  expect(post).not.toHaveBeenCalled();
});

it('a recusa do servidor aparece com o motivo e a atividade', async () => {
  const { post } = setup({ rules: [deadline('2026-11-03'), deadline('2026-11-05')] });
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Criar atividade 1' }));
  const refuse = (path: string, message: string) =>
    post.mockRejectedValueOnce(
      new ApiError(422, 'VALIDATION_ERROR', 'Revise os campos indicados', {
        fieldErrors: [{ path, message }],
      }),
    );
  refuse('createActivities', 'Responsável não encontrado no escritório.');
  save();
  await screen.findByText('Responsável não encontrado no escritório.');
  // O índice do servidor conta só as marcadas: a primeira delas é a segunda da tela.
  refuse('createActivities.0.title', 'Máximo de 500 caracteres');
  save();
  await screen.findByText('Atividade 2: Máximo de 500 caracteres');
});

it('envia a antecedência do aviso nas atividades marcadas', async () => {
  const { post, onDone } = setup({ rules: [deadline('2026-11-05')] });
  const amount = await screen.findByLabelText('Antecedência do aviso, em dias');
  fireEvent.change(amount, { target: { value: '400' } });
  save();
  await screen.findByText('O aviso com antecedência vai de 1 a 365 dias');
  expect(post).not.toHaveBeenCalled();
  fireEvent.change(amount, { target: { value: '3' } });
  save();
  await waitFor(() => expect(onDone).toHaveBeenCalled());
  expect(post.mock.calls[0][1]).toMatchObject({
    createActivities: [{ title: 'Prazo para manifestação', alertAmount: 3, alertUnit: 'DAYS' }],
  });
});

it('mostra as datas do workflow antes de salvar, a partir da primeira atividade marcada', async () => {
  const { post } = setup({ rules: [deadline('2026-11-05')] });
  const box = await screen.findByRole('checkbox', { name: 'Criar atividade 1' });
  const select = screen.getByLabelText('Aplicar workflow');
  await within(select).findByText('Contestação (1 atividade)');
  within(select).getByText('Recurso (2 atividades)');
  post.mockImplementation((async (path: string, body: { baseDate: string }) => {
    expect(path).toBe('/workflows/w1/preview');
    return {
      steps: [
        { id: 's1', type: 'TASK', title: 'Separar documentos', date: body.baseDate },
        { id: 's2', type: 'RECORD', title: 'Registro', date: body.baseDate },
      ],
    };
  }) as typeof api.post);
  fireEvent.change(select, { target: { value: 'w1' } });
  const list = await screen.findByRole('list', { name: 'Atividades do workflow' });
  await within(list).findByText(/05\/11\/2026/);
  expect(
    within(list)
      .getAllByRole('listitem')
      .map((item) => item.textContent),
  ).toEqual(['Separar documentos · Tarefa · 05/11/2026']);
  // Sem atividade marcada, a base é o dia da publicação.
  fireEvent.click(box);
  await screen.findByText(/20\/10\/2026/);
});

it('avisa quando uma etapa ficou com outro responsável', async () => {
  const { post } = setup();
  post.mockResolvedValue({ createdActivities: [{}, {}], reassignedActivities: 1 } as never);
  await screen.findByText('Nenhum prazo ou audiência encontrado no texto.');
  save();
  await screen.findByText('2 atividades criadas e publicação concluída.');
  await screen.findByText(
    '1 atividade do workflow ficou com outro responsável: o previsto saiu do escritório ou não vê este processo.',
  );
});
